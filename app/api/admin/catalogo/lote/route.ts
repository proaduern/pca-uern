import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { obterSessao } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type TipoBem = "CONSUMO" | "PERMANENTE";

type OperacaoLote =
  | {
      tipo: "mesclar";
      codigo?: string;
      origemId: string;
      destinoId: string;
      atualizarValoresDfd?: boolean;
      justificativa?: string;
    }
  | {
      tipo: "mover_ou_editar";
      codigo?: string;
      itemId: string;
      categoriaId?: string;
      item?: string;
      valor?: number;
      tipoBem?: TipoBem;
      justificativa?: string;
    }
  | {
      tipo: "excluir";
      codigo?: string;
      itemId: string;
    };

interface ResultadoOperacao {
  indice: number;
  codigo?: string;
  tipo: OperacaoLote["tipo"];
  status: "OK" | "DRY_RUN" | "IGNORADO" | "ERRO";
  detalhe: string;
  dfdsAtualizados: number;
}

async function mesclarItensInterno(
  origemId: string,
  destinoId: string,
  opcoes: { atualizarValoresDfd?: boolean; justificativa?: string; dryRun?: boolean },
  dfdsRevalidar: Set<string>,
): Promise<{ ok: boolean; detalhe: string; dfdsAtualizados: number }> {
  if (!origemId || !destinoId || origemId === destinoId) {
    return { ok: false, detalhe: "Origem e destino inválidos ou iguais.", dfdsAtualizados: 0 };
  }

  const [origem, destino] = await Promise.all([
    prisma.itemCatalogo.findUnique({ where: { id: origemId }, include: { categoria: true } }),
    prisma.itemCatalogo.findUnique({ where: { id: destinoId }, include: { categoria: true } }),
  ]);

  if (!origem || !destino) {
    return {
      ok: false,
      detalhe: `Item não encontrado (origem=${Boolean(origem)}, destino=${Boolean(destino)}).`,
      dfdsAtualizados: 0,
    };
  }

  const itensDfdAfetados = await prisma.itemDfd.findMany({
    where: {
      categoriaId: origem.categoriaId,
      OR: [{ itemCatalogoNome: origem.item }, { itemNomeLivre: origem.item }],
    },
  });

  const itensTecAfetados = await prisma.itemTecnico.findMany({
    where: {
      categoriaId: origem.categoriaId,
      item: origem.item,
    },
  });

  if (opcoes.dryRun) {
    return {
      ok: true,
      detalhe: `[DRY-RUN] Mesclar [${origem.categoria.nome}] "${origem.item.slice(0, 60)}" -> [${destino.categoria.nome}] "${destino.item.slice(0, 60)}" (${itensDfdAfetados.length} DFDs, ${itensTecAfetados.length} tec)`,
      dfdsAtualizados: itensDfdAfetados.length,
    };
  }

  const motivoPadrao = `Padronização/mesclagem de catálogo pela PROAD: item original "${origem.item}" (${origem.categoria.nome}) unificado ao item padronizado "${destino.item}" (${destino.categoria.nome}).`;
  const observacaoExtra = opcoes.justificativa?.trim();
  const motivoFinal = observacaoExtra ? `${motivoPadrao} Motivo/Obs.: ${observacaoExtra}` : motivoPadrao;
  const agora = new Date();

  const gruposDfd = new Map<string, { ids: string[]; data: Prisma.ItemDfdUncheckedUpdateManyInput }>();
  for (const idfd of itensDfdAfetados) {
    dfdsRevalidar.add(idfd.dfdId);
    const nomeOriginal =
      idfd.itemSubstituidoNome ?? idfd.itemCatalogoNome ?? idfd.itemNomeLivre ?? origem.item;
    const valorUnitOriginal = idfd.itemSubstituidoValorUnit ?? idfd.valorUnit ?? origem.valor;
    const tipoBemOriginal = idfd.itemSubstituidoTipoBem ?? idfd.tipoBem ?? origem.tipoBem;
    const limparNomeLivre = idfd.itemNomeLivre === origem.item;

    const novoValorUnit = opcoes.atualizarValoresDfd ? destino.valor : undefined;
    const novoValorTotal =
      opcoes.atualizarValoresDfd && idfd.quantidade != null
        ? Number(destino.valor) * Number(idfd.quantidade)
        : undefined;

    const chave = [
      nomeOriginal,
      valorUnitOriginal != null ? String(valorUnitOriginal) : "",
      tipoBemOriginal ?? "",
      limparNomeLivre ? "1" : "0",
      novoValorUnit != null ? String(novoValorUnit) : "",
      novoValorTotal != null ? String(novoValorTotal) : "",
    ].join("|");

    const existente = gruposDfd.get(chave);
    if (existente) {
      existente.ids.push(idfd.id);
    } else {
      gruposDfd.set(chave, {
        ids: [idfd.id],
        data: {
          categoriaId: destino.categoriaId,
          itemCatalogoNome: destino.item,
          ...(limparNomeLivre ? { itemNomeLivre: null } : {}),
          tipoBem: destino.tipoBem,
          ...(novoValorUnit !== undefined ? { valorUnit: novoValorUnit } : {}),
          ...(novoValorTotal !== undefined ? { valorTotal: novoValorTotal } : {}),
          itemSubstituidoNome: nomeOriginal,
          itemSubstituidoValorUnit: valorUnitOriginal,
          itemSubstituidoTipoBem: tipoBemOriginal,
          substituicaoJustificativa: motivoFinal,
          substituicaoEm: agora,
        },
      });
    }
  }

  const gruposTec = new Map<
    string,
    { ids: string[]; data: Prisma.ItemTecnicoUncheckedUpdateManyInput }
  >();
  for (const itec of itensTecAfetados) {
    const nomeOriginal = itec.itemSubstituidoNome ?? itec.item;
    const valorUnitOriginal = itec.itemSubstituidoValorUnit ?? itec.valorUnit;
    const tipoBemOriginal = itec.itemSubstituidoTipoBem ?? itec.tipoBem;
    const chave = [
      nomeOriginal,
      valorUnitOriginal != null ? String(valorUnitOriginal) : "",
      tipoBemOriginal ?? "",
    ].join("|");

    const existente = gruposTec.get(chave);
    if (existente) {
      existente.ids.push(itec.id);
    } else {
      gruposTec.set(chave, {
        ids: [itec.id],
        data: {
          categoriaId: destino.categoriaId,
          item: destino.item,
          tipoBem: destino.tipoBem,
          itemSubstituidoNome: nomeOriginal,
          itemSubstituidoValorUnit: valorUnitOriginal,
          itemSubstituidoTipoBem: tipoBemOriginal,
          substituicaoJustificativa: motivoFinal,
          substituicaoEm: agora,
        },
      });
    }
  }

  await prisma.$transaction(
    async (tx) => {
      for (const grupo of gruposDfd.values()) {
        await tx.itemDfd.updateMany({
          where: { id: { in: grupo.ids } },
          data: grupo.data,
        });
      }
      for (const grupo of gruposTec.values()) {
        await tx.itemTecnico.updateMany({
          where: { id: { in: grupo.ids } },
          data: grupo.data,
        });
      }
      await tx.solicitacaoAutorizacaoCotaGeral.updateMany({
        where: { itemCatalogoId: origem.id },
        data: { itemCatalogoId: destino.id, categoriaId: destino.categoriaId },
      });
      if (origem.liberadoCotaGeralParaOP && !destino.liberadoCotaGeralParaOP) {
        await tx.itemCatalogo.update({
          where: { id: destino.id },
          data: { liberadoCotaGeralParaOP: true },
        });
      }
      await tx.itemCatalogo.delete({ where: { id: origem.id } });
    },
    { maxWait: 15000, timeout: 30000 },
  );

  return {
    ok: true,
    detalhe: `Mesclado [${origem.categoria.nome}] "${origem.item.slice(0, 55)}" -> [${destino.categoria.nome}] "${destino.item.slice(0, 55)}"`,
    dfdsAtualizados: itensDfdAfetados.length,
  };
}

