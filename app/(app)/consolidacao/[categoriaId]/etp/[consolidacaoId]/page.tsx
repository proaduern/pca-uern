import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { obterSessao } from "@/lib/auth";
import { brl } from "@/lib/formato";
import {
  agruparItensConsolidacao,
  extrairCodigosPncpDistintos,
  formatarQuantidade,
  resolverTituloConsolidacao,
} from "@/lib/agrupar-itens-consolidacao";
import EtpForm from "./EtpForm";
import BannerDiligenciaAgente from "./BannerDiligenciaAgente";
import IniciarDocumentoBotao from "../../../../IniciarDocumentoBotao";
import { criarEtpAction } from "@/lib/actions/etp-riscos";

export default async function EtpPage({
  params,
}: {
  params: Promise<{ categoriaId: string; consolidacaoId: string }>;
}) {
  const { categoriaId, consolidacaoId } = await params;
  const sessao = await obterSessao();
  if (!sessao || (sessao.tipo !== "SETOR_TECNICO" && sessao.tipo !== "ADMIN")) return null;

  const consolidacao = await prisma.consolidacaoTecnica.findUnique({
    where: { id: consolidacaoId },
    include: {
      categoria: true,
      setorTecnico: { select: { nome: true } },
      itensDfd: {
        include: {
          categoria: true,
          dfd: { include: { unidade: true } },
        },
        orderBy: { createdAt: "asc" },
      },
      itensTecnicos: { orderBy: { createdAt: "asc" } },
      estudoTecnicoPreliminar: true,
      instrumentoMedicaoResultado: { select: { id: true, status: true } },
    },
  });
  if (
    !consolidacao ||
    consolidacao.categoriaId !== categoriaId ||
    (sessao.tipo === "SETOR_TECNICO" && consolidacao.setorTecnicoId !== sessao.id)
  ) {
    notFound();
  }

  const tituloDemanda = resolverTituloConsolidacao({
    tituloObjeto: consolidacao.tituloObjeto,
    categoriaNome: consolidacao.categoria.nome,
    consolidarPorObjeto: consolidacao.categoria.consolidarPorObjeto,
    itensDfd: consolidacao.itensDfd,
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
    ...consolidacao.itensDfd.map((it) => ({
      nome: it.itemCatalogoNome ?? it.itemNomeLivre ?? "(sem nome)",
      quantidade: it.quantidade != null ? Number(it.quantidade) : 1,
      valorUnit: it.valorUnit != null ? Number(it.valorUnit) : null,
      valorTotal: Number(it.valorTotal),
      unidadeNome: it.dfd.unidade.nome,
      enquadramento: it.enquadramento,
      categoriaNome: it.categoria.nome,
      tipoBem: it.tipoBem,
    })),
    ...consolidacao.itensTecnicos.map((it) => ({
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
  const totalItens = itensAgrupados.reduce((soma, it) => soma + it.valorTotal, 0);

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
            ✏️ Editar DFD Consolidado
          </Link>
          <a
            href={`/consolidacao/${categoriaId}/dfd/${consolidacaoId}/pdf`}
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-xl border border-[#003366] bg-white px-3 py-2 text-xs font-semibold text-[#003366] hover:bg-slate-50"
          >
            📄 Baixar DFD Consolidado (PDF)
          </a>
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

      <div className="rounded-2xl border border-slate-100 bg-white shadow-sm p-4">
        <h2 className="mb-3 text-sm font-semibold text-slate-900">
          Itens consolidados objeto da licitação ({itensAgrupados.length} item(ns) compilado(s)) — anexo automático do ETP / TR
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase text-slate-500 border-b border-slate-100">
              <tr>
                <th className="py-2 pr-2 font-medium">#</th>
                <th className="py-2 pr-2 font-medium">Item Compilado</th>
                <th className="py-2 pr-2 font-medium">Demandantes (Qtd.)</th>
                <th className="py-2 pr-2 font-medium text-right">Qtd. Total</th>
                <th className="py-2 pr-2 font-medium text-right">Valor unitário</th>
                <th className="py-2 font-medium text-right">Valor total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {itensAgrupados.map((it, i) => (
                <tr key={i}>
                  <td className="py-2 pr-2 text-slate-400">{i + 1}</td>
                  <td className="py-2 pr-2 font-medium text-slate-900">{it.nome}</td>
                  <td className="py-2 pr-2 text-slate-600">{it.demandantesTexto}</td>
                  <td className="py-2 pr-2 text-right font-semibold text-slate-800">
                    {formatarQuantidade(it.quantidade)}
                  </td>
                  <td className="py-2 pr-2 text-right text-slate-600">
                    {it.valorUnit != null ? brl(it.valorUnit) : "—"}
                  </td>
                  <td className="py-2 text-right font-semibold text-slate-900">
                    {brl(it.valorTotal)}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-slate-200 font-semibold text-slate-900 text-xs">
                <td className="py-2 pr-2 text-right" colSpan={5}>
                  Total Consolidado
                </td>
                <td className="py-2 text-right">{brl(totalItens)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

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
