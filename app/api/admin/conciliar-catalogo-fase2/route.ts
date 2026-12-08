import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { obterSessao } from "@/lib/auth";
import {
  recompilarItensEtpPreservandoEspecificacoesTx,
  sincronizarMovimentacaoCategoriaItemTx,
} from "@/lib/recategorizacao-admin";

export const maxDuration = 60;

const JUST_FASE2 = "Padronização Global do Catálogo UERN (Fase 2 — PROAD, R$ 0 de alteração nas cotas)";

function r2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

class DryRunSentinel extends Error {
  report: unknown;
  constructor(report: unknown) {
    super("DRY_RUN_ROLLBACK");
    this.report = report;
  }
}

interface MergeOp {
  cat: string;
  nomeFinal: string;
  descTecnica?: string | null;
  primaryId: string;
  mergeIds: string[];
  valor?: number;
  valorRefCatalogo?: number;
}

interface MoveOp {
  id: string;
  origemCat: string;
  destinoCat: string;
  nomeFinal?: string | null;
}

export async function POST(request: Request) {
  const sessao = await obterSessao();
  if (!sessao || sessao.tipo !== "ADMIN") {
    return NextResponse.json({ erro: "Acesso restrito à PROAD." }, { status: 403 });
  }

  let body: {
    dryRun?: boolean;
    ops?: { frenteA: MergeOp[]; frenteB: MergeOp[]; frenteC: MoveOp[] };
  } = {};
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ erro: "JSON inválido." }, { status: 400 });
  }

  const dryRun = body.dryRun !== false;
  const ops = body.ops;
  if (!ops) {
    return NextResponse.json({ erro: "Payload 'ops' obrigatório." }, { status: 400 });
  }

  const agora = new Date();
  const log: string[] = [];
  const warnings: string[] = [];
  const errors: string[] = [];
  const consolidacoesTocar = new Set<string>();
  const dfdsRevalidar = new Set<string>();

  async function computeGlobalTotals(tx: Prisma.TransactionClient) {
    const [aggAll, aggOp, totalCat] = await Promise.all([
      tx.itemDfd.aggregate({
        where: { excluidoTecnicamente: false, dfd: { ano: 2027, status: { in: ["APROVADO", "AGUARDANDO_APROVACAO"] } } },
        _sum: { valorTotal: true },
        _count: { _all: true },
      }),
      tx.itemDfd.aggregate({
        where: { excluidoTecnicamente: false, enquadramento: "OP", dfd: { ano: 2027, status: { in: ["APROVADO", "AGUARDANDO_APROVACAO"] } } },
        _sum: { valorTotal: true },
      }),
      tx.itemCatalogo.count({ where: { ativo: true } }),
    ]);
    return {
      totalCatalogo: totalCat,
      totalItensDfd2027: aggAll._count._all,
      valorGlobal2027: r2(Number(aggAll._sum.valorTotal ?? 0)),
      valorOp2027: r2(Number(aggOp._sum.valorTotal ?? 0)),
    };
  }

  try {
    const report = await prisma.$transaction(
      async (tx) => {
        const before = await computeGlobalTotals(tx);

        const [categorias, consolidacoes2027] = await Promise.all([
          tx.categoria.findMany({ where: { ativa: true } }),
          tx.consolidacaoTecnica.findMany({ where: { pcaAno: 2027 }, orderBy: { createdAt: "asc" } }),
        ]);
        const catByNome = new Map(categorias.map((c) => [c.nome, c]));
        const consByCatId = new Map<string, (typeof consolidacoes2027)[number]>();
        for (const c of consolidacoes2027) {
          if (!consByCatId.has(c.categoriaId)) consByCatId.set(c.categoriaId, c);
        }

        // Pre-load all catalog items referenced in ops
        const allCatIds = new Set<string>();
        for (const g of [...ops.frenteA, ...ops.frenteB]) {
          allCatIds.add(g.primaryId);
          for (const mid of g.mergeIds) allCatIds.add(mid);
        }
        for (const mv of ops.frenteC) allCatIds.add(mv.id);

        const touchedCats = await tx.itemCatalogo.findMany({
          where: { id: { in: [...allCatIds] } },
          include: { categoria: true },
        });
        const catItemById = new Map(touchedCats.map((c) => [c.id, c]));

        // Pre-load all ItemDfd matching ANY of those catalog items (1 bulk query!)
        const touchedNames = touchedCats.map((c) => c.item);
        const touchedCatIds = [...new Set(touchedCats.map((c) => c.categoriaId))];
        const allAffectedDfds = await tx.itemDfd.findMany({
          where: {
            categoriaId: { in: touchedCatIds },
            OR: [{ itemCatalogoNome: { in: touchedNames } }, { itemNomeLivre: { in: touchedNames } }],
          },
        });

        // Pre-load potential name collisions in 1 bulk query (instead of 28 sequential queries)
        const allFinalNames = [
          ...ops.frenteA.map((g) => g.nomeFinal),
          ...ops.frenteB.map((g) => g.nomeFinal),
          ...ops.frenteC.map((mv) => mv.nomeFinal).filter((n): n is string => Boolean(n)),
        ];
        const allDestCatIds = ops.frenteC
          .map((mv) => catByNome.get(mv.destinoCat)?.id)
          .filter((id): id is string => Boolean(id));
        const existingByCatAndName = await tx.itemCatalogo.findMany({
          where: {
            categoriaId: { in: [...new Set([...touchedCatIds, ...allDestCatIds])] },
            item: { in: [...new Set(allFinalNames)] },
          },
          select: { id: true, categoriaId: true, item: true },
        });

        async function executarMesclagemGrupo(g: MergeOp, frenteLabel: string) {
          const prim = catItemById.get(g.primaryId);
          if (!prim) {
            errors.push(`${frenteLabel} "${g.nomeFinal}": primaryId ${g.primaryId} não encontrado.`);
            return;
          }
          const secRows = g.mergeIds
            .map((id) => catItemById.get(id))
            .filter((x): x is NonNullable<typeof x> => Boolean(x));
          if (secRows.length === 0) {
            warnings.push(`${frenteLabel} "${g.nomeFinal}": nenhum secundário encontrado (já mesclado?).`);
            return;
          }

          const secIds = secRows.map((s) => s.id);
          const groupIds = new Set([prim.id, ...secIds]);
          const oldNames = new Set([prim.item, ...secRows.map((s) => s.item)]);
          const novoValorRef = g.valor ?? g.valorRefCatalogo ?? Number(prim.valor);

          // Check collision against ANY catalog row OUTSIDE this merge group
          const colisao = existingByCatAndName.find(
            (x) => x.categoriaId === prim.categoriaId && x.item === g.nomeFinal && !groupIds.has(x.id),
          );
          if (colisao) {
            errors.push(`${frenteLabel} "${g.nomeFinal}": colisão com outro item do catálogo (${colisao.id}).`);
            return;
          }

          const liberarOp =
            !prim.liberadoCotaGeralParaOP && secRows.some((s) => s.liberadoCotaGeralParaOP);

          // Step 1: Migrate dependent foreign keys & ItemTecnico BEFORE deleting secondary catalog rows
          await Promise.all([
            tx.solicitacaoAutorizacaoCotaGeral.updateMany({
              where: { itemCatalogoId: { in: secIds } },
              data: { itemCatalogoId: prim.id },
            }),
            tx.itemTecnico.updateMany({
              where: { categoriaId: prim.categoriaId, item: { in: [...oldNames] } },
              data: { item: g.nomeFinal },
            }),
          ]);

          // Step 2: Delete secondary catalog rows FIRST so renaming prim never hits @@unique([categoriaId, item])
          await tx.itemCatalogo.deleteMany({ where: { id: { in: secIds } } });

          // Step 3: Update primary catalog item + batch-update all matching ItemDfd via updateMany (10x faster, identical audit fields, R$ 0 impact!)
          const itensGrupo = allAffectedDfds.filter(
            (it) =>
              it.categoriaId === prim.categoriaId &&
              (oldNames.has(it.itemCatalogoNome ?? "") || oldNames.has(it.itemNomeLivre ?? "")),
          );

          // Group ItemDfd rows by identical audit tuple (orig, subVal, subTipo) so each bucket is 1 single SQL UPDATE
          const buckets = new Map<
            string,
            {
              ids: string[];
              orig: string;
              subVal: Prisma.Decimal | null;
              subTipo: typeof itensGrupo[number]["tipoBem"];
            }
          >();
          for (const it of itensGrupo) {
            if (it.consolidacaoTecnicaId) consolidacoesTocar.add(it.consolidacaoTecnicaId);
            dfdsRevalidar.add(it.dfdId);
            const orig = it.itemSubstituidoNome ?? it.itemCatalogoNome ?? it.itemNomeLivre ?? prim.item;
            const subVal = it.itemSubstituidoValorUnit ?? it.valorUnit ?? null;
            const subTipo = it.itemSubstituidoTipoBem ?? it.tipoBem;
            const key = `${orig}\u0000${subVal ? subVal.toString() : "null"}\u0000${subTipo ?? "null"}`;
            const b = buckets.get(key);
            if (b) b.ids.push(it.id);
            else buckets.set(key, { ids: [it.id], orig, subVal, subTipo });
          }

          await tx.itemCatalogo.update({
            where: { id: prim.id },
            data: {
              item: g.nomeFinal,
              valor: novoValorRef,
              ...(liberarOp ? { liberadoCotaGeralParaOP: true } : {}),
              ...(g.descTecnica && !prim.descricaoTecnica ? { descricaoTecnica: g.descTecnica } : {}),
            },
          });

          for (const b of buckets.values()) {
            await tx.itemDfd.updateMany({
              where: { id: { in: b.ids } },
              data: {
                itemCatalogoNome: g.nomeFinal,
                itemNomeLivre: null,
                // NEVER touch valorUnit / valorTotal (Frente A same price; Frente B Opção B-1!)
                itemSubstituidoNome: b.orig,
                itemSubstituidoValorUnit: b.subVal,
                itemSubstituidoTipoBem: b.subTipo,
                substituicaoJustificativa: `${frenteLabel}: unificação de nomenclatura no catálogo ("${b.orig}" -> "${g.nomeFinal}"), valores preservados. ${JUST_FASE2}`,
                substituicaoEm: agora,
              },
            });
          }

          log.push(`${frenteLabel} [${g.cat}]: "${g.nomeFinal}" (${secRows.length} mesclado(s), ${itensGrupo.length} ItemDfd atualizados, R$ 0 impacto)`);
        }

        // ===================================================================
        // FRENTE A: 20 mesclagens idênticas (R$ 0)
        // ===================================================================
        for (const g of ops.frenteA) {
          await executarMesclagemGrupo(g, "Frente A");
        }

        // ===================================================================
        // FRENTE B: 8 mesclagens Opção B-1 (somente nome, preservando valores dos DFDs)
        // ===================================================================
        for (const g of ops.frenteB) {
          await executarMesclagemGrupo(g, "Frente B (B1)");
        }

        // ===================================================================
        // FRENTE C: 2 movimentações de PERMANENTE -> Materiais Diversos
        // ===================================================================
        for (const mv of ops.frenteC) {
          const ic = catItemById.get(mv.id);
          const catDest = catByNome.get(mv.destinoCat);
          if (!ic || !catDest) {
            errors.push(`Frente C (${mv.id}): item ou categoria destino "${mv.destinoCat}" não encontrado.`);
            continue;
          }
          if (ic.categoriaId === catDest.id) {
            warnings.push(`Frente C "${ic.item.slice(0, 45)}": já está em "${mv.destinoCat}" — pulado.`);
            continue;
          }
          const nomeFinal = mv.nomeFinal?.trim() || ic.item;
          const oldName = ic.item;

          await tx.itemCatalogo.update({
            where: { id: ic.id },
            data: {
              categoriaId: catDest.id,
              item: nomeFinal,
              tipoBem: "PERMANENTE",
              ...(!ic.descricaoTecnica && nomeFinal !== oldName ? { descricaoTecnica: oldName } : {}),
            },
          });

          const itensMover = allAffectedDfds.filter(
            (it) =>
              it.categoriaId === ic.categoriaId &&
              !it.excluidoTecnicamente &&
              (it.itemCatalogoNome === oldName || it.itemNomeLivre === oldName),
          );

          const consDest = consByCatId.get(catDest.id);
          const pncpDest = consDest?.codigoPca ?? consDest?.codigosPncp?.[0] ?? null;

          for (const it of itensMover) {
            dfdsRevalidar.add(it.dfdId);
            const resMov = await sincronizarMovimentacaoCategoriaItemTx(tx, {
              itemDfdId: it.id,
              novaCategoriaId: catDest.id,
              justificativa: `Frente C: reclassificação de bem permanente ("${nomeFinal}") de "${mv.origemCat}" para "${mv.destinoCat}". ${JUST_FASE2}`,
              autorNome: "PROAD (Catálogo Fase 2)",
              novoItemCatalogoNome: nomeFinal,
              limparNomeLivre: true,
              novoTipoBem: "PERMANENTE",
            });
            if (pncpDest) {
              await tx.itemDfd.update({ where: { id: it.id }, data: { codigoPncpReferencia: pncpDest } });
            }
            if (resMov.consolidacaoOrigemId) consolidacoesTocar.add(resMov.consolidacaoOrigemId);
            if (resMov.consolidacaoDestinoId) consolidacoesTocar.add(resMov.consolidacaoDestinoId);
          }

          log.push(`Frente C: "${nomeFinal}" movido de "${mv.origemCat}" -> "${mv.destinoCat}" (${itensMover.length} ItemDfd sincronizados)`);
        }

        // ===================================================================
        // RECOMPILAR ItemEtp EM TODAS AS CONSOLIDAÇÕES TOCADAS
        // ===================================================================
        for (const cid of consolidacoesTocar) {
          await recompilarItensEtpPreservandoEspecificacoesTx(tx, cid);
        }
        log.push(`ItemEtp recompilado em ${consolidacoesTocar.size} consolidação(ões) técnica(s)`);

        const after = await computeGlobalTotals(tx);
        const deltas = {
          totalCatalogo: after.totalCatalogo - before.totalCatalogo,
          totalItensDfd2027: after.totalItensDfd2027 - before.totalItensDfd2027,
          valorGlobal2027: r2(after.valorGlobal2027 - before.valorGlobal2027),
          valorOp2027: r2(after.valorOp2027 - before.valorOp2027),
        };

        if (Math.abs(deltas.valorGlobal2027) > 0.01 || Math.abs(deltas.valorOp2027) > 0.01) {
          errors.push(`TRAVA DE SEGURANÇA: delta financeiro inesperado (Global=${deltas.valorGlobal2027}, OP=${deltas.valorOp2027})!`);
        }

        const resultado = {
          dryRun,
          errors,
          warnings,
          before,
          after,
          deltas,
          consolidacoesRecompiladas: [...consolidacoesTocar],
          log,
        };

        if (errors.length > 0 && !dryRun) {
          throw new DryRunSentinel({ ...resultado, abortedByErrors: true });
        }
        if (dryRun) {
          throw new DryRunSentinel(resultado);
        }
        return resultado;
      },
      { maxWait: 20000, timeout: 55000 },
    );

    revalidatePath("/admin/catalogo");
    revalidatePath("/admin/pca");
    revalidatePath("/admin/demandas");
    revalidatePath("/admin/consolidacao");
    revalidatePath("/admin/encaminhamento");
    for (const dfdId of dfdsRevalidar) {
      revalidatePath(`/dfd/${dfdId}`);
    }

    return NextResponse.json(report);
  } catch (err) {
    if (err instanceof DryRunSentinel) {
      return NextResponse.json(err.report, { status: 200 });
    }
    console.error("[conciliar-catalogo-fase2]", err);
    return NextResponse.json(
      { erro: err instanceof Error ? err.message : "Erro interno na conciliação Fase 2." },
      { status: 500 },
    );
  }
}
