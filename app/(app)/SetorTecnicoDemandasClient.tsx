"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { brl } from "@/lib/formato";
import {
  agruparConsolidacoesAction,
  devolverConsolidacaoProadAction,
  habilitarImrOpcionalAction,
  separarItensConsolidacaoAction,
} from "@/lib/actions/consolidacao";
import {
  CheckCircle2,
  AlertCircle,
  Search,
  Merge,
  Split,
  CornerUpLeft,
  FileEdit,
  FileText,
  Layers,
  RefreshCw,
  ShieldAlert,
  Link2,
} from "lucide-react";
import BarraExecucaoSgc from "./BarraExecucaoSgc";
import ModalRenovacaoContratual from "./ModalRenovacaoContratual";
import {
  contratoRenovadoFoiEncerradoNoSgc,
  renovacaoEstaResolvida,
  type ModalidadeConsolidacao,
} from "@/lib/renovacao-contratual";

function fmtDataIsoBr(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("pt-BR", { timeZone: "UTC" });
}

export interface ItemResumoParaSeparacao {
  origem: "dfd" | "tecnico";
  id: string;
  nome: string;
  unidadeNome: string;
  quantidade: number;
  valorTotal: number;
  codigoPncpReferencia: string | null;
}

export interface DemandaSetorTecnicoRow {
  id: string;
  pcaAno: number;
  categoriaId: string;
  categoriaNome: string;
  categoriaTipo: "MATERIAL" | "SERVICO";
  consolidarPorObjeto: boolean;
  modalidade: ModalidadeConsolidacao;
  setorTecnicoId: string;
  setorTecnicoNome: string;
  tituloObjeto: string;
  processoSEI: string;
  codigosPncp: string[];
  qtdItens: number;
  valorTotal: number;
  unidadesResumo: string;
  dfdEditadoEm: string | null;
  statusEtp: "RASCUNHO" | "FINALIZADO" | null;
  statusRiscos: "RASCUNHO" | "FINALIZADO" | null;
  statusImr: "RASCUNHO" | "FINALIZADO" | null;
  imrHabilitadoManualmente: boolean;
  devolucaoParecerProad?: string | null;
  bloqueadoAlteracao: boolean;
  renovacaoStatus?: string | null;
  renovacaoPrazoMeses?: number | null;
  renovacaoNovaVigenciaFim?: string | null;
  renovacaoJustificativa?: string | null;
  renovacaoConfirmadaEm?: string | null;
  renovacaoConfirmadaPorNome?: string | null;
  sgcContratoId?: string | null;
  sgcNumeroContrato?: string | null;
  sgcFornecedorNome?: string | null;
  sgcStatusContrato?: string | null;
  sgcVigenciaInicio?: string | null;
  sgcVigenciaFim?: string | null;
  sgcValorAnualizado?: number | null;
  execucaoValorAtestado?: number;
  execucaoValorEmAteste?: number;
  execucaoValorPago?: number;
  execucaoQtdMedicoes?: number;
  execucaoQtdEntregas?: number;
  execucaoUltimaNf?: string | null;
  itens: ItemResumoParaSeparacao[];
}

const STATUS_LABEL: Record<"RASCUNHO" | "FINALIZADO", string> = {
  RASCUNHO: "Rascunho",
  FINALIZADO: "Finalizado",
};

