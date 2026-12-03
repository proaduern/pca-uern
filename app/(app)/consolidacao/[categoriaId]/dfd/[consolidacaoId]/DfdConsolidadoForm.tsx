"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { salvarDfdConsolidadoAction } from "@/lib/actions/consolidacao";
import { CheckCircle2, AlertCircle, FileText, Save, ArrowLeft } from "lucide-react";

export interface DfdConsolidadoEditData {
  consolidacaoId: string;
  categoriaId: string;
  categoriaNome: string;
  tituloObjeto: string;
  processoSEI: string;
  tipoContratacao: "NORMAL" | "ATA";
  prioridade: "ALTA" | "MEDIA" | "BAIXA";
  dataETP: string;
  dataEsperadaConclusao: string;
  codigosPncp: string[];
  dfdDescricaoSumaria: string;
  dfdTipificacao: string;
  dfdJustificativa: string;
  dfdPrioridadeJustificativa: string;
  dfdResponsavelNome: string;
  dfdResponsavelMatricula: string;
  dfdResponsavelEmail: string;
  dfdResponsavelTelefone: string;
  dfdObservacoes: string;
  dfdEditadoEm: string | null;
}

export default function DfdConsolidadoForm({
  dados,
}: {
  dados: DfdConsolidadoEditData;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [concluido, setConcluido] = useState(Boolean(dados.dfdEditadoEm));
  const [sucesso, setSucesso] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const pdfHref = `/consolidacao/${dados.categoriaId}/dfd/${dados.consolidacaoId}/pdf`;

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErro(null);
    setSucesso(null);
    const formData = new FormData(e.currentTarget);
    startTransition(async () => {
      try {
        await salvarDfdConsolidadoAction(dados.consolidacaoId, formData);
        setConcluido(true);
        setSucesso(
          "Revisão do DFD Consolidado salva e concluída! O botão de geração do PDF já está liberado.",
        );
        router.refresh();
      } catch (err) {
        setErro(err instanceof Error ? err.message : "Erro ao salvar DFD Consolidado.");
      }
    });
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      {sucesso && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
          <span>{sucesso}</span>
        </div>
      )}
      {erro && (
        <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-800">
          <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
          <span>{erro}</span>
        </div>
      )}

      {/* Bloco 1: Identificação e Parâmetros da Consolidação */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <h2 className="text-sm font-bold text-slate-900">
            1. Identificação da Demanda Consolidada
          </h2>
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="text-slate-500">ID(s) PNCP (somente leitura):</span>
            {dados.codigosPncp.length > 0 ? (
              dados.codigosPncp.map((cod) => (
                <span
                  key={cod}
                  className="rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono text-[11px] font-bold text-emerald-800"
                >
                  {cod}
                </span>
              ))
            ) : (
              <span className="text-amber-700 font-medium">Aguardando PROAD</span>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Título / Objeto da Demanda Consolidada
            </label>
            <input
              name="tituloObjeto"
              type="text"
              required
              defaultValue={dados.tituloObjeto}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Processo SEI
            </label>
            <input
              name="processoSEI"
              type="text"
              required
              defaultValue={dados.processoSEI}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-sm"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Tipo de Contratação
            </label>
            <select
              name="tipoContratacao"
              defaultValue={dados.tipoContratacao}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="ATA">Ata de Registro de Preços (ARP)</option>
              <option value="NORMAL">Contratação Normal (Contrato / Empenho)</option>
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Nível de Prioridade Consolidado
            </label>
            <select
              name="prioridade"
              defaultValue={dados.prioridade}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="ALTA">Alta</option>
              <option value="MEDIA">Média</option>
              <option value="BAIXA">Baixa</option>
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Data Prevista ETP
              </label>
              <input
                name="dataETP"
                type="date"
                required
                defaultValue={dados.dataETP}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Data Entrega Consolidada
              </label>
              <input
                name="dataEsperadaConclusao"
                type="date"
                required
                defaultValue={dados.dataEsperadaConclusao}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Bloco 2: Textos do DFD Consolidado */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <h2 className="border-b border-slate-100 pb-3 text-sm font-bold text-slate-900">
          2. Conteúdo e Justificativas do DFD Consolidado (editável antes do PDF)
        </h2>

        <div>
          <label className="mb-1 block text-xs font-medium text-slate-700">
            Descrição Sumária Consolidada
          </label>
          <textarea
            name="dfdDescricaoSumaria"
            rows={3}
            required
            defaultValue={dados.dfdDescricaoSumaria}
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
          />
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-slate-700">
            Tipificação da Demanda
          </label>
          <input
            name="dfdTipificacao"
            type="text"
            required
            defaultValue={dados.dfdTipificacao}
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
          />
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-slate-700">
            Justificativa da Consolidação e Necessidade Institucional
          </label>
          <textarea
            name="dfdJustificativa"
            rows={5}
            required
            defaultValue={dados.dfdJustificativa}
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
          />
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-slate-700">
            Justificativa do Grau de Prioridade
          </label>
          <textarea
            name="dfdPrioridadeJustificativa"
            rows={3}
            defaultValue={dados.dfdPrioridadeJustificativa}
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
          />
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-slate-700">
            Observações / Adequações Técnicas Adicionais (opcional)
          </label>
          <textarea
            name="dfdObservacoes"
            rows={3}
            defaultValue={dados.dfdObservacoes}
            placeholder="Registre aqui eventuais adequações técnicas, ressalvas ou notas complementares para constar no DFD Consolidado."
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
      </div>

      {/* Bloco 3: Responsável Técnico */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <h2 className="border-b border-slate-100 pb-3 text-sm font-bold text-slate-900">
          3. Responsável Técnico pela Consolidação
        </h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Nome</label>
            <input
              name="dfdResponsavelNome"
              type="text"
              defaultValue={dados.dfdResponsavelNome}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Matrícula</label>
            <input
              name="dfdResponsavelMatricula"
              type="text"
              defaultValue={dados.dfdResponsavelMatricula}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">E-mail</label>
            <input
              name="dfdResponsavelEmail"
              type="email"
              defaultValue={dados.dfdResponsavelEmail}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Telefone</label>
            <input
              name="dfdResponsavelTelefone"
              type="text"
              defaultValue={dados.dfdResponsavelTelefone}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
        </div>
      </div>

      {/* Barra de Ações */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
        <Link
          href="/etp-riscos"
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Voltar ao Painel do Setor</span>
        </Link>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="submit"
            disabled={isPending}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white shadow-xs hover:bg-emerald-700 disabled:opacity-60"
          >
            <Save className="h-3.5 w-3.5" />
            <span>
              {isPending
                ? "Salvando..."
                : concluido
                  ? "Salvar Novas Alterações do DFD"
                  : "Salvar e Concluir Revisão do DFD"}
            </span>
          </button>

          {concluido ? (
            <a
              href={pdfHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#003366] px-4 py-2 text-xs font-bold text-white shadow-xs hover:bg-[#002244]"
            >
              <FileText className="h-3.5 w-3.5" />
              <span>Gerar / Baixar DFD Consolidado (PDF)</span>
            </a>
          ) : (
            <button
              type="button"
              disabled
              title="Salve e conclua a revisão do DFD acima para liberar a geração do PDF."
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-100 px-4 py-2 text-xs font-semibold text-slate-400 cursor-not-allowed"
            >
              <FileText className="h-3.5 w-3.5" />
              <span>Gerar DFD em PDF (conclua a revisão primeiro)</span>
            </button>
          )}
        </div>
      </div>
    </form>
  );
}
