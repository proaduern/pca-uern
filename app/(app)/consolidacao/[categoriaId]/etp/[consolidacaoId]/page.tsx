import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { obterSessao } from "@/lib/auth";
import {
  agruparItensConsolidacao,
  extrairCodigosPncpDistintos,
  resolverTituloConsolidacao,
} from "@/lib/agrupar-itens-consolidacao";
import EtpForm from "./EtpForm";
import BannerDiligenciaAgente from "./BannerDiligenciaAgente";
import IniciarDocumentoBotao from "../../../../IniciarDocumentoBotao";
import { criarEtpAction } from "@/lib/actions/etp-riscos";
import { obterOuInicializarItensEtp } from "@/lib/itens-etp";
import { extrairNotaValorEtpPadronizado } from "@/lib/recategorizacao-admin";
import EditorItensConsolidacao, {
  type ItemConsolidadoDetalhe,
} from "../../EditorItensConsolidacao";
import EspecificacoesItensEtpClient from "./EspecificacoesItensEtpClient";

export default async function EtpPage({
  params,
}: {
  params: Promise<{ categoriaId: string; consolidacaoId: string }>;
}) {
  const { categoriaId, consolidacaoId } = await params;
  const sessao = await obterSessao();
  if (!sessao || (sessao.tipo !== "SETOR_TECNICO" && sessao.tipo !== "ADMIN")) return null;

  const [consolidacao, itensCatalogoRaw, categoriasAtivasRaw] = await Promise.all([
    prisma.consolidacaoTecnica.findUnique({
      where: { id: consolidacaoId },
      include: {
        categoria: true,
        setorTecnico: { select: { nome: true } },
        itensDfd: {
          include: {
            categoria: true,
            dfd: {
              include: {
                unidade: true,
                setorInterno: { select: { nome: true } },
              },
            },
            _count: { select: { historicoAjustes: true } },
          },
          orderBy: { createdAt: "asc" },
        },
        itensTecnicos: {
          include: { _count: { select: { historicoAjustes: true } } },
          orderBy: { createdAt: "asc" },
        },
        estudoTecnicoPreliminar: true,
        instrumentoMedicaoResultado: { select: { id: true, status: true } },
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

  const itensDfdAtivos = consolidacao.itensDfd.filter((it) => !it.excluidoTecnicamente);
  const itensTecnicosAtivos = consolidacao.itensTecnicos.filter((it) => !it.excluidoTecnicamente);

  const tituloDemanda = resolverTituloConsolidacao({
    tituloObjeto: consolidacao.tituloObjeto,
    categoriaNome: consolidacao.categoria.nome,
    consolidarPorObjeto: consolidacao.categoria.consolidarPorObjeto,
    itensDfd: itensDfdAtivos.length > 0 ? itensDfdAtivos : consolidacao.itensDfd,
  });

  const codigosPncp = extrairCodigosPncpDistintos({
    codigosPncp: consolidacao.codigosPncp,
    codigoPca: consolidacao.codigoPca,
    itensCodigos: consolidacao.itensDfd.map((i) => i.codigoPncpReferencia),
    fallbackCategoria: consolidacao.categoria.consolidarPorObjeto
      ? null
      : consolidacao.categoria.codigoPcaPadrao,
  });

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
  ]);

  const todosDetalhes: ItemConsolidadoDetalhe[] = [
    ...consolidacao.itensDfd.map((it) => ({
      id: it.id,
      origem: "dfd" as const,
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
    })),
    ...consolidacao.itensTecnicos.map((it) => ({
      id: it.id,
      origem: "tecnico" as const,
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
    })),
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

  const itensEtp = await obterOuInicializarItensEtp(consolidacaoId);
  const mapaValorEtpPadronizado = new Map<string, number>();
  for (const ie of itensEtp) {
    if (extrairNotaValorEtpPadronizado(ie.observacoes)) {
      mapaValorEtpPadronizado.set(
        ie.item.trim().toLowerCase().replace(/\s+/g, " "),
        ie.valorUnitarioEstimado,
      );
    }
  }
  const itensAgrupadosComEtp = itensAgrupados.map((it) => ({
    ...it,
    valorUnitEtpPadronizado:
      mapaValorEtpPadronizado.get(it.nome.trim().toLowerCase().replace(/\s+/g, " ")) ?? null,
  }));
  const mapaCatalogoPorChave = new Map<
    string,
    { id: string; descricaoTecnica: string | null }
  >();
  for (const c of itensCatalogoRaw) {
    const norm = c.item.trim().toLowerCase();
    mapaCatalogoPorChave.set(`${c.categoriaId}::${norm}`, {
      id: c.id,
      descricaoTecnica: c.descricaoTecnica ?? null,
    });
    if (!mapaCatalogoPorChave.has(norm)) {
      mapaCatalogoPorChave.set(norm, {
        id: c.id,
        descricaoTecnica: c.descricaoTecnica ?? null,
      });
    }
  }

  const itensEtpParaCards = itensEtp.map((it) => {
    const norm = it.item.trim().toLowerCase();
    const matchCat =
      mapaCatalogoPorChave.get(`${categoriaId}::${norm}`) ??
      mapaCatalogoPorChave.get(norm) ??
      null;
    return {
      id: it.id,
      ordem: it.ordem,
      item: it.item,
      especificacaoCompleta: it.especificacaoCompleta,
      descricaoCatalogoAtual: matchCat?.descricaoTecnica ?? null,
      existeNoCatalogo: Boolean(matchCat),
      quantidade: it.quantidade,
      unidadesDemandantes: it.unidadesDemandantes,
    };
  });

  const exibirImr =
    consolidacao.categoria.tipo === "SERVICO" ||
    consolidacao.instrumentoMedicaoResultado !== null ||
    consolidacao.imrHabilitadoManualmente;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-900">
            Estudo Técnico Preliminar — {tituloDemanda}
          </h1>
          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span>Processo SEI: {consolidacao.processoSEI}</span>
            {codigosPncp.length > 0 && (
              <>
                <span>•</span>
                <span>ID(s) PNCP:</span>
                {codigosPncp.map((cod) => (
                  <span
                    key={cod}
                    className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-emerald-800"
                  >
                    {cod}
                  </span>
                ))}
              </>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={`/consolidacao/${categoriaId}/dfd/${consolidacaoId}`}
            className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            {consolidacao.dfdEditadoEm ? "✏️ Editar DFD Consolidado ✓" : "✏️ Editar / Conferir DFD"}
          </Link>
          {consolidacao.dfdEditadoEm ? (
            <a
              href={`/consolidacao/${categoriaId}/dfd/${consolidacaoId}/pdf`}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-xl border border-[#003366] bg-white px-3 py-2 text-xs font-semibold text-[#003366] hover:bg-slate-50"
            >
              📄 Baixar DFD Consolidado (PDF)
            </a>
          ) : (
            <button
              type="button"
              disabled
              title="Conclua primeiro a edição/conferência em 'Editar / Conferir DFD' para liberar o PDF."
              className="rounded-xl border border-slate-200 bg-slate-100 px-3 py-2 text-xs font-medium text-slate-400 cursor-not-allowed"
            >
              📄 DFD Consolidado (PDF) — conclua a edição
            </button>
          )}
        </div>
      </div>

      <BannerDiligenciaAgente
        consolidacaoId={consolidacaoId}
        etapaFluxoPosEtp={consolidacao.etapaFluxoPosEtp}
        diligenciaAgenteAlvo={consolidacao.diligenciaAgenteAlvo}
        diligenciaAgenteMotivo={consolidacao.diligenciaAgenteMotivo}
        diligenciaAgenteEm={consolidacao.diligenciaAgenteEm?.toISOString() ?? null}
        diligenciaAgenteAtendidaEm={consolidacao.diligenciaAgenteAtendidaEm?.toISOString() ?? null}
        etpFinalizado={consolidacao.estudoTecnicoPreliminar?.status === "FINALIZADO"}
      />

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
        itensAgrupados={itensAgrupadosComEtp}
        catalogoOpcoes={catalogoOpcoes}
        tituloSecao="Itens Consolidados objeto da licitação — anexo automático do ETP / TR"
      />

      <EspecificacoesItensEtpClient
        consolidacaoId={consolidacaoId}
        itens={itensEtpParaCards}
        podeEditar={podeEditarItens}
      />

      {!consolidacao.estudoTecnicoPreliminar ? (
        <IniciarDocumentoBotao
          rotulo="Iniciar Estudo Técnico Preliminar"
          acao={criarEtpAction}
          consolidacaoTecnicaId={consolidacaoId}
        />
      ) : (
        <EtpForm
          consolidacaoId={consolidacaoId}
          pdfHref={`/consolidacao/${categoriaId}/etp/${consolidacaoId}/pdf`}
          docxHref={`/consolidacao/${categoriaId}/etp/${consolidacaoId}/docx`}
          imrHref={exibirImr ? `/consolidacao/${categoriaId}/imr/${consolidacaoId}` : undefined}
          mostrarBotaoImrOpcional={!exibirImr}
          etp={{
            id: consolidacao.estudoTecnicoPreliminar.id,
            objeto: consolidacao.estudoTecnicoPreliminar.objeto,
            localEntregaPrestacao: consolidacao.estudoTecnicoPreliminar.localEntregaPrestacao,
            necessidadeContratacao: consolidacao.estudoTecnicoPreliminar.necessidadeContratacao,
            referenciaPca: consolidacao.estudoTecnicoPreliminar.referenciaPca,
            requisitosContratacao: consolidacao.estudoTecnicoPreliminar.requisitosContratacao,
            estimativaQuantidadesMemoria: consolidacao.estudoTecnicoPreliminar.estimativaQuantidadesMemoria,
            levantamentoMercadoJustificativa: consolidacao.estudoTecnicoPreliminar.levantamentoMercadoJustificativa,
            estimativaPreliminarPrecos: consolidacao.estudoTecnicoPreliminar.estimativaPreliminarPrecos,
            descricaoSolucaoCompleta: consolidacao.estudoTecnicoPreliminar.descricaoSolucaoCompleta,
            justificativaParcelamento: consolidacao.estudoTecnicoPreliminar.justificativaParcelamento,
            resultadosEsperados: consolidacao.estudoTecnicoPreliminar.resultadosEsperados,
            providenciasAdministracao: consolidacao.estudoTecnicoPreliminar.providenciasAdministracao,
            contratacoesCorrelatas: consolidacao.estudoTecnicoPreliminar.contratacoesCorrelatas,
            impactosAmbientais: consolidacao.estudoTecnicoPreliminar.impactosAmbientais,
            declaracaoViabilidade: consolidacao.estudoTecnicoPreliminar.declaracaoViabilidade,
            status: consolidacao.estudoTecnicoPreliminar.status,
            responsavelNome: consolidacao.estudoTecnicoPreliminar.responsavelNome,
            responsavelMatricula: consolidacao.estudoTecnicoPreliminar.responsavelMatricula,
          }}
        />
      )}
    </div>
  );
}
