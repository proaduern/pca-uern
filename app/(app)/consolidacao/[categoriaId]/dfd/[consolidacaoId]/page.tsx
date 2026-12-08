import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { obterSessao } from "@/lib/auth";
import { carregarDfdConsolidadoParaPdf } from "@/lib/pdf/carregar-dfd-consolidado";
import { agruparItensConsolidacao } from "@/lib/agrupar-itens-consolidacao";
import { extrairNotaValorEtpPadronizado } from "@/lib/recategorizacao-admin";
import DfdConsolidadoForm from "./DfdConsolidadoForm";
import EditorItensConsolidacao, {
  type ItemConsolidadoDetalhe,
} from "../../EditorItensConsolidacao";

export default async function EditarDfdConsolidadoPage({
  params,
}: {
  params: Promise<{ categoriaId: string; consolidacaoId: string }>;
}) {
  const { categoriaId, consolidacaoId } = await params;
  const sessao = await obterSessao();
  if (!sessao || (sessao.tipo !== "SETOR_TECNICO" && sessao.tipo !== "ADMIN")) {
    return null;
  }

  const [consolidacao, itensCatalogoRaw, categoriasAtivasRaw] = await Promise.all([
    prisma.consolidacaoTecnica.findUnique({
      where: { id: consolidacaoId },
      include: {
        categoria: true,
        setorTecnico: true,
        estudoTecnicoPreliminar: { select: { status: true } },
        itensDfd: {
          include: {
            dfd: {
              include: {
                unidade: true,
                setorInterno: { select: { nome: true } },
              },
            },
            categoria: true,
            _count: { select: { historicoAjustes: true } },
          },
          orderBy: { createdAt: "asc" },
        },
        itensTecnicos: {
          include: { _count: { select: { historicoAjustes: true } } },
          orderBy: { createdAt: "asc" },
        },
        itensEtp: {
          select: { item: true, valorUnitarioEstimado: true, observacoes: true },
        },
      },
    }),
    prisma.itemCatalogo.findMany({
      where: { ativo: true },
      include: { categoria: { select: { nome: true } } },
      orderBy: [{ item: "asc" }],
    }),
    sessao.tipo === "ADMIN"
      ? prisma.categoria.findMany({
          where: { ativa: true, fluxoContinuo: false, ignoraPCA: false },
          include: { setorTecnico: { select: { nome: true } } },
          orderBy: { nome: "asc" },
        })
      : Promise.resolve([]),
  ]);

  if (
    !consolidacao ||
    consolidacao.categoriaId !== categoriaId ||
    (sessao.tipo === "SETOR_TECNICO" && consolidacao.setorTecnicoId !== sessao.id)
  ) {
    notFound();
  }

  const resultadoPdf = await carregarDfdConsolidadoParaPdf(consolidacaoId);
  if ("erro" in resultadoPdf) notFound();
  const dadosPdf = resultadoPdf.dados;

  const itensDfdAtivos = consolidacao.itensDfd.filter((it) => !it.excluidoTecnicamente);
  const itensTecnicosAtivos = consolidacao.itensTecnicos.filter((it) => !it.excluidoTecnicamente);

  const mapaValorEtpPadronizado = new Map<string, number>();
  for (const ie of consolidacao.itensEtp) {
    if (extrairNotaValorEtpPadronizado(ie.observacoes)) {
      mapaValorEtpPadronizado.set(
        ie.item.trim().toLowerCase().replace(/\s+/g, " "),
        Number(ie.valorUnitarioEstimado),
      );
    }
  }

  const itensAgrupados = agruparItensConsolidacao([
    ...itensDfdAtivos.map((it) => ({
      nome: it.itemCatalogoNome ?? it.itemNomeLivre ?? "(sem nome)",
      quantidade: it.quantidade != null ? Number(it.quantidade) : 1,
      valorUnit: it.valorUnit != null ? Number(it.valorUnit) : null,
      valorTotal: Number(it.valorTotal),
      unidadeNome: it.dfd.unidade.nome,
      enquadramento: it.enquadramento,
      categoriaNome: it.categoria.nome,
      tipoBem: it.tipoBem,
    })),
    ...itensTecnicosAtivos.map((it) => ({
      nome: it.item,
      quantidade: Number(it.quantidade),
      valorUnit: Number(it.valorUnit),
      valorTotal: Number(it.valorTotal),
      unidadeNome: `${consolidacao.setorTecnico.nome} (Inclusão Técnica)`,
      enquadramento: "GERAL",
      categoriaNome: consolidacao.categoria.nome,
      tipoBem: it.tipoBem,
    })),
  ]).map((it) => ({
    ...it,
    valorUnitEtpPadronizado:
      mapaValorEtpPadronizado.get(it.nome.trim().toLowerCase().replace(/\s+/g, " ")) ?? null,
  }));

  const mapearDetalheDfd = (
    it: (typeof consolidacao.itensDfd)[number],
  ): ItemConsolidadoDetalhe => ({
    id: it.id,
    origem: "dfd",
    nome: it.itemCatalogoNome ?? it.itemNomeLivre ?? "(sem nome)",
    unidadeNome: it.dfd.unidade.nome,
    dfdNumero: `${String(it.dfd.numero).padStart(4, "0")}/${it.dfd.ano}`,
    dfdDescricao: it.dfd.descricaoSumaria,
    setorSolicitante: it.setorSolicitanteTexto ?? it.dfd.setorInterno?.nome ?? null,
    enquadramento: it.enquadramento,
    correlacao: it.correlacao,
    categoriaNome: it.categoria.nome,
    quantidade: it.quantidade != null ? Number(it.quantidade) : 1,
    valorUnit: it.valorUnit != null ? Number(it.valorUnit) : null,
    valorTotal: Number(it.valorTotal),
    itemSubstituidoNome: it.itemSubstituidoNome,
    totalAjustesHistorico: it._count.historicoAjustes,
    excluidoTecnicamente: it.excluidoTecnicamente,
    exclusaoJustificativa: it.exclusaoTecnicaJustificativa,
    exclusaoEm: it.exclusaoTecnicaEm?.toISOString() ?? null,
    duplicidadeValidadaEm: it.duplicidadeValidadaEm?.toISOString() ?? null,
  });

  const mapearDetalheTecnico = (
    it: (typeof consolidacao.itensTecnicos)[number],
  ): ItemConsolidadoDetalhe => ({
    id: it.id,
    origem: "tecnico",
    nome: it.item,
    unidadeNome: `${consolidacao.setorTecnico.nome} (Inclusão Técnica)`,
    dfdNumero: null,
    dfdDescricao: null,
    setorSolicitante: consolidacao.setorTecnico.nome,
    enquadramento: "GERAL",
    correlacao: it.correlacao,
    categoriaNome: consolidacao.categoria.nome,
    quantidade: Number(it.quantidade),
    valorUnit: Number(it.valorUnit),
    valorTotal: Number(it.valorTotal),
    itemSubstituidoNome: it.itemSubstituidoNome,
    totalAjustesHistorico: it._count.historicoAjustes,
    excluidoTecnicamente: it.excluidoTecnicamente,
    exclusaoJustificativa: it.exclusaoTecnicaJustificativa,
    exclusaoEm: it.exclusaoTecnicaEm?.toISOString() ?? null,
    duplicidadeValidadaEm: it.duplicidadeValidadaEm?.toISOString() ?? null,
  });

  const todosDetalhes: ItemConsolidadoDetalhe[] = [
    ...consolidacao.itensDfd.map(mapearDetalheDfd),
    ...consolidacao.itensTecnicos.map(mapearDetalheTecnico),
  ];
  const itensAtivosDetalhes = todosDetalhes.filter((i) => !i.excluidoTecnicamente);
  const itensExcluidosDetalhes = todosDetalhes.filter((i) => i.excluidoTecnicamente);

  const etpFinalizado = consolidacao.estudoTecnicoPreliminar?.status === "FINALIZADO";
  const podeEditarItens = sessao.tipo === "ADMIN" || !etpFinalizado;

  const catalogoOpcoes = itensCatalogoRaw.map((c) => ({
    id: c.id,
    item: c.item,
    valor: Number(c.valor),
    tipoBem: c.tipoBem,
    categoriaId: c.categoriaId,
    categoriaNome: c.categoria.nome,
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900">
            Editar DFD Consolidado — {dadosPdf.tituloObjeto || consolidacao.categoria.nome}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Setor Técnico: <strong>{consolidacao.setorTecnico.nome}</strong> • PCA{" "}
            {consolidacao.pcaAno} • Adequações salvas aqui serão aplicadas automaticamente no PDF do
            DFD Consolidado.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={`/consolidacao/${categoriaId}/etp/${consolidacaoId}`}
            className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Ir para ETP
          </Link>
          {consolidacao.dfdEditadoEm ? (
            <a
              href={`/consolidacao/${categoriaId}/dfd/${consolidacaoId}/pdf`}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-xl bg-[#003366] px-3 py-2 text-xs font-semibold text-white hover:bg-[#002244]"
            >
              📄 Gerar / Baixar DFD Consolidado (PDF)
            </a>
          ) : (
            <button
              type="button"
              disabled
              title="Salve e conclua a revisão do DFD abaixo para liberar a geração do PDF."
              className="rounded-xl border border-slate-200 bg-slate-100 px-3 py-2 text-xs font-medium text-slate-400 cursor-not-allowed"
            >
              📄 Gerar DFD em PDF (salve a revisão primeiro)
            </button>
          )}
        </div>
      </div>

      {/* Formulário Editável */}
      <DfdConsolidadoForm
        dados={{
          consolidacaoId,
          categoriaId,
          categoriaNome: consolidacao.categoria.nome,
          tituloObjeto: dadosPdf.tituloObjeto || consolidacao.categoria.nome,
          processoSEI: consolidacao.processoSEI,
          tipoContratacao: consolidacao.tipoContratacao,
          prioridade: consolidacao.prioridade,
          dataETP: consolidacao.dataETP.toISOString().slice(0, 10),
          dataEsperadaConclusao: consolidacao.dataEsperadaConclusao.toISOString().slice(0, 10),
          codigosPncp: dadosPdf.codigosPncp ?? [],
          dfdDescricaoSumaria: dadosPdf.descricaoSumaria,
          dfdTipificacao: dadosPdf.tipificacao,
          dfdJustificativa: dadosPdf.justificativaConsolidacao,
          dfdPrioridadeJustificativa: dadosPdf.prioridadeJustificativa,
          dfdResponsavelNome: dadosPdf.responsavelNome,
          dfdResponsavelMatricula: dadosPdf.responsavelMatricula,
          dfdResponsavelEmail: dadosPdf.responsavelEmail,
          dfdResponsavelTelefone: dadosPdf.responsavelTelefone,
          dfdObservacoes: dadosPdf.observacoesTecnicas ?? "",
          dfdEditadoEm: consolidacao.dfdEditadoEm?.toISOString() ?? null,
        }}
      />

      {/* Gestão e Padronização dos Itens Consolidados (com Catálogo, Edição, Exclusão Justificada e Timeline) */}
      <EditorItensConsolidacao
        consolidacaoId={consolidacaoId}
        categoriaId={categoriaId}
        categoriaNome={consolidacao.categoria.nome}
        podeEditar={podeEditarItens}
        isAdmin={sessao.tipo === "ADMIN"}
        categoriasDisponiveis={categoriasAtivasRaw.map((cat) => ({
          id: cat.id,
          nome: cat.nome,
          setorTecnicoNome: cat.setorTecnico?.nome ?? null,
        }))}
        itensAtivos={itensAtivosDetalhes}
        itensExcluidos={itensExcluidosDetalhes}
        itensAgrupados={itensAgrupados}
        catalogoOpcoes={catalogoOpcoes}
        tituloSecao="Itens Consolidados deste DFD & Padronização Técnica"
      />
    </div>
  );
}
