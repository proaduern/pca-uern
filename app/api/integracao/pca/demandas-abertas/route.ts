import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import {
  extrairCodigosPncpDistintos,
  resolverTituloConsolidacao,
} from "@/lib/agrupar-itens-consolidacao";
import { resolverModalidadeConsolidacao } from "@/lib/renovacao-contratual";

export const dynamic = "force-dynamic";

/**
 * Endpoint consumido pelo SGC (Trava T6) para listar as demandas compiladas do PCA
 * de um exercício, permitindo ao gestor no SGC vincular um contrato/aditivo à linha
 * exata do PCA sem digitação manual e sem desintegração.
 */
export async function GET(request: NextRequest) {
  try {
    const authHeader = request.headers.get("authorization");
    const serviceKey =
      process.env.PROAD_SERVICE_KEY || "proad_interop_internal_service_key_2026_uern";

    if (authHeader !== `Bearer ${serviceKey}`) {
      return NextResponse.json(
        { error: "Chave de integração PROAD inválida." },
        { status: 401 },
      );
    }

    const { searchParams } = new URL(request.url);
    const anoParam = searchParams.get("ano");
    const pcaAtivo = !anoParam
      ? await prisma.pca.findFirst({ where: { ativo: true }, orderBy: { ano: "desc" } })
      : null;
    const ano = anoParam ? parseInt(anoParam, 10) : pcaAtivo?.ano ?? new Date().getFullYear();

    const consolidacoes = await prisma.consolidacaoTecnica.findMany({
      where: { pcaAno: ano },
      include: {
        categoria: { select: { nome: true, tipo: true, consolidarPorObjeto: true, codigoPcaPadrao: true } },
        setorTecnico: { select: { nome: true } },
        itensDfd: {
          where: { excluidoTecnicamente: false },
          include: {
            dfd: {
              select: {
                descricaoSumaria: true,
                tipoDemanda: true,
                unidade: { select: { nome: true } },
              },
            },
          },
        },
        itensTecnicos: {
          where: { excluidoTecnicamente: false },
          select: { valorTotal: true },
        },
      },
      orderBy: [{ categoria: { nome: "asc" } }, { createdAt: "asc" }],
    });

    const demandas = consolidacoes.map((c) => {
      const titulo = resolverTituloConsolidacao({
        tituloObjeto: c.tituloObjeto,
        categoriaNome: c.categoria.nome,
        consolidarPorObjeto: c.categoria.consolidarPorObjeto,
        itensDfd: c.itensDfd,
      });
      const codigosPncp = extrairCodigosPncpDistintos({
        codigosPncp: c.codigosPncp,
        codigoPca: c.codigoPca,
        itensCodigos: c.itensDfd.map((i) => i.codigoPncpReferencia),
        fallbackCategoria: c.categoria.consolidarPorObjeto ? null : c.categoria.codigoPcaPadrao,
      });
      const valorPlanejado =
        c.itensDfd.reduce((s, i) => s + Number(i.valorTotal || 0), 0) +
        c.itensTecnicos.reduce((s, i) => s + Number(i.valorTotal || 0), 0);
      const modalidade = resolverModalidadeConsolidacao(c.itensDfd.map((i) => i.dfd.tipoDemanda));

      return {
        consolidacaoId: c.id,
        pcaAno: c.pcaAno,
        categoriaNome: c.categoria.nome,
        categoriaTipo: c.categoria.tipo,
        setorTecnicoNome: c.setorTecnico.nome,
        tituloObjeto: titulo,
        codigoPncp: codigosPncp[0] ?? null,
        codigosPncp,
        modalidade,
        valorPlanejado: Math.round(valorPlanejado * 100) / 100,
        sgcContratoId: c.sgcContratoId,
        sgcNumeroContrato: c.sgcNumeroContrato,
        renovacaoStatus: c.renovacaoStatus,
      };
    });

    return NextResponse.json({ ok: true, ano, total: demandas.length, demandas });
  } catch (error: any) {
    console.error("Erro ao listar demandas do PCA para SGC:", error);
    return NextResponse.json(
      { error: error?.message || "Erro ao consultar demandas do PCA." },
      { status: 500 },
    );
  }
}
