import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { obterSessao } from "@/lib/auth";
import { brl } from "@/lib/formato";
import { carregarDfdConsolidadoParaPdf } from "@/lib/pdf/carregar-dfd-consolidado";
import {
  agruparItensConsolidacao,
  formatarQuantidade,
} from "@/lib/agrupar-itens-consolidacao";
import DfdConsolidadoForm from "./DfdConsolidadoForm";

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

  const consolidacao = await prisma.consolidacaoTecnica.findUnique({
    where: { id: consolidacaoId },
    include: {
      categoria: true,
      setorTecnico: true,
      itensDfd: {
        include: { dfd: { include: { unidade: true } }, categoria: true },
        orderBy: { createdAt: "asc" },
      },
      itensTecnicos: { orderBy: { createdAt: "asc" } },
    },
  });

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
  const totalGeral = itensAgrupados.reduce((s, it) => s + it.valorTotal, 0);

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
          <a
            href={`/consolidacao/${categoriaId}/dfd/${consolidacaoId}/pdf`}
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-xl bg-[#003366] px-3 py-2 text-xs font-semibold text-white hover:bg-[#002244]"
          >
            📄 Baixar DFD Consolidado (PDF)
          </a>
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

      {/* Tabela de Itens Consolidados (Agrupados com Demandantes) */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <h2 className="mb-3 text-sm font-bold text-slate-900">
          Itens Consolidados deste DFD ({itensAgrupados.length} item(ns) compilado(s))
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase text-slate-500">
              <tr>
                <th className="px-3 py-2">#</th>
                <th className="px-3 py-2">Item Compilado</th>
                <th className="px-3 py-2">Demandantes (Qtd.)</th>
                <th className="px-3 py-2 text-right">Qtd. Total</th>
                <th className="px-3 py-2 text-right">Valor Unit.</th>
                <th className="px-3 py-2 text-right">Valor Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {itensAgrupados.map((it, idx) => (
                <tr key={idx}>
                  <td className="px-3 py-2 text-slate-400">{idx + 1}</td>
                  <td className="px-3 py-2 font-medium text-slate-900">{it.nome}</td>
                  <td className="px-3 py-2 text-slate-600">{it.demandantesTexto}</td>
                  <td className="px-3 py-2 text-right font-semibold text-slate-800">
                    {formatarQuantidade(it.quantidade)}
                  </td>
                  <td className="px-3 py-2 text-right text-slate-600">
                    {it.valorUnit != null ? brl(it.valorUnit) : "—"}
                  </td>
                  <td className="px-3 py-2 text-right font-semibold text-slate-900">
                    {brl(it.valorTotal)}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-slate-200 bg-slate-50 font-bold text-slate-900">
                <td colSpan={5} className="px-3 py-2 text-right">
                  Total Consolidado:
                </td>
                <td className="px-3 py-2 text-right">{brl(totalGeral)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </div>
  );
}