export async function POST(request: NextRequest) {
  const sessao = await obterSessao();
  if (!sessao || sessao.tipo !== "ADMIN") {
    return NextResponse.json(
      { erro: "Acesso restrito ao administrador geral do sistema." },
      { status: 403 },
    );
  }

  let body: { operacoes?: OperacaoLote[]; dryRun?: boolean };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ erro: "JSON inválido." }, { status: 400 });
  }

  const operacoes = Array.isArray(body.operacoes) ? body.operacoes : [];
  const dryRun = Boolean(body.dryRun);

  if (operacoes.length === 0) {
    return NextResponse.json({ erro: "Informe ao menos uma operação." }, { status: 400 });
  }

  const resultados: ResultadoOperacao[] = [];
  const dfdsRevalidar = new Set<string>();
  let totalDfdsAtualizados = 0;

  for (let i = 0; i < operacoes.length; i++) {
    const op = operacoes[i];
    try {
      if (op.tipo === "mesclar") {
        const res = await mesclarItensInterno(
          op.origemId,
          op.destinoId,
          {
            atualizarValoresDfd: Boolean(op.atualizarValoresDfd),
            justificativa: op.justificativa,
            dryRun,
          },
          dfdsRevalidar,
        );
        totalDfdsAtualizados += res.dfdsAtualizados;
        resultados.push({
          indice: i,
          codigo: op.codigo,
          tipo: op.tipo,
          status: res.ok ? (dryRun ? "DRY_RUN" : "OK") : "ERRO",
          detalhe: res.detalhe,
          dfdsAtualizados: res.dfdsAtualizados,
        });
      } else if (op.tipo === "mover_ou_editar") {
        const atual = await prisma.itemCatalogo.findUnique({
          where: { id: op.itemId },
          include: { categoria: true },
        });
        if (!atual) {
          resultados.push({
            indice: i,
            codigo: op.codigo,
            tipo: op.tipo,
            status: "ERRO",
            detalhe: `Item ${op.itemId} não encontrado.`,
            dfdsAtualizados: 0,
          });
          continue;
        }

        const novaCategoriaId = op.categoriaId ?? atual.categoriaId;
        const novoNome = (op.item ?? atual.item).trim();
        const novoValor = op.valor !== undefined ? Number(op.valor) : Number(atual.valor);
        const novoTipoBem = op.tipoBem ?? atual.tipoBem;

        if (!novaCategoriaId || !novoNome || !(novoValor > 0)) {
          resultados.push({
            indice: i,
            codigo: op.codigo,
            tipo: op.tipo,
            status: "ERRO",
            detalhe: "Parâmetros inválidos para mover/editar.",
            dfdsAtualizados: 0,
          });
          continue;
        }

        const catDestino = await prisma.categoria.findUnique({ where: { id: novaCategoriaId } });
        if (!catDestino) {
          resultados.push({
            indice: i,
            codigo: op.codigo,
            tipo: op.tipo,
            status: "ERRO",
            detalhe: `Categoria destino ${novaCategoriaId} não encontrada.`,
            dfdsAtualizados: 0,
          });
          continue;
        }

        const colisao = await prisma.itemCatalogo.findFirst({
          where: {
            categoriaId: novaCategoriaId,
            item: novoNome,
            id: { not: atual.id },
          },
        });

        if (colisao) {
          const res = await mesclarItensInterno(
            atual.id,
            colisao.id,
            {
              atualizarValoresDfd: false,
              justificativa: op.justificativa ?? "Realocação no catálogo para item já existente.",
              dryRun,
            },
            dfdsRevalidar,
          );
          totalDfdsAtualizados += res.dfdsAtualizados;
          resultados.push({
            indice: i,
            codigo: op.codigo,
            tipo: op.tipo,
            status: res.ok ? (dryRun ? "DRY_RUN" : "OK") : "ERRO",
            detalhe: `(colisão -> mescla) ${res.detalhe}`,
            dfdsAtualizados: res.dfdsAtualizados,
          });
          continue;
        }

        const mudouCategoria = atual.categoriaId !== novaCategoriaId;
        const mudouNome = atual.item !== novoNome;
        const mudouTipo = atual.tipoBem !== novoTipoBem;
        const mudouValor = Math.abs(Number(atual.valor) - novoValor) > 0.001;

        if (!mudouCategoria && !mudouNome && !mudouTipo && !mudouValor) {
          resultados.push({
            indice: i,
            codigo: op.codigo,
            tipo: op.tipo,
            status: "IGNORADO",
            detalhe: `Sem alteração necessária em "${atual.item.slice(0, 60)}".`,
            dfdsAtualizados: 0,
          });
          continue;
        }

        const dfdItens =
          mudouCategoria || mudouNome || mudouTipo
            ? await prisma.itemDfd.findMany({
                where: {
                  categoriaId: atual.categoriaId,
                  OR: [{ itemCatalogoNome: atual.item }, { itemNomeLivre: atual.item }],
                },
              })
            : [];

        const tecItens =
          mudouCategoria || mudouNome || mudouTipo
            ? await prisma.itemTecnico.findMany({
                where: {
                  categoriaId: atual.categoriaId,
                  item: atual.item,
                },
              })
            : [];

        if (dryRun) {
          totalDfdsAtualizados += dfdItens.length;
          resultados.push({
            indice: i,
            codigo: op.codigo,
            tipo: op.tipo,
            status: "DRY_RUN",
            detalhe: `[DRY-RUN] Editar/mover "${atual.item.slice(0, 50)}" [${atual.categoria.nome}/${atual.tipoBem}/R$${Number(atual.valor).toFixed(2)}] -> [${catDestino.nome}/${novoTipoBem}/R$${novoValor.toFixed(2)}] (${dfdItens.length} DFDs)`,
            dfdsAtualizados: dfdItens.length,
          });
          continue;
        }

        const agora = new Date();
        const registrarRastro = mudouCategoria || mudouNome || mudouTipo;
        const motivoAuto =
          op.justificativa?.trim() ||
          `Padronização/realocação de catálogo pela PROAD: "${atual.item}" (${atual.categoria.nome}, ${atual.tipoBem === "CONSUMO" ? "Consumo" : "Permanente"}) → "${novoNome}" (${catDestino.nome}, ${novoTipoBem === "CONSUMO" ? "Consumo" : "Permanente"}).`;

        const gruposDfd = new Map<
          string,
          { ids: string[]; data: Prisma.ItemDfdUncheckedUpdateManyInput }
        >();
        for (const idfd of dfdItens) {
          dfdsRevalidar.add(idfd.dfdId);
          const limparNomeLivre = idfd.itemNomeLivre === atual.item;
          const nomeOriginal =
            idfd.itemSubstituidoNome ?? idfd.itemCatalogoNome ?? idfd.itemNomeLivre ?? atual.item;
          const valorUnitOriginal = idfd.itemSubstituidoValorUnit ?? idfd.valorUnit;
          const tipoBemOriginal = idfd.itemSubstituidoTipoBem ?? idfd.tipoBem;
          const justificativaFinal = idfd.substituicaoJustificativa
            ? `${idfd.substituicaoJustificativa} | ${motivoAuto}`
            : motivoAuto;

          const chave = [
            limparNomeLivre ? "1" : "0",
            nomeOriginal,
            valorUnitOriginal != null ? String(valorUnitOriginal) : "",
            tipoBemOriginal ?? "",
            justificativaFinal,
          ].join("|");

          const ex = gruposDfd.get(chave);
          if (ex) {
            ex.ids.push(idfd.id);
          } else {
            gruposDfd.set(chave, {
              ids: [idfd.id],
              data: {
                categoriaId: novaCategoriaId,
                itemCatalogoNome: novoNome,
                ...(limparNomeLivre ? { itemNomeLivre: null } : {}),
                tipoBem: novoTipoBem,
                ...(registrarRastro
                  ? {
                      itemSubstituidoNome: nomeOriginal,
                      itemSubstituidoValorUnit: valorUnitOriginal,
                      itemSubstituidoTipoBem: tipoBemOriginal,
                      substituicaoJustificativa: justificativaFinal,
                      substituicaoEm: agora,
                    }
                  : {}),
              },
            });
          }
        }

        await prisma.$transaction(
          async (tx) => {
            await tx.itemCatalogo.update({
              where: { id: atual.id },
              data: {
                categoriaId: novaCategoriaId,
                item: novoNome,
                valor: novoValor,
                tipoBem: novoTipoBem,
              },
            });
            for (const grupo of gruposDfd.values()) {
              await tx.itemDfd.updateMany({
                where: { id: { in: grupo.ids } },
                data: grupo.data,
              });
            }
            if (tecItens.length > 0) {
              await tx.itemTecnico.updateMany({
                where: { id: { in: tecItens.map((t) => t.id) } },
                data: {
                  categoriaId: novaCategoriaId,
                  item: novoNome,
                  tipoBem: novoTipoBem,
                  substituicaoJustificativa: motivoAuto,
                  substituicaoEm: agora,
                },
              });
            }
            if (mudouCategoria) {
              await tx.solicitacaoAutorizacaoCotaGeral.updateMany({
                where: { itemCatalogoId: atual.id },
                data: { categoriaId: novaCategoriaId },
              });
            }
          },
          { maxWait: 15000, timeout: 30000 },
        );

        totalDfdsAtualizados += dfdItens.length;
        resultados.push({
          indice: i,
          codigo: op.codigo,
          tipo: op.tipo,
          status: "OK",
          detalhe: `Atualizado "${novoNome.slice(0, 50)}" [${atual.categoria.nome}/${atual.tipoBem}/R$${Number(atual.valor).toFixed(2)}] -> [${catDestino.nome}/${novoTipoBem}/R$${novoValor.toFixed(2)}]`,
          dfdsAtualizados: dfdItens.length,
        });
      } else if (op.tipo === "excluir") {
        const itemCat = await prisma.itemCatalogo.findUnique({
          where: { id: op.itemId },
          include: { categoria: true },
        });
        if (!itemCat) {
          resultados.push({
            indice: i,
            codigo: op.codigo,
            tipo: op.tipo,
            status: "IGNORADO",
            detalhe: `Item ${op.itemId} já não existe.`,
            dfdsAtualizados: 0,
          });
          continue;
        }
        const emUso = await prisma.itemDfd.count({
          where: {
            categoriaId: itemCat.categoriaId,
            OR: [{ itemCatalogoNome: itemCat.item }, { itemNomeLivre: itemCat.item }],
          },
        });
        if (emUso > 0) {
          resultados.push({
            indice: i,
            codigo: op.codigo,
            tipo: op.tipo,
            status: "ERRO",
            detalhe: `Bloqueado: "${itemCat.item.slice(0, 50)}" está em uso em ${emUso} DFD(s).`,
            dfdsAtualizados: 0,
          });
          continue;
        }
        if (dryRun) {
          resultados.push({
            indice: i,
            codigo: op.codigo,
            tipo: op.tipo,
            status: "DRY_RUN",
            detalhe: `[DRY-RUN] Excluir sem uso [${itemCat.categoria.nome}] "${itemCat.item.slice(0, 55)}"`,
            dfdsAtualizados: 0,
          });
          continue;
        }
        await prisma.$transaction([
          prisma.solicitacaoAutorizacaoCotaGeral.updateMany({
            where: { itemCatalogoId: itemCat.id },
            data: { itemCatalogoId: null },
          }),
          prisma.itemCatalogo.delete({ where: { id: itemCat.id } }),
        ]);
        resultados.push({
          indice: i,
          codigo: op.codigo,
          tipo: op.tipo,
          status: "OK",
          detalhe: `Excluído sem uso [${itemCat.categoria.nome}] "${itemCat.item.slice(0, 55)}"`,
          dfdsAtualizados: 0,
        });
      }
    } catch (erro) {
      console.error("[/api/admin/catalogo/lote]", i, op, erro);
      resultados.push({
        indice: i,
        codigo: op.codigo,
        tipo: op.tipo,
        status: "ERRO",
        detalhe: erro instanceof Error ? erro.message : "Erro inesperado",
        dfdsAtualizados: 0,
      });
    }
  }

  if (!dryRun) {
    revalidatePath("/admin/catalogo");
    revalidatePath("/admin/pca");
    revalidatePath("/admin/consolidacao");
    revalidatePath("/admin/demandas");
    for (const dfdId of dfdsRevalidar) {
      revalidatePath(`/dfd/${dfdId}`);
    }
  }

  const sucessos = resultados.filter((r) => r.status === "OK" || r.status === "DRY_RUN").length;
  const falhas = resultados.filter((r) => r.status === "ERRO").length;

  return NextResponse.json({
    dryRun,
    totalOperacoes: operacoes.length,
    sucessos,
    falhas,
    totalDfdsAtualizados,
    resultados,
  });
}
