import { prisma } from "@/lib/prisma";
import { exigirAdminNaPagina } from "@/lib/auth";
import { ANO_MINIMO_GERACAO_RECORRENTES } from "@/lib/demandas-recorrentes";
import DemandasRecorrentesClient from "./DemandasRecorrentesClient";

export default async function DemandasRecorrentesPage() {
  await exigirAdminNaPagina();

  const [categorias, unidades, setoresTecnicos, recorrentes, dfdsReferencia] =
    await Promise.all([
      prisma.categoria.findMany({
        where: { ativa: true },
        include: {
          setorTecnico: { select: { id: true, nome: true } },
          unidadesRestritas: { select: { id: true, nome: true } },
        },
        orderBy: { nome: "asc" },
      }),
      prisma.unidade.findMany({
        where: { ativa: true },
        select: { id: true, nome: true },
        orderBy: { nome: "asc" },
      }),
      prisma.setorTecnico.findMany({
        where: { ativo: true },
        select: { id: true, nome: true },
        orderBy: { nome: "asc" },
      }),
      prisma.demandaRecorrente.findMany({
        include: {
          categoria: { select: { id: true, nome: true } },
          unidade: { select: { id: true, nome: true } },
        },
        orderBy: [{ ordem: "asc" }, { titulo: "asc" }],
      }),
      prisma.dfd.findMany({
        where: { status: "APROVADO" },
        select: {
          id: true,
          ano: true,
          numero: true,
          descricaoSumaria: true,
          justificativa: true,
          tipoDemanda: true,
          unidadeId: true,
          unidade: { select: { nome: true } },
          itens: {
            select: {
              categoriaId: true,
              valorTotal: true,
              excluidoTecnicamente: true,
            },
          },
        },
        orderBy: [{ ano: "desc" }, { unidade: { nome: "asc" } }, { numero: "asc" }],
      }),
    ]);

  const dfdsRefSerializados = dfdsReferencia.map((d) => {
    const itensAtivos = d.itens.filter((it) => !it.excluidoTecnicamente);
    const categoriasIds = Array.from(new Set(itensAtivos.map((it) => it.categoriaId)));
    const valorPorCategoria: Record<string, number> = {};
    const qtdPorCategoria: Record<string, number> = {};
    for (const it of itensAtivos) {
      valorPorCategoria[it.categoriaId] =
        (valorPorCategoria[it.categoriaId] ?? 0) + Number(it.valorTotal);
      qtdPorCategoria[it.categoriaId] = (qtdPorCategoria[it.categoriaId] ?? 0) + 1;
    }
    const valorTotal = itensAtivos.reduce((s, it) => s + Number(it.valorTotal), 0);
    return {
      id: d.id,
      ano: d.ano,
      numero: d.numero,
      descricaoSumaria: d.descricaoSumaria,
      justificativa: d.justificativa,
      tipoDemanda: d.tipoDemanda,
      unidadeId: d.unidadeId,
      unidadeNome: d.unidade.nome,
      categoriasIds,
      valorTotal,
      qtdItens: itensAtivos.length,
      valorPorCategoria,
      qtdPorCategoria,
    };
  });

  return (
    <DemandasRecorrentesClient
      anoMinimoGeracao={ANO_MINIMO_GERACAO_RECORRENTES}
      categorias={categorias.map((c) => ({
        id: c.id,
        nome: c.nome,
        tipo: c.tipo,
        modoServico: c.modoServico,
        semItem: c.semItem,
        setorTecnicoId: c.setorTecnicoId,
        setorTecnicoNome: c.setorTecnico?.nome ?? null,
        restricaoModo: c.restricaoModo,
        unidadesRestritasIds: c.unidadesRestritas.map((u) => u.id),
        unidadesRestritasNomes: c.unidadesRestritas.map((u) => u.nome),
      }))}
      unidades={unidades}
      setoresTecnicos={setoresTecnicos}
      recorrentes={recorrentes.map((r) => ({
        id: r.id,
        ativo: r.ativo,
        categoriaId: r.categoriaId,
        categoriaNome: r.categoria.nome,
        unidadeId: r.unidadeId,
        unidadeNome: r.unidade.nome,
        titulo: r.titulo,
        justificativaBase: r.justificativaBase,
        tipoDemanda: r.tipoDemanda,
        enquadramentoPadrao: r.enquadramentoPadrao,
        modoReplicacao: r.modoReplicacao,
        valorReferencia: r.valorReferencia != null ? Number(r.valorReferencia) : null,
        origemDfdId: r.origemDfdId,
        ordem: r.ordem,
        observacoes: r.observacoes,
      }))}
      dfdsReferencia={dfdsRefSerializados}
    />
  );
}
