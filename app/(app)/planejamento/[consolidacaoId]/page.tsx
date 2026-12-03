import { notFound, redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { obterSessao } from "@/lib/auth";
import { agruparItensConsolidacao } from "@/lib/agrupar-itens-consolidacao";
import IniciarDocumentoBotao from "../../IniciarDocumentoBotao";
import { criarTermoReferenciaAction } from "@/lib/actions/termo-referencia";
import TermoReferenciaForm from "./TermoReferenciaForm";

export default async function PlanejamentoDetalhePage({
  params,
}: {
  params: Promise<{ consolidacaoId: string }>;
}) {
  const { consolidacaoId } = await params;
  const sessao = await obterSessao();
  if (!sessao) redirect("/login");
  if (sessao.tipo !== "PLANEJAMENTO" && sessao.tipo !== "ADMIN" && sessao.tipo !== "LICITACOES") redirect("/");

  const consolidacao = await prisma.consolidacaoTecnica.findUnique({
    where: { id: consolidacaoId },
    include: {
      categoria: true,
      setorTecnico: true,
      planejamentoDesignado: true,
      itensDfd: {
        where: { excluidoTecnicamente: false },
        include: { dfd: { include: { unidade: true } } },
      },
      itensTecnicos: { where: { excluidoTecnicamente: false } },
      estudoTecnicoPreliminar: true,
      pesquisaDePrecos: { include: { itens: { orderBy: { ordem: "asc" } } } },
      termoReferencia: true,
    },
  });
  if (!consolidacao) notFound();

  const itensAgrupados = agruparItensConsolidacao([
    ...consolidacao.itensDfd.map((it) => ({
      nome: it.itemCatalogoNome ?? it.itemNomeLivre ?? "(sem nome)",
      quantidade: it.quantidade != null ? Number(it.quantidade) : null,
      valorUnit: it.valorUnit != null ? Number(it.valorUnit) : null,
      valorTotal: Number(it.valorTotal),
      unidadeNome: it.dfd?.unidade?.nome ?? "Demandante",
    })),
    ...consolidacao.itensTecnicos.map((it) => ({
      nome: it.item,
      quantidade: Number(it.quantidade),
      valorUnit: Number(it.valorUnit),
      valorTotal: Number(it.valorTotal),
      unidadeNome: consolidacao.setorTecnico.nome,
    })),
  ]);
  const demandantesPorNome = new Map(
    itensAgrupados.map((it) => [it.nome.trim().toLowerCase(), it.demandantesTexto]),
  );

  const etp = consolidacao.estudoTecnicoPreliminar;
  const pesquisa = consolidacao.pesquisaDePrecos;
  const etpFinalizado = etp?.status === "FINALIZADO";
  const pesquisaFinalizada = pesquisa?.status === "FINALIZADO";
  const pronta = etpFinalizado && pesquisaFinalizada;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-lg font-semibold text-slate-900">
          Termo de Referência — {consolidacao.categoria.nome}
        </h1>
        <p className="text-sm text-slate-500">
          Processo SEI: {consolidacao.processoSEI} · Setor Técnico: {consolidacao.setorTecnico.nome}
          {consolidacao.planejamentoDesignado
            ? ` · Servidor Designado: ${consolidacao.planejamentoDesignado.nome}`
            : ""}
        </p>
      </div>

      {consolidacao.dotacaoOrcamentariaTexto && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 text-sm text-emerald-950">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold text-emerald-900">
              Dotação Orçamentária Informada pelo Agente de Contratação
            </h2>
            {consolidacao.encaminhadoPlanejamentoEm && (
              <span className="text-xs text-emerald-700">
                Encaminhado em {new Date(consolidacao.encaminhadoPlanejamentoEm).toLocaleString("pt-BR")}
              </span>
            )}
          </div>
          <p className="mt-1 whitespace-pre-wrap text-xs text-emerald-900">
            {consolidacao.dotacaoOrcamentariaTexto}
          </p>
        </div>
      )}

      {!consolidacao.termoReferencia ? (
        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-100 bg-white shadow-sm p-4">
            <h2 className="mb-3 text-sm font-semibold text-slate-900">Pré-requisitos</h2>
            <div className="space-y-2 text-sm">
              <p>
                Estudo Técnico Preliminar:{" "}
                <span className={etpFinalizado ? "text-emerald-700 font-medium" : "text-amber-700"}>
                  {etpFinalizado ? "Finalizado" : etp ? "Em rascunho" : "Não iniciado"}
                </span>
              </p>
              <p>
                Pesquisa de Preços:{" "}
                <span className={pesquisaFinalizada ? "text-emerald-700 font-medium" : "text-amber-700"}>
                  {pesquisaFinalizada ? "Finalizada" : pesquisa ? "Em rascunho" : "Não iniciada"}
                </span>
              </p>
              <p>
                Dotação Orçamentária (Agente → Contabilidade):{" "}
                <span className={consolidacao.dotacaoRecebidaEm ? "text-emerald-700 font-medium" : "text-amber-700"}>
                  {consolidacao.dotacaoRecebidaEm
                    ? "Recebida e encaminhada ao Planejamento"
                    : consolidacao.dotacaoSolicitadaContabilidadeEm
                      ? "Solicitada à Contabilidade (aguardando resposta)"
                      : "Aguardando solicitação pelo Agente de Contratação"}
                </span>
              </p>
            </div>
            {!pronta && (
              <p className="mt-3 rounded-md bg-amber-50 px-4 py-3 text-sm text-amber-800">
                O Termo de Referência só pode ser iniciado depois que o Estudo Técnico Preliminar e
                a Pesquisa de Preços desta consolidação estiverem finalizados.
              </p>
            )}
          </div>

          {pronta && (
            <IniciarDocumentoBotao
              rotulo="Iniciar Termo de Referência"
              acao={criarTermoReferenciaAction}
              consolidacaoTecnicaId={consolidacaoId}
            />
          )}
        </div>
      ) : (
        <TermoReferenciaForm
          pdfHref={`/planejamento/${consolidacaoId}/pdf`}
          docxHref={`/planejamento/${consolidacaoId}/docx`}
          consolidacaoId={consolidacaoId}
          etp={{
            objeto: etp!.objeto,
            necessidadeContratacao: etp!.necessidadeContratacao,
            referenciaPca: etp!.referenciaPca,
            descricaoSolucaoCompleta: etp!.descricaoSolucaoCompleta,
          }}
          pesquisa={{
            metodologia: pesquisa!.metodologia,
            itens: pesquisa!.itens.map((it) => ({
              item: it.item,
              quantidade: Number(it.quantidade),
              valorUnitarioPesquisado: Number(it.valorUnitarioPesquisado),
              demandantesTexto: demandantesPorNome.get(it.item.trim().toLowerCase()) ?? undefined,
            })),
          }}
          itensConsolidados={itensAgrupados.map((it) => ({
            nome: it.nome,
            quantidade: it.quantidade,
            valorUnitario: it.valorUnit,
            valorTotal: it.valorTotal,
            demandantesTexto: it.demandantesTexto,
          }))}
          tr={{
            id: consolidacao.termoReferencia.id,
            requisitosContratacao: consolidacao.termoReferencia.requisitosContratacao,
            modeloExecucaoObjeto: consolidacao.termoReferencia.modeloExecucaoObjeto,
            modeloGestaoContrato: consolidacao.termoReferencia.modeloGestaoContrato,
            criteriosMedicaoPagamento: consolidacao.termoReferencia.criteriosMedicaoPagamento,
            formaSelecaoFornecedor: consolidacao.termoReferencia.formaSelecaoFornecedor,
            exigenciasHabilitacao: consolidacao.termoReferencia.exigenciasHabilitacao,
            adequacaoOrcamentaria:
              consolidacao.termoReferencia.adequacaoOrcamentaria ||
              consolidacao.dotacaoOrcamentariaTexto ||
              "",
            garantiaExecucao: consolidacao.termoReferencia.garantiaExecucao,
            status: consolidacao.termoReferencia.status,
            responsavelNome: consolidacao.termoReferencia.responsavelNome,
            responsavelMatricula: consolidacao.termoReferencia.responsavelMatricula,
          }}
        />
      )}
    </div>
  );
}
