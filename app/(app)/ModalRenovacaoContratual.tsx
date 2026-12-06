"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ExternalLink,
  Link2,
  Lock,
  RefreshCw,
  Search,
  ShieldAlert,
  X,
} from "lucide-react";
import { brl } from "@/lib/formato";
import {
  calcularDivergenciaValorPcaSgc,
  calcularNovaVigenciaPosProrrogacao,
  validarElegibilidadeRenovacaoSgc,
} from "@/lib/renovacao-contratual";
import { confirmarRenovacaoContratualAction } from "@/lib/actions/renovacao-contratual";

interface ContratoSgcOption {
  id: string;
  numeroContrato: string;
  processoSeiMae: string;
  objeto: string;
  tipoContrato: string;
  status: string;
  vigenciaInicio: string;
  vigenciaFim: string;
  anosVigenciaAcumulados: number;
  atingiraLimiteDecenal: boolean;
  valorAtualizado: number;
  valorAnualizadoEstimado: number;
  jaVinculadoConsolidacaoPca?: boolean;
  consolidacaoVinculada?: {
    consolidacaoId: string;
    titulo: string;
  } | null;
  fornecedor: {
    razaoSocial: string;
    cnpj: string;
  };
}

export interface DemandaParaRenovacao {
  id: string;
  pcaAno: number;
  tituloObjeto: string;
  categoriaNome: string;
  valorTotal: number;
  sgcContratoId?: string | null;
  renovacaoPrazoMeses?: number | null;
  renovacaoJustificativa?: string | null;
}

function fmtDataIsoBr(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("pt-BR", { timeZone: "UTC" });
}

