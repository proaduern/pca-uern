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

const PROCESSO_SEI_FANAT = "04410172.000095/2026-11";
const JUSTIFICATIVA_BASE = `Conciliação Diligência FANAT (SEI ${PROCESSO_SEI_FANAT}) + Padronização Catálogo PROAD`;

function r2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function normWs(s: string | null | undefined): string {
  return String(s ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

async function runBatched<T>(items: T[], chunkSize: number, fn: (item: T) => Promise<void>) {
  for (let i = 0; i < items.length; i += chunkSize) {
    await Promise.all(items.slice(i, i + chunkSize).map(fn));
  }
}

interface C4Exclusivo {
  linha: number;
  catId: string;
  dfdNumero: number;
  sysCat: string;
  sysName: string;
  novoNome: string;
  qtd: number;
  vUnit: number;
}
interface C4Livre {
  linha: number;
  dfdNumero: number;
  sysCat: string;
  sysName: string;
  novoNome: string;
  qtd: number;
  vUnit: number;
}
interface C4Luva {
  linha: number;
  dfdNumero: number;
  sysCat: string;
  sysName: string;
  qtd: number;
  vUnit: number;
  novoNome: string;
  descTecnica: string;
}

class DryRunSentinel extends Error {
  report: unknown;
  constructor(report: unknown) {
    super("DRY_RUN_ROLLBACK");
    this.report = report;
  }
}

const BEQUERES_VIDRO = [
  {
    vol: "50 mL",
    nomePadrao: "Béquer de vidro borossilicato, forma baixa, graduado — 50 mL",
    valor: 11.5,
    primaryCatId: "cmwrzmdqq00vonq3k25vfn5qd",
    mergeCatIds: [] as string[],
  },
  {
    vol: "100 mL",
    nomePadrao: "Béquer de vidro borossilicato, forma baixa, graduado — 100 mL",
    valor: 5.38,
    primaryCatId: "cmwrzmdqq00uonq3k4cew2t23",
    mergeCatIds: ["cmwrzmdqq00vjnq3k80ynerp2", "cmwrzme1800ymnq3kojmzdmk2"],
  },
  {
    vol: "250 mL",
    nomePadrao: "Béquer de vidro borossilicato, forma baixa, graduado — 250 mL",
    valor: 7.98,
    primaryCatId: "cmwrzmdqq00uqnq3kvun4qoes",
    mergeCatIds: ["cmwrzmdqq00vlnq3ki20ty279"],
  },
  {
    vol: "500 mL",
    nomePadrao: "Béquer de vidro borossilicato, forma baixa, graduado — 500 mL",
    valor: 24.0,
    primaryCatId: "cmwrzmdqq00vnnq3kk8m44ubg",
    mergeCatIds: ["cmwrzmdqp00rynq3klw4ahvcu"],
  },
  {
    vol: "600 mL",
    nomePadrao: "Béquer de vidro borossilicato, forma baixa, graduado — 600 mL",
    valor: 14.68,
    primaryCatId: "cmwrzmdqq00urnq3ktpjze45i",
    mergeCatIds: [] as string[],
  },
  {
    vol: "1 L (1000 mL)",
    nomePadrao: "Béquer de vidro borossilicato, forma baixa, graduado — 1 L (1000 mL)",
    valor: 25.21,
    primaryCatId: "cmwrzmdqq00upnq3k6jkrqem0",
    mergeCatIds: ["cmwrzmdqq00vinq3kugptte41"],
  },
  {
    vol: "2 L (2000 mL)",
    nomePadrao: "Béquer de vidro borossilicato, forma baixa, graduado — 2 L (2000 mL)",
    valor: 85.0,
    primaryCatId: "cmwrzmdqq00vknq3kwmyovcvl",
    mergeCatIds: [] as string[],
  },
  {
    vol: "5 L (5000 mL)",
    nomePadrao: "Béquer de vidro borossilicato, forma baixa, graduado — 5 L (5000 mL)",
    valor: 135.5,
    primaryCatId: "cmwrzmdqq00usnq3ktawy0xhc",
    mergeCatIds: ["cmwrzmdqq00vmnq3kc4gn5h9n"],
  },
];

const BEQUERES_PP = [
  { catId: "cmwrzmdqq00vdnq3kknk0olfh", nomePadrao: "Béquer de polipropileno (modelo Griffin), graduado — 25 mL", valor: 4.5 },
  { catId: "cmwrzmdqq00vgnq3kpsj2ombr", nomePadrao: "Béquer de polipropileno (modelo Griffin), graduado — 50 mL", valor: 4.9 },
  { catId: "cmwrzmdqq00vcnq3kxzj2dk6a", nomePadrao: "Béquer de polipropileno (modelo Griffin), graduado — 100 mL", valor: 5.8 },
  { catId: "cmwrzmdqq00venq3k6g4quzna", nomePadrao: "Béquer de polipropileno (modelo Griffin), graduado — 250 mL", valor: 7.5 },
  { catId: "cmwrzmdqq00vhnq3k3uz2wmnu", nomePadrao: "Béquer de polipropileno (modelo Griffin), graduado — 500 mL", valor: 11.5 },
  { catId: "cmwrzmdqq00vfnq3kcvfh5l69", nomePadrao: "Béquer de polipropileno (modelo Griffin), graduado — 4 L", valor: 58.0 },
];

const NOVOS_16_QUIMICA = [
  { linha: 187, dfdNumero: 6, catNome: "Laboratório - Consumo", tipoBem: "CONSUMO" as const, nome: "Cloreto de amônio P.A, teor ≥ 99,5% (frasco 1 Kg)", qtd: 4, vUnit: 80.0, corr: "Acréscimo Diligência FANAT - Química (SEI 04410172.000095/2026-11)" },
  { linha: 188, dfdNumero: 6, catNome: "Laboratório - Consumo", tipoBem: "CONSUMO" as const, nome: "Cloreto de cobre II dihidratado P.A ACS, teor ≥ 99,0% (frasco 250g)", qtd: 2, vUnit: 303.45, corr: "Acréscimo Diligência FANAT - Química (SEI 04410172.000095/2026-11)" },
  { linha: 189, dfdNumero: 6, catNome: "Laboratório - Consumo", tipoBem: "CONSUMO" as const, nome: "Cloreto de estrôncio hexahidratado P.A ACS, teor ≥ 99,0% (frasco 250g)", qtd: 2, vUnit: 77.4, corr: "Acréscimo Diligência FANAT - Química (SEI 04410172.000095/2026-11)" },
  { linha: 228, dfdNumero: 6, catNome: "Laboratório - Consumo", tipoBem: "CONSUMO" as const, nome: "Anilina P.A ACS, teor ≥ 99,0% (frasco 1 L)", qtd: 2, vUnit: 140.22, corr: "Acréscimo Diligência FANAT - Química (SEI 04410172.000095/2026-11)" },
  { linha: 229, dfdNumero: 6, catNome: "Laboratório - Consumo", tipoBem: "CONSUMO" as const, nome: "Neocuproína P.A ACS, teor ≥ 98,0% (frasco 5g)", qtd: 1, vUnit: 552.0, corr: "Acréscimo Diligência FANAT - Química (SEI 04410172.000095/2026-11)" },
  { linha: 230, dfdNumero: 6, catNome: "Laboratório - Consumo", tipoBem: "CONSUMO" as const, nome: "1,5 difenilcarbazida P.A ACS, teor ≥ 98,0% (frasco 25g)", qtd: 1, vUnit: 253.8, corr: "Acréscimo Diligência FANAT - Química (SEI 04410172.000095/2026-11)" },
  { linha: 231, dfdNumero: 6, catNome: "Laboratório - Consumo", tipoBem: "CONSUMO" as const, nome: "Ditizona P.A ACS, teor ≥ 98,0% (frasco 25g)", qtd: 1, vUnit: 379.3, corr: "Acréscimo Diligência FANAT - Química (SEI 04410172.000095/2026-11)" },
  { linha: 232, dfdNumero: 6, catNome: "Laboratório - Consumo", tipoBem: "CONSUMO" as const, nome: "Cloridrato de Hidroxilamina P.A. ACS, teor ≥ 98,0% (frasco 500g)", qtd: 1, vUnit: 325.0, corr: "Acréscimo Diligência FANAT - Química (SEI 04410172.000095/2026-11)" },
  { linha: 233, dfdNumero: 6, catNome: "Laboratório - Consumo", tipoBem: "CONSUMO" as const, nome: "Formaldeído P.A. ACS, teor ≥ 37% (frasco 1 L)", qtd: 1, vUnit: 40.93, corr: "Acréscimo Diligência FANAT - Química (SEI 04410172.000095/2026-11)" },
  { linha: 234, dfdNumero: 6, catNome: "Laboratório - Consumo", tipoBem: "CONSUMO" as const, nome: "Persulfato de amônio P.A ACS, teor ≥ 98,0% (frasco 500g)", qtd: 2, vUnit: 40.0, corr: "Acréscimo Diligência FANAT - Química (SEI 04410172.000095/2026-11)" },
  { linha: 235, dfdNumero: 6, catNome: "Laboratório - Consumo", tipoBem: "CONSUMO" as const, nome: "Balão de fundo redondo de vidro com 2 bocas de junta esmerilhada", qtd: 4, vUnit: 507.6, corr: "Acréscimo Diligência FANAT - Química (SEI 04410172.000095/2026-11) — informar capacidade volumétrica no ETP" },
  { linha: 237, dfdNumero: 6, catNome: "Laboratório - Consumo", tipoBem: "CONSUMO" as const, nome: "Barrilete em PVC com capacidade para 10L", qtd: 1, vUnit: 260.0, corr: "Acréscimo Diligência FANAT - Química (SEI 04410172.000095/2026-11)" },
  { linha: 390, dfdNumero: 6, catNome: "Laboratório - Consumo", tipoBem: "CONSUMO" as const, nome: "Suporte giratório para pipetas, capacidade para 64 pipetas (ref. 181200 ou equivalente)", qtd: 6, vUnit: 191.0, corr: "Acréscimo Diligência FANAT - Química (SEI 04410172.000095/2026-11)" },
  { linha: 236, dfdNumero: 10, catNome: "Laboratório - Equipamentos", tipoBem: "PERMANENTE" as const, nome: "Manta de aquecimento elétrica para balão de 2 L, com controle de temperatura fora do corpo, tensão 220V", qtd: 2, vUnit: 1509.03, corr: "Acréscimo Diligência FANAT - Química (SEI 04410172.000095/2026-11) — enquadrado em Laboratório - Equipamentos sem marca" },
  { linha: 262, dfdNumero: 6, catNome: "Laboratório - Consumo", tipoBem: "CONSUMO" as const, nome: "Béquer de vidro borossilicato, forma baixa, graduado — 250 mL [ITEM ESPECIAL — A VERIFICAR PELO COMITÊ]", qtd: 18, vUnit: 75.0, corr: "Item especial separado para verificação pelo Comitê Especializado quanto à embalagem/preço unitário (Diligência FANAT SEI 04410172.000095/2026-11)" },
  { linha: 186, dfdNumero: 6, catNome: "Laboratório - Consumo", tipoBem: "CONSUMO" as const, nome: "Trietanolamina P.A., teor ≥ 99,0% (frasco 1 L)", qtd: 4, vUnit: 350.0, corr: "Mantido separado pelo critério conservador de possível especificação analítica distinta (Diligência FANAT SEI 04410172.000095/2026-11)" },
];

const AJUSTES_QTD = [
  { linha: 30, dfdNumero: 11, matchSub: "envelope de papel folha a4", qtdAntes: 70, qtdDepois: 100, vUnit: 0.8 },
  { linha: 104, dfdNumero: 6, matchSub: "silicone spray", qtdAntes: 3, qtdDepois: 10, vUnit: 30.0 },
  { linha: 105, dfdNumero: 6, matchSub: "termômetro químico -10 a 110", qtdAntes: 6, qtdDepois: 12, vUnit: 70.0 },
  { linha: 252, dfdNumero: 6, matchSub: "balão volumetrico com tampa de polipropileno cap. 500ml", qtdAntes: 50, qtdDepois: 60, vUnit: 52.0 },
  { linha: 255, dfdNumero: 6, matchSub: "4mm x 10mm", qtdAntes: 40, qtdDepois: 60, vUnit: 9.5 },
  { linha: 256, dfdNumero: 6, matchSub: "5mm x 20mm", qtdAntes: 50, qtdDepois: 60, vUnit: 11.0 },
  { linha: 257, dfdNumero: 6, matchSub: "7mm x 20mm", qtdAntes: 50, qtdDepois: 60, vUnit: 12.5 },
  { linha: 258, dfdNumero: 6, matchSub: "7mm x 30mm", qtdAntes: 50, qtdDepois: 60, vUnit: 14.0 },
  { linha: 441, dfdNumero: 5, matchSub: "multímetro inteligente digital com capacimetro", qtdAntes: 4, qtdDepois: 6, vUnit: 289.0 },
  { linha: 457, dfdNumero: 10, matchSub: "ímãs neodímio (anel)", qtdAntes: 41, qtdDepois: 40, vUnit: 9.0 },
];

const EXCLUSOES_11_FANAT = [
  { linha: 44, dfdNumero: 11, matchSub: "isopor", qtd: 10, vUnit: 10.0, enq: "OP" as const },
  { linha: 45, dfdNumero: 11, matchSub: "isopor", qtd: 10, vUnit: 15.0, enq: "OP" as const },
  { linha: 46, dfdNumero: 11, matchSub: "alfinete", qtd: 5, vUnit: 15.0, enq: "OP" as const },
  { linha: 78, dfdNumero: 7, matchSub: "papel alumínio", qtd: 36, vUnit: 9.0, enq: "GERAL" as const },
  { linha: 127, dfdNumero: 6, matchSub: "lâminas de microscopia", qtd: 8, vUnit: 10.24, enq: "GERAL" as const },
  { linha: 128, dfdNumero: 6, matchSub: "lamínula de vidro para microscopia (22 x 22mm)", qtd: 26, vUnit: 9.0, enq: "GERAL" as const },
  { linha: 137, dfdNumero: 6, matchSub: "parafilm", qtd: 10, vUnit: 450.0, enq: "GERAL" as const },
  { linha: 141, dfdNumero: 6, matchSub: "peróxido de hidrogênio", qtd: 2, vUnit: 8.0, enq: "GERAL" as const },
  { linha: 403, dfdNumero: 6, matchSub: "peróxido de hidrogênio 10 volumes", qtd: 50, vUnit: 8.0, enq: null as "OP" | "GERAL" | null },
  { linha: 404, dfdNumero: 6, matchSub: "formaldeído (formol)", qtd: 1, vUnit: 182.0, enq: "OP" as const },
  { linha: 489, dfdNumero: 9, matchSub: "fita zebrada", qtd: 1, vUnit: 14.0, enq: "GERAL" as const },
];

export async function POST(request: Request) {
  const sessao = await obterSessao();
  if (!sessao || sessao.tipo !== "ADMIN") {
    return NextResponse.json({ erro: "Acesso restrito à PROAD." }, { status: 403 });
  }

  let body: {
    dryRun?: boolean;
    phase?: "core" | "c4" | "all";
    c4Payload?: { c4Exclusivos: C4Exclusivo[]; c4Livres: C4Livre[]; c4Luvas: C4Luva[] };
  } = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }

  const dryRun = body.dryRun !== false;
  const phase = body.phase ?? "all";
  const c4Payload = body.c4Payload ?? { c4Exclusivos: [], c4Livres: [], c4Luvas: [] };

  const agora = new Date();
  const log: string[] = [];
  const warnings: string[] = [];
  const errors: string[] = [];
  const consolidacoesTocar = new Set<string>();
  const dfdsRevalidar = new Set<string>();

  async function computeFanatTotals(tx: Prisma.TransactionClient, unidadeId: string) {
    const itens = await tx.itemDfd.findMany({
      where: {
        excluidoTecnicamente: false,
        dfd: { unidadeId, ano: 2027, status: "APROVADO" },
      },
      include: { categoria: { select: { nome: true } } },
    });
    let matGeral = 0;
    let matOp = 0;
    let matOutros = 0;
    let servicos = 0;
    let countMat = 0;
    let countServ = 0;
    const porCat: Record<string, { qtd: number; valor: number }> = {};

    for (const it of itens) {
      const v = Number(it.valorTotal);
      const cn = it.categoria.nome;
      if (!porCat[cn]) porCat[cn] = { qtd: 0, valor: 0 };
      porCat[cn].qtd++;
      porCat[cn].valor = r2(porCat[cn].valor + v);

      if (cn === "Diárias" || cn === "Passagens Aéreas") {
        servicos = r2(servicos + v);
        countServ++;
      } else {
        countMat++;
        if (it.enquadramento === "OP") matOp = r2(matOp + v);
        else if (it.enquadramento === "GERAL") matGeral = r2(matGeral + v);
        else matOutros = r2(matOutros + v);
      }
    }
    return {
      countMat,
      countServ,
      countTotal: countMat + countServ,
      matGeral,
      matOp,
      matOutros,
      matTotal: r2(matGeral + matOp + matOutros),
      servicos,
      geralTotal: r2(matGeral + matOp + matOutros + servicos),
      porCat,
    };
  }

  try {
    const report = await prisma.$transaction(
      async (tx) => {
        const fanat = await tx.unidade.findFirst({
          where: { nome: { equals: "FANAT", mode: "insensitive" } },
        });
        if (!fanat) throw new Error("Unidade FANAT não encontrada.");

        // BULK PRE-LOAD (4 fast queries instead of 350 round-trips!)
        const [dfdsFanat, categorias, consolidacoes2027, allCatalogo] = await Promise.all([
          tx.dfd.findMany({
            where: { unidadeId: fanat.id, ano: 2027 },
            include: { itens: { where: { excluidoTecnicamente: false } } },
          }),
          tx.categoria.findMany({ where: { ativa: true } }),
          tx.consolidacaoTecnica.findMany({ where: { pcaAno: 2027 }, orderBy: { createdAt: "asc" } }),
          tx.itemCatalogo.findMany({ where: { ativo: true } }),
        ]);

        const dfdByNum = new Map(dfdsFanat.map((d) => [d.numero, d]));
        for (const d of dfdsFanat) dfdsRevalidar.add(d.id);
        const catByNome = new Map(categorias.map((c) => [c.nome, c]));
        const catItemById = new Map(allCatalogo.map((c) => [c.id, c]));
        const catItemByCatAndName = new Map(allCatalogo.map((c) => [`${c.categoriaId}|||${c.item}`, c]));

        const catLabConsumo = catByNome.get("Laboratório - Consumo");
        const catLabEquip = catByNome.get("Laboratório - Equipamentos");
        const catLimpeza = catByNome.get("Material de Limpeza");
        if (!catLabConsumo || !catLabEquip || !catLimpeza) {
          throw new Error("Categorias essenciais não encontradas.");
        }

        const consByCatId = new Map<string, (typeof consolidacoes2027)[number]>();
        for (const c of consolidacoes2027) {
          if (!consByCatId.has(c.categoriaId)) consByCatId.set(c.categoriaId, c);
        }

        const pncpByCatId = new Map<string, string>();
        const fanatItensFlat = dfdsFanat.flatMap((d) => d.itens.map((it) => ({ ...it, dfdNumero: d.numero })));
        for (const it of fanatItensFlat) {
          if (it.codigoPncpReferencia && !pncpByCatId.has(it.categoriaId)) {
            pncpByCatId.set(it.categoriaId, it.codigoPncpReferencia);
          }
          if (it.consolidacaoTecnicaId && !consByCatId.has(it.categoriaId)) {
            const found = consolidacoes2027.find((c) => c.id === it.consolidacaoTecnicaId);
            if (found) consByCatId.set(it.categoriaId, found);
          }
        }

        const before = await computeFanatTotals(tx, fanat.id);

        // ===================================================================
        // PHASE CORE: BLOCOS A, B, C, D, E, F, G
        // ===================================================================
        if (phase === "core" || phase === "all") {
          // A1) Béqueres Vidro
          for (const bv of BEQUERES_VIDRO) {
            const prim = catItemById.get(bv.primaryCatId);
            if (!prim) {
              errors.push(`Béquer vidro ${bv.vol}: primaryCatId ${bv.primaryCatId} não encontrado.`);
              continue;
            }
            const oldNames = [prim.item];
            const secRows = bv.mergeCatIds.map((sid) => catItemById.get(sid)).filter((x): x is NonNullable<typeof x> => Boolean(x));
            for (const sec of secRows) oldNames.push(sec.item);

            await tx.itemCatalogo.update({
              where: { id: prim.id },
              data: { item: bv.nomePadrao, valor: bv.valor, tipoBem: "CONSUMO" },
            });

            const oldSet = new Set(oldNames);
            const affected = fanatItensFlat.filter(
              (it) =>
                it.categoriaId === catLabConsumo.id &&
                (oldSet.has(it.itemCatalogoNome ?? "") || oldSet.has(it.itemNomeLivre ?? "")),
            );

            await Promise.all(
              affected.map((it) => {
                const qtd = Number(it.quantidade ?? 1);
                if (it.consolidacaoTecnicaId) consolidacoesTocar.add(it.consolidacaoTecnicaId);
                return tx.itemDfd.update({
                  where: { id: it.id },
                  data: {
                    itemCatalogoNome: bv.nomePadrao,
                    itemNomeLivre: null,
                    tipoBem: "CONSUMO",
                    valorUnit: bv.valor,
                    valorTotal: r2(qtd * bv.valor),
                    itemSubstituidoNome: it.itemSubstituidoNome ?? it.itemCatalogoNome ?? it.itemNomeLivre,
                    itemSubstituidoValorUnit: it.itemSubstituidoValorUnit ?? it.valorUnit,
                    itemSubstituidoTipoBem: it.itemSubstituidoTipoBem ?? it.tipoBem,
                    substituicaoJustificativa: `Padronização de béqueres de vidro borossilicato forma baixa (${bv.vol} = R$ ${bv.valor.toFixed(2)}). ${JUSTIFICATIVA_BASE}`,
                    substituicaoEm: agora,
                  },
                });
              }),
            );

            for (const sec of secRows) {
              await tx.solicitacaoAutorizacaoCotaGeral.updateMany({
                where: { itemCatalogoId: sec.id },
                data: { itemCatalogoId: prim.id },
              });
              await tx.itemCatalogo.delete({ where: { id: sec.id } });
            }
            log.push(`Béquer Vidro ${bv.vol}: ${affected.length} ItemDfd -> R$ ${bv.valor.toFixed(2)} (${secRows.length} catálogos mesclados)`);
          }

          // A2) Béqueres Polipropileno
          await runBatched(BEQUERES_PP, 6, async (bp) => {
            const ic = catItemById.get(bp.catId);
            if (!ic) {
              warnings.push(`Béquer PP ${bp.nomePadrao}: catId ${bp.catId} não encontrado.`);
              return;
            }
            const oldLow = ic.item.toLowerCase();
            await tx.itemCatalogo.update({
              where: { id: ic.id },
              data: { item: bp.nomePadrao, valor: bp.valor, tipoBem: "CONSUMO" },
            });
            const affected = fanatItensFlat.filter(
              (it) =>
                it.categoriaId === catLabConsumo.id &&
                ((it.itemCatalogoNome ?? "").toLowerCase() === oldLow || (it.itemNomeLivre ?? "").toLowerCase() === oldLow),
            );
            await Promise.all(
              affected.map((it) => {
                if (it.consolidacaoTecnicaId) consolidacoesTocar.add(it.consolidacaoTecnicaId);
                return tx.itemDfd.update({
                  where: { id: it.id },
                  data: {
                    itemCatalogoNome: bp.nomePadrao,
                    itemNomeLivre: null,
                    tipoBem: "CONSUMO",
                    itemSubstituidoNome: it.itemSubstituidoNome ?? it.itemCatalogoNome ?? it.itemNomeLivre,
                    substituicaoJustificativa: `Padronização de nomenclatura de béquer de polipropileno. ${JUSTIFICATIVA_BASE}`,
                    substituicaoEm: agora,
                  },
                });
              }),
            );
            log.push(`Béquer PP: "${ic.item}" -> "${bp.nomePadrao}" (${affected.length} ItemDfd)`);
          });

          // B1) Respirador Semifacial
          const respCat = catItemById.get("cmwrzmdqp00s6nq3kl5ro3gun");
          if (respCat) {
            const respOld = respCat.item;
            const respNovo =
              "Respirador semifacial reutilizável em elastômero/silicone ajustável, equipado com par de cartuchos químicos para gases ácidos e vapores orgânicos, com CA vigente";
            await tx.itemCatalogo.update({
              where: { id: respCat.id },
              data: { item: respNovo, valor: 200.0, tipoBem: "CONSUMO" },
            });
            const respItems = fanatItensFlat.filter(
              (it) => it.categoriaId === catLabConsumo.id && (it.itemCatalogoNome === respOld || it.itemNomeLivre === respOld),
            );
            await Promise.all(
              respItems.map((it) => {
                const qtd = Number(it.quantidade ?? 1);
                if (it.consolidacaoTecnicaId) consolidacoesTocar.add(it.consolidacaoTecnicaId);
                return tx.itemDfd.update({
                  where: { id: it.id },
                  data: {
                    itemCatalogoNome: respNovo,
                    itemNomeLivre: null,
                    valorUnit: 200.0,
                    valorTotal: r2(qtd * 200.0),
                    itemSubstituidoNome: it.itemSubstituidoNome ?? respOld,
                    itemSubstituidoValorUnit: it.itemSubstituidoValorUnit ?? it.valorUnit,
                    substituicaoJustificativa: `Padronização sem marca e unificação de preço unitário (R$ 200,00). ${JUSTIFICATIVA_BASE}`,
                    substituicaoEm: agora,
                  },
                });
              }),
            );
            log.push(`Respirador Semifacial: ${respItems.length} ItemDfd padronizados sem marca a R$ 200,00`);
          } else {
            errors.push("Respirador 3M 6200 (cmwrzmdqp00s6nq3kl5ro3gun) não encontrado.");
          }

          // B2) Proveta 100 mL (somente L438 DFD #10 da FANAT)
          const provetaL438 = fanatItensFlat.find(
            (it) =>
              it.dfdNumero === 10 &&
              it.categoriaId === catLabConsumo.id &&
              normWs(it.itemCatalogoNome ?? it.itemNomeLivre).includes("proveta"),
          );
          if (provetaL438) {
            const qtd = Number(provetaL438.quantidade ?? 3);
            await tx.itemDfd.update({
              where: { id: provetaL438.id },
              data: {
                valorUnit: 28.0,
                valorTotal: r2(qtd * 28.0),
                itemSubstituidoValorUnit: provetaL438.itemSubstituidoValorUnit ?? provetaL438.valorUnit,
                substituicaoJustificativa: `Padronização de valor unitário da Proveta 100mL para o valor de catálogo (R$ 28,00). ${JUSTIFICATIVA_BASE}`,
                substituicaoEm: agora,
              },
            });
            if (provetaL438.consolidacaoTecnicaId) consolidacoesTocar.add(provetaL438.consolidacaoTecnicaId);
            log.push(`Proveta 100mL (L438 DFD #10): Qtd ${qtd} x R$ 31,00 -> R$ 28,00`);
          } else {
            errors.push("Proveta L438 no DFD #10 da FANAT não encontrada.");
          }

          // C) 16 Novos Itens da Química
          await runBatched(NOVOS_16_QUIMICA, 8, async (nv) => {
            const dfdAlvo = dfdByNum.get(nv.dfdNumero);
            const catAlvo = catByNome.get(nv.catNome);
            if (!dfdAlvo || !catAlvo) {
              errors.push(`Novo L${nv.linha}: DFD #${nv.dfdNumero} ou categoria "${nv.catNome}" não encontrado.`);
              return;
            }
            await tx.itemCatalogo.upsert({
              where: { categoriaId_item: { categoriaId: catAlvo.id, item: nv.nome } },
              create: { categoriaId: catAlvo.id, item: nv.nome, valor: nv.vUnit, tipoBem: nv.tipoBem, ativo: true },
              update: { valor: nv.vUnit, tipoBem: nv.tipoBem, ativo: true },
            });
            const jaExiste = fanatItensFlat.some(
              (it) => it.dfdId === dfdAlvo.id && it.categoriaId === catAlvo.id && it.itemCatalogoNome === nv.nome,
            );
            if (jaExiste) {
              warnings.push(`Novo L${nv.linha} já existe no DFD #${nv.dfdNumero} — pulado.`);
              return;
            }
            const cons = consByCatId.get(catAlvo.id);
            const pncpRef = pncpByCatId.get(catAlvo.id) ?? cons?.codigoPca ?? cons?.codigosPncp?.[0] ?? null;
            await tx.itemDfd.create({
              data: {
                dfdId: dfdAlvo.id,
                tipo: "MATERIAL",
                enquadramento: "GERAL",
                categoriaId: catAlvo.id,
                itemCatalogoNome: nv.nome,
                tipoBem: nv.tipoBem,
                quantidade: nv.qtd,
                valorUnit: nv.vUnit,
                valorTotal: r2(nv.qtd * nv.vUnit),
                correlacao: nv.corr,
                processoSeiOrigem: PROCESSO_SEI_FANAT,
                setorSolicitanteTexto: "FANAT - Química",
                consolidacaoTecnicaId: cons?.id ?? null,
                codigoPncpReferencia: pncpRef,
              },
            });
            if (cons?.id) consolidacoesTocar.add(cons.id);
            log.push(`Novo L${nv.linha} -> DFD #${nv.dfdNumero} [${nv.catNome}]: ${nv.qtd} x R$ ${nv.vUnit.toFixed(2)}`);
          });

          // D) 9 Acréscimos + 1 Redução L457
          await runBatched(AJUSTES_QTD, 10, async (aj) => {
            const alvo = fanatItensFlat.find(
              (it) =>
                it.dfdNumero === aj.dfdNumero &&
                normWs(it.itemCatalogoNome ?? it.itemNomeLivre).includes(normWs(aj.matchSub)) &&
                Math.abs(Number(it.quantidade ?? 0) - aj.qtdAntes) < 0.01 &&
                Math.abs(Number(it.valorUnit ?? 0) - aj.vUnit) < 0.05,
            );
            if (!alvo) {
              errors.push(`Ajuste Qtd L${aj.linha} (${aj.matchSub}) não encontrado no DFD #${aj.dfdNumero}.`);
              return;
            }
            const novoTot = r2(aj.qtdDepois * Number(alvo.valorUnit));
            await tx.itemDfd.update({
              where: { id: alvo.id },
              data: {
                quantidade: aj.qtdDepois,
                valorTotal: novoTot,
                substituicaoJustificativa: `Revisão de quantidade na Diligência FANAT (Qtd ${aj.qtdAntes} -> ${aj.qtdDepois}). ${JUSTIFICATIVA_BASE}`,
                substituicaoEm: agora,
              },
            });
            if (alvo.consolidacaoTecnicaId) consolidacoesTocar.add(alvo.consolidacaoTecnicaId);
            log.push(`Ajuste Qtd L${aj.linha} (DFD #${aj.dfdNumero}): ${aj.qtdAntes} -> ${aj.qtdDepois}`);
          });

          // E) Desmembramento Resistores L445-L447 (DFD #10, Lab. Consumo, OP)
          const resOrig = fanatItensFlat.find(
            (it) => it.dfdNumero === 10 && normWs(it.itemCatalogoNome ?? it.itemNomeLivre).includes("resistores (100 ohms"),
          );
          if (!resOrig) {
            errors.push("Item original Resistores não encontrado no DFD #10.");
          } else {
            const resSpecs = [
              "Resistor 100 Ohm, 2 W (kit com 20 unidades)",
              "Resistor 220 Ohm, 2 W (kit com 20 unidades)",
              "Resistor 4700 Ohm, 2 W (kit com 20 unidades)",
            ];
            await Promise.all(
              resSpecs.map((nomeRes) =>
                tx.itemCatalogo.upsert({
                  where: { categoriaId_item: { categoriaId: catLabConsumo.id, item: nomeRes } },
                  create: { categoriaId: catLabConsumo.id, item: nomeRes, valor: 16.0, tipoBem: "CONSUMO", ativo: true },
                  update: { valor: 16.0, tipoBem: "CONSUMO", ativo: true },
                }),
              ),
            );
            await tx.itemDfd.update({
              where: { id: resOrig.id },
              data: {
                categoriaId: catLabConsumo.id,
                itemCatalogoNome: resSpecs[0],
                itemNomeLivre: null,
                tipoBem: "CONSUMO",
                quantidade: 1,
                valorUnit: 16.0,
                valorTotal: 16.0,
                itemSubstituidoNome: resOrig.itemSubstituidoNome ?? resOrig.itemCatalogoNome ?? resOrig.itemNomeLivre,
                itemSubstituidoValorUnit: resOrig.itemSubstituidoValorUnit ?? resOrig.valorUnit,
                substituicaoJustificativa: `Desmembramento 1->3 dos resistores (L445-L447) mantidos em Laboratório - Consumo. ${JUSTIFICATIVA_BASE}`,
                substituicaoEm: agora,
              },
            });
            await Promise.all(
              resSpecs.slice(1).map((nomeRes) =>
                tx.itemDfd.create({
                  data: {
                    dfdId: resOrig.dfdId,
                    tipo: "MATERIAL",
                    enquadramento: resOrig.enquadramento,
                    categoriaId: catLabConsumo.id,
                    itemCatalogoNome: nomeRes,
                    tipoBem: "CONSUMO",
                    quantidade: 1,
                    valorUnit: 16.0,
                    valorTotal: 16.0,
                    correlacao: resOrig.correlacao,
                    processoSeiOrigem: resOrig.processoSeiOrigem ?? PROCESSO_SEI_FANAT,
                    setorSolicitanteTexto: resOrig.setorSolicitanteTexto ?? "FANAT - Física",
                    consolidacaoTecnicaId: resOrig.consolidacaoTecnicaId,
                    codigoPncpReferencia: resOrig.codigoPncpReferencia,
                  },
                }),
              ),
            );
            if (resOrig.consolidacaoTecnicaId) consolidacoesTocar.add(resOrig.consolidacaoTecnicaId);
            log.push("Desmembramento Resistores (DFD #10, Lab. Consumo, OP): 50x16 -> 3x16 (R$ 48)");
          }

          // F) 11 Exclusões auditadas FANAT
          const usedExclIds = new Set<string>();
          const exclAlvos: { linha: number; dfdNumero: number; enq: string; item: (typeof fanatItensFlat)[number] }[] = [];
          for (const ex of EXCLUSOES_11_FANAT) {
            const alvo = fanatItensFlat.find(
              (it) =>
                !usedExclIds.has(it.id) &&
                it.dfdNumero === ex.dfdNumero &&
                normWs(it.itemCatalogoNome ?? it.itemNomeLivre).includes(normWs(ex.matchSub)) &&
                Math.abs(Number(it.quantidade ?? 0) - ex.qtd) < 0.01 &&
                Math.abs(Number(it.valorUnit ?? 0) - ex.vUnit) < 0.05 &&
                (!ex.enq || it.enquadramento === ex.enq),
            );
            if (!alvo) {
              errors.push(`Exclusão L${ex.linha} (${ex.matchSub}) não encontrada no DFD #${ex.dfdNumero}.`);
            } else {
              usedExclIds.add(alvo.id);
              exclAlvos.push({ linha: ex.linha, dfdNumero: ex.dfdNumero, enq: alvo.enquadramento, item: alvo });
            }
          }
          await runBatched(exclAlvos, 11, async ({ linha, dfdNumero, enq, item }) => {
            await tx.itemDfd.update({
              where: { id: item.id },
              data: {
                excluidoTecnicamente: true,
                exclusaoTecnicaJustificativa: `Exclusão por duplicidade solicitada pela própria FANAT na Diligência SEI ${PROCESSO_SEI_FANAT} (linha ${linha} da planilha).`,
                exclusaoTecnicaEm: agora,
              },
            });
            if (item.consolidacaoTecnicaId) consolidacoesTocar.add(item.consolidacaoTecnicaId);
            log.push(`Exclusão auditada L${linha} (DFD #${dfdNumero}, ${enq}): -R$ ${Number(item.valorTotal).toFixed(2)}`);
          });

          // G) Movimentação L14 (Formol 10% 1L): Material de Expediente -> Laboratório - Consumo
          const l14Item = fanatItensFlat.find(
            (it) => it.dfdNumero === 11 && normWs(it.itemCatalogoNome ?? it.itemNomeLivre).includes("formaldeído 10%"),
          );
          if (!l14Item) {
            errors.push("L14 (Formaldeído 10% 1 litro) não encontrado no DFD #11.");
          } else {
            const novoNomeL14 =
              "Formaldeído (Formol) solução aquosa a 10%, tamponado ou neutro, para conservação biológica, frasco de 1 litro";
            const catL14 = catItemById.get("cmwrzmec001lsnq3kvss2svn3");
            if (catL14) {
              await tx.itemCatalogo.update({
                where: { id: catL14.id },
                data: { categoriaId: catLabConsumo.id, item: novoNomeL14, tipoBem: "CONSUMO" },
              });
            }
            const mov = await sincronizarMovimentacaoCategoriaItemTx(tx, {
              itemDfdId: l14Item.id,
              novaCategoriaId: catLabConsumo.id,
              justificativa: `Recategorização de reagente laboratorial (Formol 10% 1L) de Material de Expediente para Laboratório - Consumo. ${JUSTIFICATIVA_BASE}`,
              autorNome: "PROAD (Diligência FANAT)",
              novoItemCatalogoNome: novoNomeL14,
              limparNomeLivre: true,
              novoTipoBem: "CONSUMO",
            });
            const consLabCons = consByCatId.get(catLabConsumo.id);
            const pncpLabCons = pncpByCatId.get(catLabConsumo.id) ?? consLabCons?.codigoPca ?? consLabCons?.codigosPncp?.[0] ?? null;
            if (pncpLabCons) {
              await tx.itemDfd.update({ where: { id: l14Item.id }, data: { codigoPncpReferencia: pncpLabCons } });
            }
            if (mov.consolidacaoOrigemId) consolidacoesTocar.add(mov.consolidacaoOrigemId);
            if (mov.consolidacaoDestinoId) consolidacoesTocar.add(mov.consolidacaoDestinoId);
            log.push("Movido L14 (Formol 10% 1L, R$ 2.000,00): Material de Expediente -> Laboratório - Consumo");
          }
        }

        // ===================================================================
        // PHASE C4: BLOCO H (80 atualizações de texto detalhado sem marca)
        // ===================================================================
        if (phase === "c4" || phase === "all") {
          // ONE bulk query for ALL non-FANAT active ItemDfd names across touched categories!
          const touchedNames = [
            ...c4Payload.c4Exclusivos.map((x) => catItemById.get(x.catId)?.item).filter((x): x is string => Boolean(x)),
            ...c4Payload.c4Livres.map((x) => x.sysName),
          ];
          const nonFanatUses = touchedNames.length
            ? await tx.itemDfd.findMany({
                where: {
                  excluidoTecnicamente: false,
                  dfd: { unidadeId: { not: fanat.id } },
                  OR: [{ itemCatalogoNome: { in: touchedNames } }, { itemNomeLivre: { in: touchedNames } }],
                },
                select: { categoriaId: true, itemCatalogoNome: true, itemNomeLivre: true },
              })
            : [];
          const sharedKeys = new Set<string>();
          for (const u of nonFanatUses) {
            if (u.itemCatalogoNome) sharedKeys.add(`${u.categoriaId}|||${u.itemCatalogoNome}`);
            if (u.itemNomeLivre) sharedKeys.add(`${u.categoriaId}|||${u.itemNomeLivre}`);
          }

          // H1) Luvas nitrílicas L39 / L40
          for (const lv of c4Payload.c4Luvas) {
            await tx.itemCatalogo.upsert({
              where: { categoriaId_item: { categoriaId: catLimpeza.id, item: lv.novoNome } },
              create: {
                categoriaId: catLimpeza.id,
                item: lv.novoNome,
                descricaoTecnica: lv.descTecnica,
                valor: lv.vUnit,
                tipoBem: "CONSUMO",
                ativo: true,
              },
              update: { descricaoTecnica: lv.descTecnica, valor: lv.vUnit, tipoBem: "CONSUMO", ativo: true },
            });
            const alvo = fanatItensFlat.find(
              (it) =>
                it.dfdNumero === lv.dfdNumero &&
                it.categoriaId === catLimpeza.id &&
                normWs(it.itemCatalogoNome ?? it.itemNomeLivre) === normWs(lv.sysName) &&
                Math.abs(Number(it.quantidade ?? 0) - lv.qtd) < 0.01 &&
                Math.abs(Number(it.valorUnit ?? 0) - lv.vUnit) < 0.05,
            );
            if (!alvo) {
              warnings.push(`C4 Luva L${lv.linha} não encontrada no DFD #${lv.dfdNumero}.`);
              continue;
            }
            await tx.itemDfd.update({
              where: { id: alvo.id },
              data: {
                itemCatalogoNome: lv.novoNome,
                itemNomeLivre: null,
                itemSubstituidoNome: alvo.itemSubstituidoNome ?? alvo.itemCatalogoNome ?? alvo.itemNomeLivre,
                substituicaoJustificativa: `Desvinculação de Luva látex compartilhada para Luva nitrílica própria da FANAT (preservando demais unidades). ${JUSTIFICATIVA_BASE}`,
                substituicaoEm: agora,
              },
            });
            if (alvo.consolidacaoTecnicaId) consolidacoesTocar.add(alvo.consolidacaoTecnicaId);
            log.push(`C4 Luva nitrílica L${lv.linha} (DFD #${lv.dfdNumero}): desvinculada sem tocar nas outras unidades`);
          }

          // H2) 71 Exclusivos FANAT (batched 12 at a time!)
          let c4ExclOk = 0;
          await runBatched(c4Payload.c4Exclusivos, 12, async (ex) => {
            if (normWs(ex.sysName) === normWs(ex.novoNome)) return;
            const ic = catItemById.get(ex.catId);
            if (!ic) {
              warnings.push(`C4 L${ex.linha}: catId ${ex.catId} não encontrado.`);
              return;
            }
            if (sharedKeys.has(`${ic.categoriaId}|||${ic.item}`)) {
              warnings.push(`C4 L${ex.linha}: catálogo "${ic.item.slice(0, 40)}" compartilhado fora da FANAT — preservado!`);
              return;
            }
            const oldItemName = ic.item;
            const col = catItemByCatAndName.get(`${ic.categoriaId}|||${ex.novoNome}`);
            if (!col || col.id === ic.id) {
              await tx.itemCatalogo.update({ where: { id: ic.id }, data: { item: ex.novoNome } });
            }
            const itensFanatAlvo = fanatItensFlat.filter(
              (it) =>
                it.categoriaId === ic.categoriaId &&
                (it.itemCatalogoNome === oldItemName || it.itemNomeLivre === oldItemName),
            );
            await Promise.all(
              itensFanatAlvo.map((it) => {
                if (it.consolidacaoTecnicaId) consolidacoesTocar.add(it.consolidacaoTecnicaId);
                return tx.itemDfd.update({
                  where: { id: it.id },
                  data: {
                    itemCatalogoNome: ex.novoNome,
                    itemNomeLivre: null,
                    itemSubstituidoNome: it.itemSubstituidoNome ?? oldItemName,
                    substituicaoJustificativa: `Atualização de especificação detalhada/sem marca da Diligência FANAT (Qtd e Valor inalterados). ${JUSTIFICATIVA_BASE}`,
                    substituicaoEm: agora,
                  },
                });
              }),
            );
            c4ExclOk++;
          });
          log.push(`C4 Exclusivos FANAT atualizados: ${c4ExclOk} itens (Qtd/Valor preservados)`);

          // H3) 7 Livres / espaços duplos
          let c4LivOk = 0;
          await runBatched(c4Payload.c4Livres, 7, async (lv) => {
            const alvo = fanatItensFlat.find(
              (it) =>
                it.dfdNumero === lv.dfdNumero &&
                normWs(it.itemCatalogoNome ?? it.itemNomeLivre) === normWs(lv.sysName) &&
                Math.abs(Number(it.quantidade ?? 0) - lv.qtd) < 0.01 &&
                Math.abs(Number(it.valorUnit ?? 0) - lv.vUnit) < 0.05,
            );
            if (!alvo) {
              warnings.push(`C4 Livre L${lv.linha} não encontrado no DFD #${lv.dfdNumero}.`);
              return;
            }
            const origName = alvo.itemCatalogoNome ?? alvo.itemNomeLivre ?? lv.sysName;
            const ic = catItemByCatAndName.get(`${alvo.categoriaId}|||${origName}`);
            if (ic && !sharedKeys.has(`${ic.categoriaId}|||${ic.item}`) && !catItemByCatAndName.has(`${ic.categoriaId}|||${lv.novoNome}`)) {
              await tx.itemCatalogo.update({ where: { id: ic.id }, data: { item: lv.novoNome } });
            }
            await tx.itemDfd.update({
              where: { id: alvo.id },
              data: {
                ...(alvo.itemCatalogoNome ? { itemCatalogoNome: lv.novoNome } : { itemNomeLivre: lv.novoNome }),
                itemSubstituidoNome: alvo.itemSubstituidoNome ?? origName,
                substituicaoJustificativa: `Atualização de especificação detalhada/sem marca da Diligência FANAT (Qtd e Valor inalterados). ${JUSTIFICATIVA_BASE}`,
                substituicaoEm: agora,
              },
            });
            if (alvo.consolidacaoTecnicaId) consolidacoesTocar.add(alvo.consolidacaoTecnicaId);
            c4LivOk++;
          });
          log.push(`C4 Livres/espaços atualizados: ${c4LivOk} itens (Qtd/Valor preservados)`);
        }

        // ===================================================================
        // BLOCO I: RECOMPILAÇÃO DE ItemEtp EM TODAS AS CONSOLIDAÇÕES TOCADAS
        // ===================================================================
        for (const cid of consolidacoesTocar) {
          await recompilarItensEtpPreservandoEspecificacoesTx(tx, cid);
        }
        log.push(`ItemEtp recompilado em ${consolidacoesTocar.size} consolidação(ões) técnica(s)`);

        const after = await computeFanatTotals(tx, fanat.id);
        const resultado = {
          dryRun,
          phase,
          errors,
          warnings,
          before,
          after,
          deltas: {
            matGeral: r2(after.matGeral - before.matGeral),
            matOp: r2(after.matOp - before.matOp),
            matTotal: r2(after.matTotal - before.matTotal),
            geralTotal: r2(after.geralTotal - before.geralTotal),
          },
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
    console.error("[conciliar-diligencia-fanat]", err);
    return NextResponse.json(
      { erro: err instanceof Error ? err.message : "Erro interno na conciliação." },
      { status: 500 },
    );
  }
}