export default function SetorTecnicoDemandasClient({
  demandas,
  isAdmin,
  setoresTecnicos = [],
}: {
  demandas: DemandaSetorTecnicoRow[];
  isAdmin: boolean;
  setoresTecnicos?: Array<{ id: string; nome: string }>;
}) {
  const [isPending, startTransition] = useTransition();
  const [busca, setBusca] = useState("");
  const [filtroTipo, setFiltroTipo] = useState<"TODOS" | "MATERIAL" | "SERVICO">("TODOS");
  const [filtroSituacao, setFiltroSituacao] = useState<
    "TODAS" | "PENDENTES" | "RENOVACOES" | "RESOLVIDAS_RENOVACAO"
  >("TODAS");
  const [selecionadas, setSelecionadas] = useState<Set<string>>(new Set());
  const [erro, setErro] = useState<string | null>(null);
  const [sucesso, setSucesso] = useState<string | null>(null);

  // Modal de Confirmação de Renovação Contratual (Integrado ao SGC)
  const [renovacaoAlvo, setRenovacaoAlvo] = useState<{
    demanda: DemandaSetorTecnicoRow;
    modoInicial: "PRORROGAR" | "NAO_PRORROGAR";
  } | null>(null);

  // Modal de Agrupar (Juntar em uma única licitação)
  const [modalAgruparAberto, setModalAgruparAberto] = useState(false);
  const [tituloAgrupamento, setTituloAgrupamento] = useState("");

  // Modal de Contestação de Competência Técnica (envia à PROAD para avaliação de redirecionamento)
  const [devolvendo, setDevolvendo] = useState<DemandaSetorTecnicoRow | null>(null);
  const [justificativaDevolucao, setJustificativaDevolucao] = useState("");
  const [setorSugeridoId, setSetorSugeridoId] = useState("");
  const [cienteIncompetencia, setCienteIncompetencia] = useState(false);

  // Modal de Separar / Desmembrar itens
  const [separando, setSeparando] = useState<DemandaSetorTecnicoRow | null>(null);
  const [itensParaSeparar, setItensParaSeparar] = useState<Set<string>>(new Set());
  const [tituloSeparacao, setTituloSeparacao] = useState("");

  const filtradas = demandas.filter((d) => {
    if (filtroTipo !== "TODOS" && d.categoriaTipo !== filtroTipo) return false;
    const resolvidaRenov = renovacaoEstaResolvida(d);
    if (filtroSituacao === "PENDENTES" && (resolvidaRenov || d.statusEtp === "FINALIZADO")) {
      return false;
    }
    if (
      filtroSituacao === "RENOVACOES" &&
      d.modalidade === "NOVA" &&
      !d.renovacaoStatus
    ) {
      return false;
    }
    if (filtroSituacao === "RESOLVIDAS_RENOVACAO" && !resolvidaRenov) return false;
    if (!busca.trim()) return true;
    const q = busca.toLowerCase();
    return (
      d.tituloObjeto.toLowerCase().includes(q) ||
      d.categoriaNome.toLowerCase().includes(q) ||
      d.processoSEI.toLowerCase().includes(q) ||
      d.setorTecnicoNome.toLowerCase().includes(q) ||
      d.unidadesResumo.toLowerCase().includes(q) ||
      (d.sgcNumeroContrato ?? "").toLowerCase().includes(q) ||
      d.codigosPncp.some((c) => c.toLowerCase().includes(q))
    );
  });

  const totalResolvidasRenovacao = demandas.filter((d) => renovacaoEstaResolvida(d)).length;
  const totalRenovacoesPendentes = demandas.filter(
    (d) =>
      (d.modalidade === "RENOVACAO" || d.modalidade === "DIVERSOS") &&
      !d.renovacaoStatus,
  ).length;

  const demandasSelecionadas = demandas.filter((d) => selecionadas.has(d.id));
  const idsPncpUnidosPreview = [
    ...new Set(demandasSelecionadas.flatMap((d) => d.codigosPncp)),
  ];

  function toggleSelecao(id: string) {
    setSelecionadas((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  function confirmarAgrupamento() {
    setErro(null);
    setSucesso(null);
    startTransition(async () => {
      try {
        await agruparConsolidacoesAction(Array.from(selecionadas), tituloAgrupamento);
        setModalAgruparAberto(false);
        setTituloAgrupamento("");
        setSelecionadas(new Set());
        setSucesso(
          "Demandas agrupadas em uma única licitação com sucesso! Todos os IDs PNCP distintos foram preservados.",
        );
      } catch (e) {
        setErro(e instanceof Error ? e.message : "Erro ao agrupar demandas.");
      }
    });
  }

  function confirmarDevolucao() {
    if (!devolvendo) return;
    setErro(null);
    setSucesso(null);
    startTransition(async () => {
      try {
        await devolverConsolidacaoProadAction(
          devolvendo.id,
          justificativaDevolucao,
          setorSugeridoId || null,
        );
        setDevolvendo(null);
        setJustificativaDevolucao("");
        setSetorSugeridoId("");
        setCienteIncompetencia(false);
        setSucesso(
          `Informação de incompetência técnica registrada para "${devolvendo.tituloObjeto}". A PROAD avaliará o redirecionamento.`,
        );
      } catch (e) {
        setErro(e instanceof Error ? e.message : "Erro ao registrar contestação.");
      }
    });
  }

  function confirmarSeparacao() {
    if (!separando) return;
    const itemDfdIds: string[] = [];
    const itemTecnicoIds: string[] = [];
    for (const chave of itensParaSeparar) {
      const [origem, id] = chave.split(":");
      if (origem === "dfd") itemDfdIds.push(id);
      else if (origem === "tecnico") itemTecnicoIds.push(id);
    }
    setErro(null);
    setSucesso(null);
    startTransition(async () => {
      try {
        await separarItensConsolidacaoAction(
          separando.id,
          itemDfdIds,
          itemTecnicoIds,
          tituloSeparacao,
        );
        setSeparando(null);
        setItensParaSeparar(new Set());
        setTituloSeparacao("");
        setSucesso("Itens desmembrados em uma nova demanda separada com sucesso!");
      } catch (e) {
        setErro(e instanceof Error ? e.message : "Erro ao desmembrar itens.");
      }
    });
  }

  function habilitarImrOpcional(consolidacaoId: string) {
    setErro(null);
    setSucesso(null);
    startTransition(async () => {
      try {
        await habilitarImrOpcionalAction(consolidacaoId);
        setSucesso("IMR (opcional) habilitado para esta demanda.");
      } catch (e) {
        setErro(e instanceof Error ? e.message : "Erro ao habilitar IMR.");
      }
    });
  }

  return (
    <div className="space-y-4">
      {sucesso && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
          <span>{sucesso}</span>
        </div>
      )}
      {erro && (
        <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-semibold text-red-800">
          <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
          <span>{erro}</span>
        </div>
      )}

      {/* Barra de filtros + Faculdade de Agrupar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder="Buscar demanda, categoria, ID PNCP..."
              className="w-64 rounded-xl border border-slate-200 bg-white py-1.5 pl-8 pr-3 text-xs focus:border-[#003366] focus:outline-none"
            />
          </div>
          <select
            value={filtroTipo}
            onChange={(e) => setFiltroTipo(e.target.value as typeof filtroTipo)}
            className="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
          >
            <option value="TODOS">Materiais e Serviços ({demandas.length})</option>
            <option value="MATERIAL">Somente Bens / Materiais</option>
            <option value="SERVICO">Somente Serviços</option>
          </select>
          <select
            value={filtroSituacao}
            onChange={(e) => setFiltroSituacao(e.target.value as typeof filtroSituacao)}
            className="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
          >
            <option value="TODAS">Situação: Todas ({demandas.length})</option>
            <option value="PENDENTES">
              Em aberto / Pendentes ({demandas.length - totalResolvidasRenovacao})
            </option>
            <option value="RENOVACOES">
              Renovações Contratuais ({totalRenovacoesPendentes} pendentes)
            </option>
            <option value="RESOLVIDAS_RENOVACAO">
              Resolvidas via Renovação SGC ({totalResolvidasRenovacao})
            </option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {selecionadas.size >= 2 && (
            <button
              type="button"
              disabled={isPending}
              onClick={() => {
                setTituloAgrupamento("");
                setModalAgruparAberto(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#003366] px-3.5 py-2 text-xs font-bold text-white shadow-xs hover:bg-[#002244] disabled:opacity-50"
            >
              <Merge className="h-3.5 w-3.5" />
              <span>Agrupar {selecionadas.size} demandas em 1 licitação</span>
            </button>
          )}
          <span className="text-[11px] text-slate-500">
            Marque 2 ou mais demandas para juntá-las numa única licitação (preservando todos os IDs PNCP).
          </span>
        </div>
      </div>

      {/* Tabela Principal */}
      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-xs">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
            <tr>
              <th className="w-9 px-3 py-3 text-center">Juntar</th>
              <th className="px-3 py-3">Demanda (conforme Compilação do PCA)</th>
              {isAdmin && <th className="px-3 py-3">Setor Técnico</th>}
              <th className="px-3 py-3">ID(s) Contratação PNCP</th>
              <th className="px-3 py-3">Itens / Valor</th>
              <th className="px-3 py-3">Documentos Técnicos &amp; Ações</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filtradas.length === 0 ? (
              <tr>
                <td
                  colSpan={isAdmin ? 6 : 5}
                  className="px-4 py-8 text-center text-sm text-slate-400"
                >
                  Nenhuma demanda encaminhada ao seu Setor Técnico encontrada.
                </td>
              </tr>
            ) : (
              filtradas.map((d) => {
                const exibirImr =
                  d.categoriaTipo === "SERVICO" ||
                  d.statusImr !== null ||
                  d.imrHabilitadoManualmente;

                return (
                  <tr key={d.id} className="hover:bg-slate-50/70">
                    <td className="px-3 py-3 text-center align-top">
                      <input
                        type="checkbox"
                        disabled={d.bloqueadoAlteracao}
                        checked={selecionadas.has(d.id)}
                        onChange={() => toggleSelecao(d.id)}
                        title={
                          d.bloqueadoAlteracao
                            ? "ETP finalizado ou em licitação — não pode ser reagrupada"
                            : "Selecionar para agrupar com outra demanda"
                        }
                      />
                    </td>
                    <td className="px-3 py-3 align-top">
                      <div className="font-bold text-slate-900 text-[13px] leading-snug">
                        {d.tituloObjeto}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                        <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-700">
                          <Layers className="h-3 w-3" />
                          {d.categoriaNome}
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 font-medium ${
                            d.categoriaTipo === "MATERIAL"
                              ? "bg-blue-50 text-[#003366]"
                              : "bg-indigo-50 text-indigo-800"
                          }`}
                        >
                          {d.categoriaTipo === "MATERIAL" ? "Bens / Materiais" : "Serviço"}
                        </span>
                        {d.consolidarPorObjeto && (
                          <span className="rounded bg-amber-50 px-1.5 py-0.5 font-medium text-amber-800">
                            Individual no PCA
                          </span>
                        )}
                        {(d.modalidade === "RENOVACAO" || d.modalidade === "DIVERSOS") && (
                          <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-1.5 py-0.5 font-semibold text-emerald-800 border border-emerald-200">
                            <RefreshCw className="h-2.5 w-2.5" />
                            {d.modalidade === "RENOVACAO"
                              ? "Renovação Contratual"
                              : "Renovação / Diversos"}
                          </span>
                        )}
                      </div>
                      <div className="mt-1 text-[11px] text-slate-500">
                        SEI: <span className="font-mono text-slate-700">{d.processoSEI}</span> • Origem:{" "}
                        {d.unidadesResumo}
                      </div>
                      {(d.sgcNumeroContrato || (d.execucaoValorAtestado ?? 0) > 0) && (
                        <div className="mt-2 max-w-md rounded-xl border border-slate-200 bg-slate-50/70 p-2">
                          <BarraExecucaoSgc
                            dados={{
                              valorPlanejado: d.valorTotal,
                              valorAtestado: d.execucaoValorAtestado ?? 0,
                              valorEmAteste: d.execucaoValorEmAteste ?? 0,
                              valorPago: d.execucaoValorPago ?? 0,
                              qtdMedicoes: d.execucaoQtdMedicoes ?? 0,
                              qtdEntregas: d.execucaoQtdEntregas ?? 0,
                              sgcNumeroContrato: d.sgcNumeroContrato,
                              sgcStatusContrato: d.sgcStatusContrato,
                              ultimaNf: d.execucaoUltimaNf,
                            }}
                          />
                        </div>
                      )}
                    </td>
                    {isAdmin && (
                      <td className="px-3 py-3 align-top font-medium text-slate-700">
                        {d.setorTecnicoNome}
                      </td>
                    )}
                    <td className="px-3 py-3 align-top">
                      {d.codigosPncp.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {d.codigosPncp.map((cod) => (
                            <span
                              key={cod}
                              className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-emerald-800"
                            >
                              {cod}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="text-[11px] font-medium text-amber-700">
                          Aguardando ID PNCP (PROAD)
                        </span>
                      )}
                      {d.codigosPncp.length > 1 && (
                        <p className="mt-1 text-[10px] text-slate-500">
                          {d.codigosPncp.length} IDs PNCP distintos agrupados
                        </p>
                      )}
                    </td>
                    <td className="px-3 py-3 align-top whitespace-nowrap">
                      <div className="font-bold text-slate-900">{brl(d.valorTotal)}</div>
                      <div className="text-[11px] text-slate-500">{d.qtdItens} item(ns)</div>
                    </td>
                    <td className="px-3 py-3 align-top">
                      {/* ESTADO 1: Renovação Contratual Confirmada e Vinculada ao SGC */}
                      {d.renovacaoStatus === "CONFIRMADA_PRORROGACAO" ? (
                        <div className="space-y-2">
                          {contratoRenovadoFoiEncerradoNoSgc(d) ? (
                            <div className="rounded-xl border border-red-300 bg-red-50 p-3 text-red-900 space-y-1.5">
                              <div className="flex items-center gap-1.5 font-bold">
                                <ShieldAlert className="h-4 w-4 text-red-700" />
                                Contrato encerrado/rescindido no SGC ({d.sgcStatusContrato}) — Reabra para Nova Licitação!
                              </div>
                              <p className="text-[11px]">
                                O {d.sgcNumeroContrato} foi alterado para{" "}
                                <strong>{d.sgcStatusContrato}</strong> no SGC. Clique abaixo para
                                reverter e liberar DFD Consolidado, ETP e IMR.
                              </p>
                              <button
                                type="button"
                                onClick={() =>
                                  setRenovacaoAlvo({ demanda: d, modoInicial: "NAO_PRORROGAR" })
                                }
                                className="rounded-lg bg-red-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-red-700"
                              >
                                Reverter para Nova Licitação (Abrir DFD/ETP)
                              </button>
                            </div>
                          ) : (
                            <div className="rounded-xl border border-emerald-300 bg-emerald-50/80 p-3 text-emerald-950 space-y-1.5">
                              <div className="flex flex-wrap items-center justify-between gap-1">
                                <span className="inline-flex items-center gap-1 font-bold text-emerald-800">
                                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                                  Resolvida para fins de PCA — Renovação Confirmada
                                </span>
                                <span className="inline-flex items-center gap-1 rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold text-sky-800 border border-sky-200">
                                  <Link2 className="h-2.5 w-2.5" />
                                  Sincronizado SGC
                                </span>
                              </div>
                              <div className="grid grid-cols-1 gap-1 text-[11px] sm:grid-cols-2">
                                <div>
                                  <strong>Contrato SGC:</strong> {d.sgcNumeroContrato || "—"}
                                </div>
                                <div>
                                  <strong>Vigência atual (SGC):</strong>{" "}
                                  {fmtDataIsoBr(d.sgcVigenciaInicio)} a{" "}
                                  {fmtDataIsoBr(d.sgcVigenciaFim)}
                                </div>
                                <div>
                                  <strong>Prorrogação:</strong> +{d.renovacaoPrazoMeses ?? 12} meses
                                  (até {fmtDataIsoBr(d.renovacaoNovaVigenciaFim)})
                                </div>
                                <div>
                                  <strong>Confirmado por:</strong>{" "}
                                  {d.renovacaoConfirmadaPorNome || d.setorTecnicoNome}
                                </div>
                              </div>
                              <p className="text-[10px] text-emerald-800">
                                Dispensados DFD Consolidado, ETP, Mapa de Riscos e IMR para o PCA{" "}
                                {d.pcaAno}.
                              </p>
                              <div className="flex flex-wrap items-center gap-2 pt-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setRenovacaoAlvo({ demanda: d, modoInicial: "PRORROGAR" })
                                  }
                                  className="rounded-lg border border-emerald-400 bg-white px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
                                >
                                  Atualizar dados da renovação
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setRenovacaoAlvo({ demanda: d, modoInicial: "NAO_PRORROGAR" })
                                  }
                                  className="rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-800 hover:bg-amber-50"
                                >
                                  Reverter para Nova Licitação
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      ) : (
                        <>
                          {/* BANNER EM DESTAQUE (P1+P2): Demandas marcadas como Renovação Contratual ou Diversos */}
                          {(d.modalidade === "RENOVACAO" || d.modalidade === "DIVERSOS") &&
                            d.renovacaoStatus !== "NAO_PRORROGARA_NOVA_LICITACAO" &&
                            !d.bloqueadoAlteracao && (
                              <div className="mb-2.5 rounded-xl border border-emerald-200 bg-emerald-50/70 p-2.5 text-[11px] text-emerald-950">
                                <p className="font-semibold text-emerald-900">
                                  Demanda registrada no PCA como Renovação Contratual — se o
                                  contrato no SGC for prorrogado, dispensa DFD Consolidado, ETP e
                                  IMR.
                                </p>
                                <div className="mt-2 flex flex-wrap items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setRenovacaoAlvo({ demanda: d, modoInicial: "PRORROGAR" })
                                    }
                                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-emerald-700"
                                  >
                                    <CheckCircle2 className="h-3.5 w-3.5" />
                                    Confirmar Renovação / Informar Prorrogação
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setRenovacaoAlvo({
                                        demanda: d,
                                        modoInicial: "NAO_PRORROGAR",
                                      })
                                    }
                                    className="rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-amber-800 hover:bg-amber-50"
                                  >
                                    Não prorrogará (Seguir Nova Licitação)
                                  </button>
                                </div>
                              </div>
                            )}

                          {d.renovacaoStatus === "NAO_PRORROGARA_NOVA_LICITACAO" && (
                            <div className="mb-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900">
                              <strong>Contrato não será prorrogado (Nova Licitação):</strong>{" "}
                              {d.renovacaoJustificativa}
                            </div>
                          )}

                          <div className="flex flex-wrap items-center gap-1.5">
                        <Link
                          href={`/consolidacao/${d.categoriaId}/dfd/${d.id}`}
                          className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                            d.dfdEditadoEm
                              ? "border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                              : "border border-[#003366] bg-[#003366] text-white hover:bg-[#002244]"
                          }`}
                        >
                          <FileEdit className="h-3 w-3" />
                          <span>
                            {d.dfdEditadoEm ? "Editar DFD ✓" : "Editar / Conferir DFD"}
                          </span>
                        </Link>
                        {d.dfdEditadoEm ? (
                          <a
                            href={`/consolidacao/${d.categoriaId}/dfd/${d.id}/pdf`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-lg bg-[#003366] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#002244]"
                          >
                            <FileText className="h-3 w-3" />
                            <span>Gerar DFD (PDF)</span>
                          </a>
                        ) : (
                          <button
                            type="button"
                            disabled
                            title="Conclua a edição/conferência do DFD Consolidado para liberar a geração do PDF."
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-400 cursor-not-allowed"
                          >
                            <FileText className="h-3 w-3" />
                            <span>DFD (PDF)</span>
                          </button>
                        )}
                        <Link
                          href={`/consolidacao/${d.categoriaId}/etp/${d.id}`}
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          ETP {d.statusEtp ? `(${STATUS_LABEL[d.statusEtp]})` : ""}
                        </Link>
                        <Link
                          href={`/consolidacao/${d.categoriaId}/riscos/${d.id}`}
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          Riscos {d.statusRiscos ? `(${STATUS_LABEL[d.statusRiscos]})` : ""}
                        </Link>
                        {exibirImr ? (
                          <Link
                            href={`/consolidacao/${d.categoriaId}/imr/${d.id}`}
                            className="rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-800 hover:bg-indigo-100"
                          >
                            IMR {d.statusImr ? `(${STATUS_LABEL[d.statusImr]})` : ""}
                          </Link>
                        ) : (
                          <button
                            type="button"
                            disabled={isPending}
                            onClick={() => habilitarImrOpcional(d.id)}
                            className="rounded-lg border border-dashed border-slate-300 px-2 py-1 text-[10px] font-medium text-slate-500 hover:border-slate-400 hover:text-slate-700"
                            title="Para bens/materiais o IMR não é obrigatório; clique caso deseje incluir opcionalmente."
                          >
                            + Incluir IMR (opcional)
                          </button>
                        )}
                      </div>

                      <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px]">
                        <Link
                          href={`/consolidacao/${d.categoriaId}`}
                          className="text-slate-600 underline hover:text-slate-900"
                        >
                          Gerenciar itens da categoria
                        </Link>
                        {!d.bloqueadoAlteracao && d.itens.length >= 2 && (
                          <button
                            type="button"
                            onClick={() => {
                              setSeparando(d);
                              setItensParaSeparar(new Set());
                              setTituloSeparacao("");
                            }}
                            className="inline-flex items-center gap-1 text-slate-600 underline hover:text-[#003366]"
                          >
                            <Split className="h-3 w-3" />
                            <span>Separar itens</span>
                          </button>
                        )}
                        {!d.bloqueadoAlteracao && (
                          <button
                            type="button"
                            onClick={() => {
                              setDevolvendo(d);
                              setJustificativaDevolucao("");
                              setSetorSugeridoId("");
                              setCienteIncompetencia(false);
                            }}
                            title="Use somente se entender que esta categoria/demanda não é de competência técnica do seu setor."
                            className="inline-flex items-center gap-1 text-amber-700 underline hover:text-amber-900"
                          >
                            <CornerUpLeft className="h-3 w-3" />
                            <span>Informar incompetência técnica</span>
                          </button>
                        )}
                        {/* P1 + P2: Opção secundária discreta para registrar contrato vigente (serviços ou fornecimentos contínuos) */}
                        {!d.bloqueadoAlteracao &&
                          d.modalidade === "NOVA" && (
                            <button
                              type="button"
                              onClick={() =>
                                setRenovacaoAlvo({ demanda: d, modoInicial: "PRORROGAR" })
                              }
                              title="Caso exista contrato vigente no SGC para este serviço ou fornecimento contínuo que será prorrogado."
                              className="inline-flex items-center gap-1 text-emerald-700 underline hover:text-emerald-900"
                            >
                              <RefreshCw className="h-3 w-3" />
                              <span>Registrar como Renovação Contratual</span>
                            </button>
                          )}
                      </div>
                      </>
                      )}
                      {d.devolucaoParecerProad && (
                        <div className="mt-2 rounded-lg border border-blue-200 bg-blue-50/70 px-2.5 py-1.5 text-[11px] text-blue-950">
                          <strong>Parecer PROAD (competência mantida):</strong>{" "}
                          {d.devolucaoParecerProad}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Modal: Agrupar Demandas em 1 Licitação */}
      {modalAgruparAberto && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isPending) setModalAgruparAberto(false);
          }}
        >
          <div className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-xl space-y-4">
            <h2 className="text-sm font-bold text-slate-900">
              Agrupar {demandasSelecionadas.length} Demandas em uma Única Licitação
            </h2>
            <p className="text-xs text-slate-600">
              Os itens das demandas selecionadas serão reunidos em um único processo (DFD Consolidado, ETP e Licitação), preservando <strong>todos os IDs PNCP distintos</strong>:
            </p>
            <div className="rounded-xl bg-slate-50 p-3 text-xs space-y-1.5">
              {demandasSelecionadas.map((d) => (
                <div key={d.id} className="flex items-center justify-between gap-2">
                  <span className="font-medium text-slate-800">{d.tituloObjeto}</span>
                  <span className="font-mono text-[11px] text-emerald-700">
                    {d.codigosPncp.join(", ") || "Sem ID"}
                  </span>
                </div>
              ))}
              {idsPncpUnidosPreview.length > 0 && (
                <div className="border-t border-slate-200 pt-2 text-[11px] text-slate-700">
                  <strong>IDs PNCP preservados na licitação unificada:</strong>{" "}
                  <span className="font-mono text-emerald-800">{idsPncpUnidosPreview.join(", ")}</span>
                </div>
              )}
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Título / Objeto da Licitação Unificada (opcional)
              </label>
              <input
                type="text"
                value={tituloAgrupamento}
                onChange={(e) => setTituloAgrupamento(e.target.value)}
                placeholder="Ex.: Licenciamento de Softwares Institucionais (Lote Unificado)"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={isPending}
                onClick={() => setModalAgruparAberto(false)}
                className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={isPending}
                onClick={confirmarAgrupamento}
                className="rounded-xl bg-[#003366] px-4 py-1.5 text-xs font-bold text-white hover:bg-[#002244] disabled:opacity-50"
              >
                {isPending ? "Agrupando..." : "Confirmar Agrupamento"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Informar Incompetência Técnica à PROAD */}
      {devolvendo && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isPending) setDevolvendo(null);
          }}
        >
          <div className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-xl space-y-3.5">
            <h2 className="text-sm font-bold text-amber-950">
              ⚠️ Informar que esta demanda não é de competência técnica deste setor
            </h2>
            <p className="text-xs text-slate-600">
              Demanda: <strong>{devolvendo.tituloObjeto}</strong> ({devolvendo.categoriaNome}).
            </p>
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-[11px] text-amber-950">
              <strong>Atenção:</strong> esta ação <strong>não conclui</strong> o processo — utilize-a
              apenas quando entender que esta categoria/demanda pertence a outro Setor Técnico. A{" "}
              <strong>PROAD</strong> analisará sua justificativa e poderá{" "}
              <strong>corroborar sua sugestão</strong>, <strong>redirecionar a outro setor</strong>{" "}
              ou <strong>indeferir e manter</strong> a demanda sob sua responsabilidade.
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Indicar Setor Técnico mais aderente (opcional)
              </label>
              <select
                value={setorSugeridoId}
                onChange={(e) => setSetorSugeridoId(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-800"
              >
                <option value="">Não indicar — deixar para a PROAD definir</option>
                {setoresTecnicos
                  .filter((s) => s.id !== devolvendo.setorTecnicoId)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.nome}
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Justificativa técnica (obrigatória) *
              </label>
              <textarea
                rows={4}
                required
                value={justificativaDevolucao}
                onChange={(e) => setJustificativaDevolucao(e.target.value)}
                placeholder="Ex.: Esta categoria trata de equipamento/serviço fora da competência técnica deste setor; sugerimos avaliação de redirecionamento para o setor indicado."
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <label className="flex items-start gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={cienteIncompetencia}
                onChange={(e) => setCienteIncompetencia(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                Confirmo que esta demanda não é de competência técnica do meu setor e solicito
                análise de redirecionamento pela PROAD.
              </span>
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={isPending}
                onClick={() => setDevolvendo(null)}
                className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={
                  isPending || justificativaDevolucao.trim().length < 5 || !cienteIncompetencia
                }
                onClick={confirmarDevolucao}
                className="rounded-xl bg-amber-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-amber-700 disabled:opacity-50"
              >
                {isPending ? "Enviando..." : "Enviar à PROAD para Análise"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Separar / Desmembrar Itens */}
      {separando && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isPending) setSeparando(null);
          }}
        >
          <div className="w-full max-w-2xl max-h-[85vh] overflow-y-auto rounded-2xl bg-white p-5 shadow-xl space-y-3">
            <h2 className="text-sm font-bold text-slate-900">
              Separar / Desmembrar Itens — {separando.tituloObjeto}
            </h2>
            <p className="text-xs text-slate-600">
              Marque os itens que deseja separar em uma <strong>nova demanda/licitação distinta</strong> (deixe pelo menos 1 item na demanda original):
            </p>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Título da nova demanda separada (opcional)
              </label>
              <input
                type="text"
                value={tituloSeparacao}
                onChange={(e) => setTituloSeparacao(e.target.value)}
                placeholder={`Ex.: ${separando.tituloObjeto} — Lote 2`}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div className="max-h-64 overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100">
              {separando.itens.map((it) => {
                const chave = `${it.origem}:${it.id}`;
                return (
                  <label
                    key={chave}
                    className="flex items-start gap-2.5 px-3 py-2 text-xs hover:bg-slate-50 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={itensParaSeparar.has(chave)}
                      onChange={() => {
                        setItensParaSeparar((prev) => {
                          const n = new Set(prev);
                          if (n.has(chave)) n.delete(chave);
                          else n.add(chave);
                          return n;
                        });
                      }}
                      className="mt-0.5"
                    />
                    <div className="flex-1">
                      <p className="font-medium text-slate-900">{it.nome}</p>
                      <p className="text-[11px] text-slate-500">
                        {it.unidadeNome} • Qtd: {it.quantidade} • {brl(it.valorTotal)}
                        {it.codigoPncpReferencia ? ` • PNCP: ${it.codigoPncpReferencia}` : ""}
                      </p>
                    </div>
                  </label>
                );
              })}
            </div>
            <div className="flex items-center justify-between pt-1">
              <span className="text-[11px] text-slate-500">
                Selecionados para separar: <strong>{itensParaSeparar.size}</strong> de {separando.itens.length}
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => setSeparando(null)}
                  className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={
                    isPending ||
                    itensParaSeparar.size === 0 ||
                    itensParaSeparar.size >= separando.itens.length
                  }
                  onClick={confirmarSeparacao}
                  className="rounded-xl bg-[#003366] px-4 py-1.5 text-xs font-bold text-white hover:bg-[#002244] disabled:opacity-50"
                >
                  {isPending ? "Separando..." : "Confirmar Separação"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Confirmação de Renovação Contratual (Integrada ao SGC) */}
      {renovacaoAlvo && (
        <ModalRenovacaoContratual
          demanda={renovacaoAlvo.demanda}
          modoInicial={renovacaoAlvo.modoInicial}
          onFechar={() => setRenovacaoAlvo(null)}
          onSucesso={(msg) => {
            setRenovacaoAlvo(null);
            setErro(null);
            setSucesso(msg);
          }}
        />
      )}
    </div>
  );
}
