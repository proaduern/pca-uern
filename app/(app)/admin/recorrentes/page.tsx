import { prisma } from "@/lib/prisma";
import { exigirAdminNaPagina } from "@/lib/auth";
import { ANO_MINIMO_GERACAO_RECORRENTES } from "@/lib/demandas-recorrentes";
import DemandasRecorrentesClient, {
  type OpcaoSgcRecorrenteDTO,
} from "./DemandasRecorrentesClient";

async function carregarOpcoesSgc(): Promise<{
  sgcConectado: boolean;
  opcoes: OpcaoSgcRecorrenteDTO[];
}> {
  const sgcBaseUrl = (
    process.env.SGC_API_URL || "https://sgc-uern.vercel.app"
  ).replace(/\/$/, "");
  const serviceKey =
    process.env.PROAD_SERVICE_KEY ||
    "proad_interop_internal_service_key_2026_uern";

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    const res = await fetch(
      `${sgcBaseUrl}/api/integracao/contratos-continuos?incluirTodosAtivos=1&incluirRascunhos=1`,
      {
        headers: { Authorization: `Bearer ${serviceKey}` },
        cache: "no-store",
        signal: controller.signal,
      },
    );
    clearTimeout(timer);
    if (!res.ok) return { sgcConectado: false, opcoes: [] };

    const data = await res.json();
    const ativos: OpcaoSgcRecorrenteDTO[] = (
      data.todosContratosContinuados ||
      data.contratos ||
      []
    ).map((c: any) => ({
      id: String(c.id),
      origem: "CONTRATO" as const,
      numeroContrato: String(c.numeroContrato || "S/N"),
      processoSeiMae: String(c.processoSeiMae || ""),
      objeto: String(c.objeto || ""),
      fornecedorNome: String(c.fornecedor?.razaoSocial || "Fornecedor SGC"),
      fornecedorCnpj: String(c.fornecedor?.cnpj || ""),
      status: String(c.status || "ATIVO"),
      vigenciaInicio: c.vigenciaInicio ? String(c.vigenciaInicio) : null,
      vigenciaFim: c.vigenciaFim ? String(c.vigenciaFim) : null,
      valorGlobal: Number(c.valorAtualizado ?? c.valorGlobal ?? 0),
      valorAnualizado: Number(c.valorAnualizadoEstimado ?? 0),
      anosVigencia: Number(c.anosVigenciaAcumulados ?? 1),
      pcaRecorrenteId: c.pcaRecorrenteId ? String(c.pcaRecorrenteId) : null,
      pcaRecorrenteTitulo: c.pcaRecorrenteTitulo ? String(c.pcaRecorrenteTitulo) : null,
    }));

    const rascunhos: OpcaoSgcRecorrenteDTO[] = (
      data.rascunhosDisponiveis || []
    ).map((r: any) => ({
      id: String(r.id),
      origem: "RASCUNHO" as const,
      numeroContrato: String(r.numeroContrato || "S/N (Rascunho)"),
      processoSeiMae: String(r.processoSeiMae || ""),
      objeto: String(r.objeto || ""),
      fornecedorNome: String(r.fornecedorNome || "Fornecedor em rascunho"),
      fornecedorCnpj: String(r.fornecedorCnpj || ""),
      status: "RASCUNHO",
      vigenciaInicio: r.vigenciaInicio ? String(r.vigenciaInicio) : null,
      vigenciaFim: r.vigenciaFim ? String(r.vigenciaFim) : null,
      valorGlobal: Number(r.valorGlobal ?? 0),
      valorAnualizado: Number(r.valorAnualizadoEstimado ?? 0),
      anosVigencia: Number(r.anosVigencia ?? 1),
      pcaRecorrenteId: r.pcaRecorrenteId ? String(r.pcaRecorrenteId) : null,
      pcaRecorrenteTitulo: r.pcaRecorrenteTitulo ? String(r.pcaRecorrenteTitulo) : null,
    }));

    return { sgcConectado: true, opcoes: [...ativos, ...rascunhos] };
  } catch {
    return { sgcConectado: false, opcoes: [] };
  }
}

export default async function DemandasRecorrentesPage() {
  await exigirAdminNaPagina();

  const [categorias, unidades, setoresTecnicos, recorrentes, dfdsReferencia, sgcInfo] =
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
      carregarOpcoesSgc(),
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
        sgcContratoId: r.sgcContratoId,
        sgcRascunhoId: r.sgcRascunhoId,
        sgcOrigemVinculo: r.sgcOrigemVinculo,
        sgcNumeroContrato: r.sgcNumeroContrato,
        sgcProcessoSei: r.sgcProcessoSei,
        sgcFornecedorNome: r.sgcFornecedorNome,
        sgcFornecedorCnpj: r.sgcFornecedorCnpj,
        sgcStatusContrato: r.sgcStatusContrato,
        sgcVigenciaInicio: r.sgcVigenciaInicio ? r.sgcVigenciaInicio.toISOString() : null,
        sgcVigenciaFim: r.sgcVigenciaFim ? r.sgcVigenciaFim.toISOString() : null,
        sgcValorAnualizado: r.sgcValorAnualizado != null ? Number(r.sgcValorAnualizado) : null,
        sgcAnosVigencia: r.sgcAnosVigencia,
        sgcSincronizadoEm: r.sgcSincronizadoEm ? r.sgcSincronizadoEm.toISOString() : null,
      }))}
      dfdsReferencia={dfdsRefSerializados}
      sgcConectado={sgcInfo.sgcConectado}
      sgcOpcoes={sgcInfo.opcoes}
    />
  );
}
