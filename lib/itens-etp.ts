"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { obterSessao } from "@/lib/auth";
import { agruparItensConsolidacao } from "@/lib/agrupar-itens-consolidacao";
import type { ResultadoAcao } from "@/lib/actions/tipos";

export interface ItemEtpDto {
  id: string;
  ordem: number;
  item: string;
  especificacaoCompleta: string | null;
  quantidade: number;
  unidadeMedida: string;
  valorUnitarioEstimado: number;
  valorTotalEstimado: number;
  divisivel: boolean;
  tipoBem: "CONSUMO" | "PERMANENTE" | null;
  unidadesDemandantes: string | null;
  catmatOuCatser: string | null;
  observacoes: string | null;
}

/**
 * Obtém os itens consolidados do ETP ou os inicializa a partir dos
 * DFDs Consolidados e Itens Técnicos caso ainda não tenham sido gerados.
 */
export async function obterOuInicializarItensEtp(
  consolidacaoId: string,
): Promise<ItemEtpDto[]> {
  const existentes = await prisma.itemEtp.findMany({
    where: { consolidacaoTecnicaId: consolidacaoId },
    orderBy: { ordem: "asc" },
  });

  if (existentes.length > 0) {
    return existentes.map((it) => ({
      id: it.id,
      ordem: it.ordem,
      item: it.item,
      especificacaoCompleta: it.especificacaoCompleta,
      quantidade: Number(it.quantidade),
      unidadeMedida: it.unidadeMedida,
      valorUnitarioEstimado: Number(it.valorUnitarioEstimado),
      valorTotalEstimado: Number(it.valorTotalEstimado),
      divisivel: it.divisivel,
      tipoBem: it.tipoBem,
      unidadesDemandantes: it.unidadesDemandantes,
      catmatOuCatser: it.catmatOuCatser,
      observacoes: it.observacoes,
    }));
  }

  // Inicializa a partir de itensDfd + itensTecnicos
  const consolidacao = await prisma.consolidacaoTecnica.findUnique({
    where: { id: consolidacaoId },
    include: {
      categoria: true,
      itensDfd: {
        where: { excluidoTecnicamente: false },
        include: {
          dfd: { include: { unidade: true } },
          categoria: true,
        },
      },
      itensTecnicos: { where: { excluidoTecnicamente: false } },
    },
  });

  if (!consolidacao) return [];

  // Agrupa itens idênticos somando quantidades e formatando demandantes como "Unidade (qtd)"
  const agrupados = agruparItensConsolidacao([
    ...consolidacao.itensDfd.map((it) => ({
      nome: (it.itemCatalogoNome ?? it.itemNomeLivre ?? it.categoria.nome).trim(),
      quantidade: it.quantidade != null ? Number(it.quantidade) : 1,
      valorUnit: it.valorUnit != null ? Number(it.valorUnit) : null,
      valorTotal: Number(it.valorTotal),
      unidadeNome: it.dfd?.unidade?.nome ?? "Demandante",
      categoriaNome: it.categoria.nome,
      tipoBem: it.tipoBem ?? null,
    })),
    ...consolidacao.itensTecnicos.map((it) => ({
      nome: it.item.trim(),
      quantidade: Number(it.quantidade),
      valorUnit: Number(it.valorUnit),
      valorTotal: Number(it.valorTotal),
      unidadeNome: "Setor Técnico",
      categoriaNome: consolidacao.categoria.nome,
      tipoBem: it.tipoBem,
    })),
  ]);

  // Busca especificações técnicas já cadastradas no Catálogo para pré-preencher automaticamente
  const itensCatalogoComDesc = await prisma.itemCatalogo.findMany({
    where: { ativo: true, descricaoTecnica: { not: null } },
    select: { categoriaId: true, item: true, descricaoTecnica: true },
  });
  const mapaDescCatalogo = new Map<string, string>();
  for (const ic of itensCatalogoComDesc) {
    if (!ic.descricaoTecnica?.trim()) continue;
    const norm = ic.item.trim().toLowerCase();
    mapaDescCatalogo.set(`${ic.categoriaId}::${norm}`, ic.descricaoTecnica.trim());
    if (!mapaDescCatalogo.has(norm)) {
      mapaDescCatalogo.set(norm, ic.descricaoTecnica.trim());
    }
  }

  const criados: ItemEtpDto[] = [];
  let ordem = 0;

  for (const val of agrupados) {
    const norm = val.nome.trim().toLowerCase();
    const specCatalogo =
      mapaDescCatalogo.get(`${consolidacao.categoriaId}::${norm}`) ??
      mapaDescCatalogo.get(norm) ??
      null;

    const registro = await prisma.itemEtp.create({
      data: {
        consolidacaoTecnicaId: consolidacaoId,
        ordem: ordem++,
        item: val.nome,
        especificacaoCompleta: specCatalogo,
        quantidade: val.quantidade,
        unidadeMedida: "UN",
        valorUnitarioEstimado: val.valorUnit ?? 0,
        valorTotalEstimado: val.valorTotal,
        divisivel: consolidacao.categoria.tipo === "MATERIAL",
        tipoBem: val.tipoBem,
        unidadesDemandantes: val.demandantesTexto,
      },
    });

    criados.push({
      id: registro.id,
      ordem: registro.ordem,
      item: registro.item,
      especificacaoCompleta: registro.especificacaoCompleta,
      quantidade: Number(registro.quantidade),
      unidadeMedida: registro.unidadeMedida,
      valorUnitarioEstimado: Number(registro.valorUnitarioEstimado),
      valorTotalEstimado: Number(registro.valorTotalEstimado),
      divisivel: registro.divisivel,
      tipoBem: registro.tipoBem,
      unidadesDemandantes: registro.unidadesDemandantes,
      catmatOuCatser: registro.catmatOuCatser,
      observacoes: registro.observacoes,
    });
  }

  return criados;
}