export default function ModalRenovacaoContratual({
  demanda,
  modoInicial = "PRORROGAR",
  onFechar,
  onSucesso,
}: {
  demanda: DemandaParaRenovacao;
  modoInicial?: "PRORROGAR" | "NAO_PRORROGAR";
  onFechar: () => void;
  onSucesso: (msg: string) => void;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [seraProrrogado, setSeraProrrogado] = useState<boolean>(
    modoInicial === "PRORROGAR",
  );
  const [contratos, setContratos] = useState<ContratoSgcOption[]>([]);
  const [sgcUrl, setSgcUrl] = useState("https://sgc-uern.vercel.app");
  const [sgcConectado, setSgcConectado] = useState(true);
  const [carregandoSgc, setCarregandoSgc] = useState(true);
  const [buscaContrato, setBuscaContrato] = useState("");
  const [contratoIdSel, setContratoIdSel] = useState<string>(
    demanda.sgcContratoId ?? "",
  );
  const [prazoMeses, setPrazoMeses] = useState<number>(
    demanda.renovacaoPrazoMeses ?? 12,
  );
  const [justificativa, setJustificativa] = useState<string>(
    demanda.renovacaoJustificativa ?? "",
  );
  const [ciente, setCiente] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  async function carregarContratosSgc() {
    setCarregandoSgc(true);
    setErro(null);
    try {
      const res = await fetch(
        `/api/integracao/sgc-contratos?ano=${demanda.pcaAno}&incluirTodosAtivos=1`,
        { cache: "no-store" },
      );
      if (!res.ok) throw new Error("Falha ao consultar contratos vigentes no SGC.");
      const data = await res.json();
      setContratos(data.contratos || []);
      setSgcConectado(Boolean(data.sgcConectado));
      if (data.sgcUrl) setSgcUrl(data.sgcUrl);
    } catch (e: any) {
      setSgcConectado(false);
      setErro(e?.message || "Não foi possível consultar os contratos no SGC.");
    } finally {
      setCarregandoSgc(false);
    }
  }

  useEffect(() => {
    carregarContratosSgc();
  }, [demanda.pcaAno]);

  const contratosFiltrados = useMemo(() => {
    const q = buscaContrato.trim().toLowerCase();
    if (!q) return contratos;
    return contratos.filter(
      (c) =>
        (c.numeroContrato || "").toLowerCase().includes(q) ||
        (c.objeto || "").toLowerCase().includes(q) ||
        (c.processoSeiMae || "").toLowerCase().includes(q) ||
        (c.fornecedor?.razaoSocial || "").toLowerCase().includes(q) ||
        (c.fornecedor?.cnpj || "").toLowerCase().includes(q),
    );
  }, [contratos, buscaContrato]);

  const contratoSelecionado = useMemo(
    () => contratos.find((c) => c.id === contratoIdSel) ?? null,
    [contratos, contratoIdSel],
  );

  const conflitoVinculoOutro = Boolean(
    contratoSelecionado?.jaVinculadoConsolidacaoPca &&
      contratoSelecionado.consolidacaoVinculada?.consolidacaoId !== demanda.id,
  );

  const elegibilidade = useMemo(() => {
    if (!contratoSelecionado) return null;
    return validarElegibilidadeRenovacaoSgc({
      statusContrato: contratoSelecionado.status || "ATIVO",
      anosVigenciaAcumulados: Number(contratoSelecionado.anosVigenciaAcumulados ?? 1),
      prazoMeses,
    });
  }, [contratoSelecionado, prazoMeses]);

  const novaVigenciaPrevista = useMemo(() => {
    if (!contratoSelecionado?.vigenciaFim || !prazoMeses || prazoMeses < 1) return null;
    try {
      return calcularNovaVigenciaPosProrrogacao(
        contratoSelecionado.vigenciaFim,
        prazoMeses,
      );
    } catch {
      return null;
    }
  }, [contratoSelecionado, prazoMeses]);

  const divergenciaValor = useMemo(() => {
    if (!contratoSelecionado) return null;
    return calcularDivergenciaValorPcaSgc(
      demanda.valorTotal,
      contratoSelecionado.valorAnualizadoEstimado,
    );
  }, [contratoSelecionado, demanda.valorTotal]);

  const podeConfirmar = useMemo(() => {
    if (!ciente || isPending) return false;
    if (!seraProrrogado) {
      return justificativa.trim().length >= 10;
    }
    if (!contratoSelecionado || conflitoVinculoOutro) return false;
    if (elegibilidade && !elegibilidade.valido) return false;
    if (divergenciaValor?.alertaDivergencia && justificativa.trim().length < 5) {
      return false;
    }
    return prazoMeses >= 1 && prazoMeses <= 60;
  }, [
    ciente,
    isPending,
    seraProrrogado,
    justificativa,
    contratoSelecionado,
    conflitoVinculoOutro,
    elegibilidade,
    divergenciaValor,
    prazoMeses,
  ]);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErro(null);
    startTransition(async () => {
      const res = await confirmarRenovacaoContratualAction({
        consolidacaoId: demanda.id,
        seraProrrogado,
        sgcContratoId: seraProrrogado ? contratoIdSel : null,
        prazoMeses: seraProrrogado ? prazoMeses : null,
        justificativa,
      });
      if (res.erro) {
        setErro(res.erro);
        return;
      }
      router.refresh();
      onSucesso(res.mensagem || "Renovação contratual registrada com sucesso.");
    });
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
      <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Confirmação de Renovação Contratual (Integrada ao SGC)
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              {demanda.tituloObjeto} ·{" "}
              <strong className="text-slate-800">
                Planejado PCA {demanda.pcaAno}: {brl(demanda.valorTotal)}
              </strong>
            </p>
          </div>
          <button
            type="button"
            onClick={onFechar}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4 text-xs">
          {/* Passo 1: Decisão objetiva */}
          <div className="space-y-2">
            <label className="block font-bold text-slate-800">
              1. Este contrato será efetivamente prorrogado no PCA {demanda.pcaAno}? *
            </label>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => setSeraProrrogado(true)}
                className={`rounded-xl border p-3 text-left transition ${
                  seraProrrogado
                    ? "border-emerald-500 bg-emerald-50 text-emerald-950 ring-1 ring-emerald-500"
                    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                <div className="flex items-center gap-1.5 font-bold">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  SIM — Será prorrogado
                </div>
                <p className="mt-1 text-[11px] text-slate-600">
                  Vincula ao contrato oficial no SGC, resolve a demanda no PCA e dispensa DFD,
                  ETP, Riscos e IMR.
                </p>
              </button>

              <button
                type="button"
                onClick={() => setSeraProrrogado(false)}
                className={`rounded-xl border p-3 text-left transition ${
                  !seraProrrogado
                    ? "border-amber-500 bg-amber-50 text-amber-950 ring-1 ring-amber-500"
                    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                <div className="flex items-center gap-1.5 font-bold">
                  <AlertTriangle className="h-4 w-4 text-amber-600" />
                  NÃO — Exigirá nova licitação
                </div>
                <p className="mt-1 text-[11px] text-slate-600">
                  O contrato não será prorrogado. Libera normalmente DFD Consolidado, ETP,
                  Riscos e IMR.
                </p>
              </button>
            </div>
          </div>

          {/* Passo 2 (quando SIM): Seleção obrigatória do Contrato no SGC (Trava Rígida D1 + T1 SSoT) */}
          {seraProrrogado && (
            <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 font-bold text-slate-800">
                  <Link2 className="h-4 w-4 text-[#003366]" />
                  2. Selecionar Contrato Vigente no SGC (Obrigatório — Trava de Integridade)
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={carregarContratosSgc}
                    disabled={carregandoSgc}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    <RefreshCw className={`h-3 w-3 ${carregandoSgc ? "animate-spin" : ""}`} />
                    Atualizar SGC
                  </button>
                  <a
                    href={`${sgcUrl}/contratos`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-lg bg-[#003366] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#002244]"
                  >
                    <span>Cadastrar no SGC</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
              </div>

              {!sgcConectado && !carregandoSgc && (
                <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-red-800">
                  <strong>SGC indisponível no momento.</strong> Pela regra de integridade
                  (Trava Rígida), é obrigatório validar o contrato diretamente no SGC antes de
                  confirmar a renovação.
                </div>
              )}

              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  value={buscaContrato}
                  onChange={(e) => setBuscaContrato(e.target.value)}
                  placeholder="Filtrar por nº do contrato, objeto, processo SEI ou fornecedor..."
                  className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-8 pr-3 text-xs text-slate-900 focus:border-[#003366] focus:outline-none"
                />
              </div>

              <select
                required
                value={contratoIdSel}
                onChange={(e) => setContratoIdSel(e.target.value)}
                disabled={carregandoSgc}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#003366] focus:outline-none"
              >
                <option value="">
                  {carregandoSgc
                    ? "Carregando contratos ativos do SGC..."
                    : contratosFiltrados.length === 0
                      ? "Nenhum contrato ativo encontrado no SGC — cadastre no SGC primeiro"
                      : "Selecione o contrato vigente correspondente no SGC..."}
                </option>
                {contratosFiltrados.map((c) => {
                  const vinculadoOutro =
                    c.jaVinculadoConsolidacaoPca &&
                    c.consolidacaoVinculada?.consolidacaoId !== demanda.id;
                  return (
                    <option key={c.id} value={c.id} disabled={Boolean(vinculadoOutro)}>
                      {c.numeroContrato} — {c.fornecedor?.razaoSocial} | Vig. até{" "}
                      {fmtDataIsoBr(c.vigenciaFim)} | {brl(c.valorAnualizadoEstimado)}/ano
                      {vinculadoOutro
                        ? ` [JÁ VINCULADO A: ${c.consolidacaoVinculada?.titulo}]`
                        : ""}
                    </option>
                  );
                })}
              </select>

              {/* Painel SSoT Read-Only (Trava T1) */}
              {contratoSelecionado && (
                <div className="space-y-2.5 rounded-xl border border-sky-200 bg-white p-3">
                  <div className="flex items-center justify-between text-[11px] font-bold text-sky-900">
                    <span className="inline-flex items-center gap-1">
                      <Lock className="h-3.5 w-3.5 text-sky-700" />
                      Dados oficiais sincronizados do SGC (somente-leitura — Fonte Única da Verdade)
                    </span>
                    <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                      {contratoSelecionado.status}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 text-[11px]">
                    <div className="rounded-lg bg-slate-50 p-2">
                      <span className="text-slate-500">Contrato / SEI:</span>
                      <div className="font-bold text-slate-900">
                        {contratoSelecionado.numeroContrato}
                      </div>
                      <div className="font-mono text-[10px] text-slate-600">
                        SEI {contratoSelecionado.processoSeiMae}
                      </div>
                    </div>
                    <div className="rounded-lg bg-slate-50 p-2">
                      <span className="text-slate-500">Contratada:</span>
                      <div className="font-bold text-slate-900">
                        {contratoSelecionado.fornecedor?.razaoSocial}
                      </div>
                      <div className="font-mono text-[10px] text-slate-600">
                        CNPJ {contratoSelecionado.fornecedor?.cnpj}
                      </div>
                    </div>
                    <div className="rounded-lg bg-slate-50 p-2">
                      <span className="text-slate-500">Vigência Atual (SGC):</span>
                      <div className="font-bold text-slate-900">
                        {fmtDataIsoBr(contratoSelecionado.vigenciaInicio)} até{" "}
                        {fmtDataIsoBr(contratoSelecionado.vigenciaFim)}
                      </div>
                      <div className="text-[10px] text-slate-600">
                        Acumulado: {contratoSelecionado.anosVigenciaAcumulados} ano(s)
                      </div>
                    </div>
                    <div className="rounded-lg bg-slate-50 p-2">
                      <span className="text-slate-500">Valor Anualizado (SGC):</span>
                      <div className="font-bold text-slate-900">
                        {brl(contratoSelecionado.valorAnualizadoEstimado)} / ano
                      </div>
                      <div className="text-[10px] text-slate-600">
                        Global atual: {brl(contratoSelecionado.valorAtualizado)}
                      </div>
                    </div>
                  </div>

                  {/* Alerta de divergência de valor > 15% */}
                  {divergenciaValor?.alertaDivergencia && (
                    <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-[11px] text-amber-950">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                      <div>
                        <strong>
                          Divergência de {divergenciaValor.divergenciaPercentual}% entre PCA (
                          {brl(demanda.valorTotal)}) e SGC (
                          {brl(contratoSelecionado.valorAnualizadoEstimado)}/ano).
                        </strong>{" "}
                        Informe abaixo a justificativa técnica (ex.: repactuação CCT, reajuste
                        IPCA ou acréscimo de postos).
                      </div>
                    </div>
                  )}

                  {/* Passo 3: Prazo de prorrogação */}
                  <div className="grid grid-cols-1 gap-3 border-t border-slate-100 pt-2.5 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block font-bold text-slate-800">
                        3. Prazo de prorrogação pretendido (meses) *
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={60}
                        required
                        value={prazoMeses}
                        onChange={(e) => setPrazoMeses(Number(e.target.value))}
                        className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block font-bold text-slate-800">
                        Nova vigência prevista após prorrogação
                      </label>
                      <div className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-bold text-[#003366]">
                        <Calendar className="h-3.5 w-3.5" />
                        <span>
                          {novaVigenciaPrevista
                            ? fmtDataIsoBr(novaVigenciaPrevista.toISOString())
                            : "—"}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Trava T3: Limite decenal */}
                  {elegibilidade && !elegibilidade.valido && (
                    <div className="flex items-start gap-2 rounded-xl border border-red-300 bg-red-50 p-2.5 text-[11px] text-red-900">
                      <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-700" />
                      <span>{elegibilidade.erro}</span>
                    </div>
                  )}
                </div>
              )}

              {!contratoSelecionado && !carregandoSgc && (
                <p className="text-[11px] text-slate-600">
                  Não encontrou o contrato na lista? Clique em{" "}
                  <strong>Cadastrar no SGC</strong> acima, registre o contrato oficial no SGC e
                  depois clique em <strong>Atualizar SGC</strong> para vinculá-lo com segurança.
                </p>
              )}
            </div>
          )}

          {/* Observação / Justificativa */}
          <div>
            <label className="mb-1 block font-bold text-slate-800">
              {seraProrrogado
                ? divergenciaValor?.alertaDivergencia
                  ? "4. Justificativa da divergência de valor e observações *"
                  : "4. Observações sobre a prorrogação (opcional)"
                : "2. Justificativa técnica para NÃO prorrogar o contrato (mín. 10 caracteres) *"}
            </label>
            <textarea
              rows={3}
              required={!seraProrrogado || Boolean(divergenciaValor?.alertaDivergencia)}
              value={justificativa}
              onChange={(e) => setJustificativa(e.target.value)}
              placeholder={
                seraProrrogado
                  ? "Ex.: Contrato vantajoso, aditivo de 12 meses em tramitação no SEI..."
                  : "Ex.: Contrato atingirá limite máximo legal de vigência ou empresa manifestou desinteresse na prorrogação, exigindo nova licitação."
              }
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-[#003366] focus:outline-none"
            />
          </div>

          {/* Checkbox formal */}
          <label className="flex items-start gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-[11px] text-slate-800">
            <input
              type="checkbox"
              checked={ciente}
              onChange={(e) => setCiente(e.target.checked)}
              className="mt-0.5 rounded border-slate-300"
            />
            <span>
              {seraProrrogado ? (
                <>
                  <strong>Declaro formalmente</strong> que este objeto corresponde à
                  renovação/prorrogação do contrato vigente selecionado no SGC, dispensando a
                  elaboração de novo DFD Consolidado, ETP, Mapa de Riscos e IMR para fins do
                  PCA {demanda.pcaAno}.
                </>
              ) : (
                <>
                  <strong>Declaro formalmente</strong> que este contrato não será prorrogado e
                  que a demanda seguirá normalmente para nova contratação (DFD Consolidado →
                  ETP → Riscos → IMR → Licitação).
                </>
              )}
            </span>
          </label>

          {erro && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800">
              {erro}
            </div>
          )}

          <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
            <button
              type="button"
              onClick={onFechar}
              className="rounded-xl border border-slate-200 px-4 py-2 font-semibold text-slate-700 hover:bg-slate-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={!podeConfirmar}
              className={`rounded-xl px-4 py-2 font-semibold text-white transition disabled:cursor-not-allowed disabled:opacity-50 ${
                seraProrrogado
                  ? "bg-emerald-600 hover:bg-emerald-700"
                  : "bg-amber-600 hover:bg-amber-700"
              }`}
            >
              {isPending
                ? "Validando e salvando..."
                : seraProrrogado
                  ? "Confirmar Renovação e Resolver PCA"
                  : "Confirmar Não Prorrogação (Abrir Licitação)"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