/**
 * Salva a lista de itens do ETP após edições pelo Setor Técnico
 */
export async function salvarItensEtpAction(
  consolidacaoId: string,
  itens: Array<{
    id?: string;
    item: string;
    especificacaoCompleta?: string;
    quantidade: number;
    unidadeMedida: string;
    valorUnitarioEstimado: number;
    divisivel: boolean;
    unidadesDemandantes?: string;
    catmatOuCatser?: string;
  }>,
): Promise<ResultadoAcao> {
  const sessao = await obterSessao();
  if (!sessao || !["ADMIN", "SETOR_TECNICO", "LICITACOES"].includes(sessao.tipo)) {
    return { erro: "Não autorizado." };
  }

  try {
    await prisma.$transaction(async (tx) => {
      // Deleta itens existentes para recriar ordenadamente
      await tx.itemEtp.deleteMany({
        where: { consolidacaoTecnicaId: consolidacaoId },
      });

      let ordem = 0;
      for (const it of itens) {
        const qtd = Number(it.quantidade) || 1;
        const vUnit = Number(it.valorUnitarioEstimado) || 0;
        const vTotal = Number((qtd * vUnit).toFixed(2));

        await tx.itemEtp.create({
          data: {
            consolidacaoTecnicaId: consolidacaoId,
            ordem: ordem++,
            item: it.item.trim(),
            especificacaoCompleta: it.especificacaoCompleta?.trim() || it.item.trim(),
            quantidade: qtd,
            unidadeMedida: (it.unidadeMedida || "UN").trim().toUpperCase(),
            valorUnitarioEstimado: vUnit,
            valorTotalEstimado: vTotal,
            divisivel: it.divisivel !== false,
            unidadesDemandantes: it.unidadesDemandantes?.trim() || null,
            catmatOuCatser: it.catmatOuCatser?.trim() || null,
          },
        });
      }
    });

    revalidatePath(`/consolidacao/[categoriaId]/etp/${consolidacaoId}`);
    revalidatePath(`/agente-contratacao/${consolidacaoId}`);
    revalidatePath(`/planejamento/${consolidacaoId}`);
    revalidatePath(`/licitacoes/${consolidacaoId}`);
    return {};
  } catch (e) {
    return { erro: e instanceof Error ? e.message : "Erro ao salvar itens do ETP." };
  }
}
