"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import {
  encaminharDemandaCompiladaAction,
  encaminharLoteDemandasCompiladasAction,
  indeferirContestacaoCompetenciaAction,
  redirecionarConsolidacaoSetorAction,
  reverterEncaminhamentoConsolidacaoAction,
  type PayloadEncaminharDemandaCompilada,
} from "@/lib/actions/admin";
import { brl } from "@/lib/formato";
import BarraExecucaoSgc from "@/app/(app)/BarraExecucaoSgc";
import {
  Send,
  CheckCircle2,
  AlertCircle,
  Search,
  ArrowRightLeft,
  RotateCcw,
  Layers,
  CornerUpLeft,
  RefreshCw,
} from "lucide-react";

export interface SetorTecnicoOption {
  id: string;
  nome: string;
}

export interface DemandaCompiladaEncaminhamento {
  chave: string;
  pcaAno: number;
  consolidacaoId: string | null;
  bloco: "MATERIAIS_AGRUPADOS" | "SERVICOS_AGRUPADOS" | "SERVICOS_E_OBRAS_POR_DEMANDA";
  categoriaId: string;
  categoriaNome: string;
  tituloObjeto: string;
  codigosPncp: string[];
  setorTecnicoPadraoId: string | null;
  setorTecnicoPadraoNome: string;
  setorTecnicoAtualId: string | null;
  setorTecnicoAtualNome: string | null;
  statusEncaminhamento:
    | "PENDENTE_ENCAMINHAMENTO"
    | "ENCAMINHADO_SETOR_TECNICO"
    | "DEVOLVIDO_PROAD";
  encaminhadoEm: string | null;
  devolucaoJustificativa: string | null;
  devolvidoEm: string | null;
  devolvidoPorSetorNome: string | null;
  devolucaoSetorSugeridoId?: string | null;
  devolucaoSetorSugeridoNome?: string | null;
  motivoPendenciaEncaminhamento?: string | null;
  unidadeResumo: string;
  qtdDfds: number;
  qtdItens: number;
  valorTotal: number;
  processoSeiSugerido: string | null;
  itensDfdIds: string[];
  bloqueadoReversao: boolean;
  renovacaoStatus?: string | null;
  sgcNumeroContrato?: string | null;
  sgcStatusContrato?: string | null;
  execucaoValorAtestado?: number;
  execucaoValorEmAteste?: number;
  execucaoValorPago?: number;
  execucaoQtdMedicoes?: number;
  execucaoQtdEntregas?: number;
  execucaoUltimaNf?: string | null;
}

const BLOCO_LABEL: Record<DemandaCompiladaEncaminhamento["bloco"], string> = {
  MATERIAIS_AGRUPADOS: "Bloco I — Materiais (Agrupado)",
  SERVICOS_AGRUPADOS: "Bloco II — Serviços (Agrupado)",
  SERVICOS_E_OBRAS_POR_DEMANDA: "Bloco III — Por Demanda (Individual)",
};

export default function TabelaEncaminhamento({
  demandasPendentes,
  demandasEncaminhadas,
  setoresTecnicos,
}: {
  demandasPendentes: DemandaCompiladaEncaminhamento[];
  demandasEncaminhadas: DemandaCompiladaEncaminhamento[];
  setoresTecnicos: SetorTecnicoOption[];
}) {
  const [abaAtiva, setAbaAtiva] = useState<"pendentes" | "encaminhadas">(
    demandasPendentes.length > 0 ? "pendentes" : "encaminhadas",
  );
  const [busca, setBusca] = useState("");
  const [filtroSetor, setFiltroSetor] = useState<string>("todos");
  const [filtroBloco, setFiltroBloco] = useState<string>("todos");
  const [isPending, startTransition] = useTransition();
  const [msgSucesso, setMsgSucesso] = useState<string | null>(null);
  const [msgErro, setMsgErro] = useState<string | null>(null);

  const [destinosEscolhidos, setDestinosEscolhidos] = useState<Record<string, string>>(() => {
    const mapa: Record<string, string> = {};
    for (const d of [...demandasPendentes, ...demandasEncaminhadas]) {
      mapa[d.chave] =
        (d.statusEncaminhamento === "DEVOLVIDO_PROAD" ? d.devolucaoSetorSugeridoId : null) ||
        d.setorTecnicoAtualId ||
        d.setorTecnicoPadraoId ||
        (setoresTecnicos[0]?.id ?? "");
    }
    return mapa;
  });

  const [indeferindo, setIndeferindo] = useState<DemandaCompiladaEncaminhamento | null>(null);
  const [parecerIndeferimento, setParecerIndeferimento] = useState("");

  const [selecionados, setSelecionados] = useState<Set<string>>(new Set());

  const listaAtual = abaAtiva === "pendentes" ? demandasPendentes : demandasEncaminhadas;

  const filtrados = listaAtual.filter((d) => {
    if (filtroBloco !== "todos" && d.bloco !== filtroBloco) return false;
    if (filtroSetor !== "todos") {
      const setorRef =
        abaAtiva === "pendentes"
          ? d.setorTecnicoPadraoId || d.setorTecnicoAtualId
          : d.setorTecnicoAtualId;
      if (setorRef !== filtroSetor) return false;
    }
    if (!busca.trim()) return true;
    const q = busca.toLowerCase();
    return (
      d.tituloObjeto.toLowerCase().includes(q) ||
      d.categoriaNome.toLowerCase().includes(q) ||
      d.unidadeResumo.toLowerCase().includes(q) ||
      d.setorTecnicoPadraoNome.toLowerCase().includes(q) ||
      (d.setorTecnicoAtualNome || "").toLowerCase().includes(q) ||
      d.codigosPncp.some((c) => c.toLowerCase().includes(q)) ||
      (d.processoSeiSugerido || "").toLowerCase().includes(q)
    );
  });

  const totalDevolvidas = demandasPendentes.filter(
    (d) => d.statusEncaminhamento === "DEVOLVIDO_PROAD",
  ).length;
  const valorTotalPendentes = demandasPendentes.reduce((acc, it) => acc + it.valorTotal, 0);
  const valorTotalEncaminhadas = demandasEncaminhadas.reduce((acc, it) => acc + it.valorTotal, 0);

  function montarPayload(d: DemandaCompiladaEncaminhamento, setorId?: string): PayloadEncaminharDemandaCompilada {
    return {
      pcaAno: d.pcaAno,
      consolidacaoId: d.consolidacaoId,
      categoriaId: d.categoriaId,
      tituloObjeto: d.tituloObjeto,
      codigosPncp: d.codigosPncp,
      processoSeiSugerido: d.processoSeiSugerido,
      itensDfdIds: d.itensDfdIds,
      setorTecnicoDestinoId: setorId || destinosEscolhidos[d.chave] || d.setorTecnicoPadraoId || "",
    };
  }

  function alternarSelecao(chave: string, marcado: boolean) {
    setSelecionados((atual) => {
      const novo = new Set(atual);
      if (marcado) novo.add(chave);
      else novo.delete(chave);
      return novo;
    });
  }

  function alternarTodos(marcado: boolean) {
    setSelecionados(marcado ? new Set(filtrados.map((d) => d.chave)) : new Set());
  }

  function encaminharIndividual(d: DemandaCompiladaEncaminhamento) {
    const payload = montarPayload(d);
    if (!payload.setorTecnicoDestinoId) {
      setMsgErro("Selecione um Setor Técnico de destino.");
      return;
    }
    setMsgErro(null);
    setMsgSucesso(null);
    startTransition(async () => {
      const res = await encaminharDemandaCompiladaAction(payload);
      if (res.erro) {
        setMsgErro(res.erro);
      } else {
        setMsgSucesso(`Demanda "${d.tituloObjeto}" encaminhada com sucesso ao Setor Técnico!`);
        setSelecionados((prev) => {
          const n = new Set(prev);
          n.delete(d.chave);
          return n;
        });
      }
    });
  }

  function encaminharSelecionadas() {
    if (selecionados.size === 0) {
      setMsgErro("Selecione ao menos uma demanda para encaminhar.");
      return;
    }
    const payloads = demandasPendentes
      .filter((d) => selecionados.has(d.chave))
      .map((d) => montarPayload(d))
      .filter((p) => !!p.setorTecnicoDestinoId);

    setMsgErro(null);
    setMsgSucesso(null);
    startTransition(async () => {
      const res = await encaminharLoteDemandasCompiladasAction(payloads);
      if (res.erro) {
        setMsgErro(res.erro);
      } else {
        setMsgSucesso(
          `${res.totalEncaminhadas ?? payloads.length} demanda(s) compilada(s) encaminhada(s) aos respectivos Setores Técnicos!`,
        );
        setSelecionados(new Set());
      }
    });
  }

  function encaminharTodasPadrao() {
    const elegiveis = demandasPendentes.filter(
      (d) => !!(destinosEscolhidos[d.chave] || d.setorTecnicoPadraoId),
    );
    if (elegiveis.length === 0) {
      setMsgErro("Nenhuma demanda pendente com setor técnico definido.");
      return;
    }
    if (
      !confirm(
        `Confirmar o encaminhamento de TODAS as ${elegiveis.length} demandas compiladas pendentes para os Setores Técnicos selecionados?`,
      )
    ) {
      return;
    }
    const payloads = elegiveis.map((d) => montarPayload(d));
    setMsgErro(null);
    setMsgSucesso(null);
    startTransition(async () => {
      const res = await encaminharLoteDemandasCompiladasAction(payloads);
      if (res.erro) {
        setMsgErro(res.erro);
      } else {
        setMsgSucesso(
          `${res.totalEncaminhadas ?? payloads.length} demanda(s) encaminhada(s) aos respectivos Setores Técnicos sem duplicidade!`,
        );
        setSelecionados(new Set());
      }
    });
  }

  function redirecionarSetor(d: DemandaCompiladaEncaminhamento) {
    if (!d.consolidacaoId) return;
    const novoSetor = destinosEscolhidos[d.chave];
    if (!novoSetor || novoSetor === d.setorTecnicoAtualId) {
      setMsgErro("Escolha um Setor Técnico diferente do atual para redirecionar.");
      return;
    }
    setMsgErro(null);
    setMsgSucesso(null);
    startTransition(async () => {
      const res = await redirecionarConsolidacaoSetorAction(d.consolidacaoId!, novoSetor);
      if (res.erro) {
        setMsgErro(res.erro);
      } else {
        const nomeSetor = setoresTecnicos.find((s) => s.id === novoSetor)?.nome ?? "novo setor";
        setMsgSucesso(`Demanda "${d.tituloObjeto}" redirecionada para ${nomeSetor} (sem duplicidade).`);
      }
    });
  }

  function reverterEncaminhamento(d: DemandaCompiladaEncaminhamento) {
    if (!d.consolidacaoId) return;
    if (
      !confirm(
        `Retornar "${d.tituloObjeto}" para Pendentes de Encaminhamento (PROAD)?\n\nO Setor Técnico deixará de vê-la temporariamente até novo envio.\n\nIMPORTANTE: Todas as validações de duplicatas, exclusões justificadas, revisões do DFD, especificações técnicas e timeline já registradas pelo Setor Técnico serão 100% preservadas.`,
      )
    ) {
      return;
    }
    setMsgErro(null);
    setMsgSucesso(null);
    startTransition(async () => {
      const res = await reverterEncaminhamentoConsolidacaoAction(d.consolidacaoId!);
      if (res.erro) setMsgErro(res.erro);
      else setMsgSucesso(`Demanda "${d.tituloObjeto}" retornada para a fila de distribuição da PROAD.`);
    });
  }

  return (
    <div className="space-y-5">
      {/* Cards de Resumo */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-amber-700">
              Pendentes / Devolvidas
            </span>
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-200/80 text-amber-800 text-xs font-black">
              {demandasPendentes.length}
            </span>
          </div>
          <div className="mt-2 text-2xl font-black text-amber-900">
            {demandasPendentes.length} demandas
          </div>
          <p className="mt-1 text-xs text-amber-700 font-medium">
            {brl(valorTotalPendentes)}
            {totalDevolvidas > 0 ? ` • ${totalDevolvidas} devolvida(s) por setor` : ""}
          </p>
        </div>

        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-emerald-700">
              Encaminhadas aos Setores
            </span>
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-200/80 text-emerald-800 text-xs font-black">
              {demandasEncaminhadas.length}
            </span>
          </div>
          <div className="mt-2 text-2xl font-black text-emerald-900">
            {demandasEncaminhadas.length} demandas
          </div>
          <p className="mt-1 text-xs text-emerald-700 font-medium">
            {brl(valorTotalEncaminhadas)} • DFD Consolidado / ETP / Riscos
          </p>
        </div>

        <div className="rounded-2xl border border-blue-200 bg-blue-50/70 p-4 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-[#003366]">
              Setores Técnicos Ativos
            </span>
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-blue-200/80 text-[#003366] text-xs font-black">
              {setoresTecnicos.length}
            </span>
          </div>
          <div className="mt-2 text-2xl font-black text-[#003366]">
            {setoresTecnicos.length} Setores
          </div>
          <p className="mt-1 text-xs text-blue-700 font-medium">
            Isolamento estrito: cada setor vê apenas o que lhe foi encaminhado
          </p>
        </div>
      </div>

      {/* Alertas */}
      {msgSucesso && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
          <span>{msgSucesso}</span>
        </div>
      )}
      {msgErro && (
        <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-800">
          <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
          <span>{msgErro}</span>
        </div>
      )}

      {/* Abas */}
      <div className="flex border-b border-slate-200 space-x-2">
        <button
          type="button"
          onClick={() => {
            setAbaAtiva("pendentes");
            setSelecionados(new Set());
          }}
          className={`pb-3 px-4 text-sm font-bold border-b-2 transition flex items-center gap-2 ${
            abaAtiva === "pendentes"
              ? "border-[#003366] text-[#003366]"
              : "border-transparent text-slate-500 hover:text-slate-800"
          }`}
        >
          <span>1. Pendentes de Encaminhamento</span>
          <span className="rounded-full bg-amber-100 text-amber-800 text-[11px] px-2 py-0.5 font-bold">
            {demandasPendentes.length}
          </span>
          {totalDevolvidas > 0 && (
            <span className="rounded-full bg-red-100 text-red-700 text-[11px] px-2 py-0.5 font-bold">
              {totalDevolvidas} devolvida(s)
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => {
            setAbaAtiva("encaminhadas");
            setSelecionados(new Set());
          }}
          className={`pb-3 px-4 text-sm font-bold border-b-2 transition flex items-center gap-2 ${
            abaAtiva === "encaminhadas"
              ? "border-[#003366] text-[#003366]"
              : "border-transparent text-slate-500 hover:text-slate-800"
          }`}
        >
          <span>2. Já Encaminhadas aos Setores</span>
          <span className="rounded-full bg-emerald-100 text-emerald-800 text-[11px] px-2 py-0.5 font-bold">
            {demandasEncaminhadas.length}
          </span>
        </button>
      </div>

      {/* Barra de Ações e Filtros */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          {abaAtiva === "pendentes" && demandasPendentes.length > 0 && (
            <>
              <button
                type="button"
                disabled={isPending || selecionados.size === 0}
                onClick={encaminharSelecionadas}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#003366] px-3.5 py-2 text-xs font-bold text-white shadow-xs hover:bg-[#002244] disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
                <span>Encaminhar Selecionadas ({selecionados.size})</span>
              </button>
              <button
                type="button"
                disabled={isPending}
                onClick={encaminharTodasPadrao}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white shadow-xs hover:bg-emerald-700 disabled:opacity-50"
              >
                <ArrowRightLeft className="h-3.5 w-3.5" />
                <span>Encaminhar Todas aos Setores Definidos ({demandasPendentes.length})</span>
              </button>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder="Buscar demanda, categoria, ID PNCP..."
              className="w-60 rounded-xl border border-slate-200 bg-white py-1.5 pl-8 pr-3 text-xs focus:border-[#003366] focus:outline-none"
            />
          </div>

          <select
            value={filtroBloco}
            onChange={(e) => setFiltroBloco(e.target.value)}
            className="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
          >
            <option value="todos">Todos os Blocos</option>
            <option value="MATERIAIS_AGRUPADOS">Bloco I — Materiais</option>
            <option value="SERVICOS_AGRUPADOS">Bloco II — Serviços Agrupados</option>
            <option value="SERVICOS_E_OBRAS_POR_DEMANDA">Bloco III — Por Demanda</option>
          </select>

          <select
            value={filtroSetor}
            onChange={(e) => setFiltroSetor(e.target.value)}
            className="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
          >
            <option value="todos">Todos os Setores</option>
            {setoresTecnicos.map((s) => (
              <option key={s.id} value={s.id}>
                {s.nome}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Tabela */}
      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-xs">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
            <tr>
              {abaAtiva === "pendentes" && (
                <th className="w-9 px-3 py-3 text-center">
                  <input
                    type="checkbox"
                    checked={filtrados.length > 0 && selecionados.size === filtrados.length}
                    onChange={(e) => alternarTodos(e.target.checked)}
                  />
                </th>
              )}
              <th className="px-3 py-3">Demanda Compilada / Categoria</th>
              <th className="px-3 py-3">ID(s) PNCP</th>
              <th className="px-3 py-3">Itens / Valor</th>
              <th className="px-3 py-3">Setor Técnico Destino</th>
              <th className="px-3 py-3 text-right">Ações</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filtrados.length === 0 ? (
              <tr>
                <td
                  colSpan={abaAtiva === "pendentes" ? 6 : 5}
                  className="px-4 py-8 text-center text-sm text-slate-400"
                >
                  Nenhuma demanda encontrada com os filtros atuais.
                </td>
              </tr>
            ) : (
              filtrados.map((d) => {
                const devolvida = d.statusEncaminhamento === "DEVOLVIDO_PROAD";
                const destinoAtual = destinosEscolhidos[d.chave] ?? "";
                const mudouSetor =
                  abaAtiva === "encaminhadas" && destinoAtual && destinoAtual !== d.setorTecnicoAtualId;

                return (
                  <tr
                    key={d.chave}
                    className={devolvida ? "bg-red-50/40 hover:bg-red-50/70" : "hover:bg-slate-50/80"}
                  >
                    {abaAtiva === "pendentes" && (
                      <td className="px-3 py-3 text-center align-top">
                        <input
                          type="checkbox"
                          checked={selecionados.has(d.chave)}
                          onChange={(e) => alternarSelecao(d.chave, e.target.checked)}
                        />
                      </td>
                    )}
                    <td className="px-3 py-3 align-top">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-bold text-slate-900">{d.tituloObjeto}</span>
                        {d.renovacaoStatus === "CONFIRMADA_PRORROGACAO" && (
                          <span
                            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                              d.sgcStatusContrato && d.sgcStatusContrato !== "ATIVO"
                                ? "border-red-300 bg-red-100 text-red-900"
                                : "border-emerald-300 bg-emerald-100 text-emerald-900"
                            }`}
                          >
                            <RefreshCw className="h-3 w-3" />
                            {d.sgcStatusContrato && d.sgcStatusContrato !== "ATIVO"
                              ? `Alerta SGC (${d.sgcStatusContrato}) — CT ${d.sgcNumeroContrato || "SGC"}`
                              : `Resolvida — Renovação (${d.sgcNumeroContrato || "SGC"})`}
                          </span>
                        )}
                        {devolvida && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 border border-amber-300 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                            <CornerUpLeft className="h-3 w-3" />
                            Contestação de competência — {d.devolvidoPorSetorNome || "Setor Técnico"}
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                        <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-600">
                          <Layers className="h-3 w-3" />
                          {d.categoriaNome}
                        </span>
                        <span className="rounded bg-blue-50 px-1.5 py-0.5 font-medium text-[#003366]">
                          {BLOCO_LABEL[d.bloco]}
                        </span>
                        <span>Origem: {d.unidadeResumo}</span>
                      </div>
                      {devolvida && (d.devolucaoJustificativa || d.devolucaoSetorSugeridoNome) && (
                        <div className="mt-2 rounded-lg border border-amber-200 bg-white px-2.5 py-1.5 text-[11px] text-slate-800 space-y-1">
                          {d.devolucaoSetorSugeridoNome && (
                            <div>
                              <span className="rounded bg-blue-100 px-1.5 py-0.5 font-bold text-[#003366]">
                                Setor sugerido: {d.devolucaoSetorSugeridoNome}
                              </span>
                            </div>
                          )}
                          {d.devolucaoJustificativa && (
                            <div className="text-amber-950">
                              <strong>Justificativa do setor:</strong> {d.devolucaoJustificativa}
                            </div>
                          )}
                        </div>
                      )}
                      {!devolvida && d.motivoPendenciaEncaminhamento && (
                        <div className="mt-2 rounded-lg border border-indigo-200 bg-indigo-50/70 px-2.5 py-1.5 text-[11px] text-indigo-950">
                          <strong>🔄 Revisão PROAD:</strong> {d.motivoPendenciaEncaminhamento}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-3 align-top">
                      {d.codigosPncp.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {d.codigosPncp.map((cod) => (
                            <span
                              key={cod}
                              className="rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-emerald-800 border border-emerald-200"
                            >
                              {cod}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="text-[11px] font-medium text-amber-700">Sem ID PNCP</span>
                      )}
                    </td>
                    <td className="px-3 py-3 align-top whitespace-nowrap">
                      <div className="font-bold text-slate-900">{brl(d.valorTotal)}</div>
                      <div className="text-[11px] text-slate-500">
                        {d.qtdItens} item(ns) • {d.qtdDfds} DFD(s)
                      </div>
                      {(d.sgcNumeroContrato || (d.execucaoValorAtestado ?? 0) > 0) && (
                        <div className="mt-1.5 w-36">
                          <BarraExecucaoSgc
                            dados={{
                              valorPlanejado: d.valorTotal,
                              valorAtestado: d.execucaoValorAtestado ?? 0,
                              valorEmAteste: d.execucaoValorEmAteste ?? 0,
                              valorPago: d.execucaoValorPago ?? 0,
                              qtdMedicoes: d.execucaoQtdMedicoes ?? 0,
                              qtdEntregas: d.execucaoQtdEntregas ?? 0,
                              ultimaNf: d.execucaoUltimaNf ?? null,
                              sgcNumeroContrato: d.sgcNumeroContrato ?? null,
                              sgcStatusContrato: d.sgcStatusContrato ?? null,
                            }}
                            compacto
                          />
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-3 align-top">
                      <select
                        value={destinoAtual}
                        disabled={isPending}
                        onChange={(e) =>
                          setDestinosEscolhidos((prev) => ({
                            ...prev,
                            [d.chave]: e.target.value,
                          }))
                        }
                        className="w-52 rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800"
                      >
                        <option value="">Selecione o setor...</option>
                        {setoresTecnicos.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.nome}
                            {s.id === d.setorTecnicoPadraoId ? " (Padrão)" : ""}
                          </option>
                        ))}
                      </select>
                      <p className="mt-1 text-[10px] text-slate-500">
                        {abaAtiva === "pendentes"
                          ? `Padrão da categoria: ${d.setorTecnicoPadraoNome}`
                          : `Atual no setor: ${d.setorTecnicoAtualNome ?? "—"}`}
                      </p>
                    </td>
                    <td className="px-3 py-3 align-top text-right">
                      <div className="flex flex-col items-end gap-1.5">
                        {abaAtiva === "pendentes" ? (
                          <div className="flex flex-col items-end gap-1.5">
                            <button
                              type="button"
                              disabled={isPending || !destinoAtual}
                              onClick={() => encaminharIndividual(d)}
                              className="inline-flex items-center gap-1 rounded-xl bg-[#003366] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#002244] disabled:opacity-50"
                            >
                              <Send className="h-3 w-3" />
                              <span>
                                {devolvida
                                  ? d.devolucaoSetorSugeridoId &&
                                    destinoAtual === d.devolucaoSetorSugeridoId
                                    ? "Corroborar e Redirecionar"
                                    : "Redirecionar Setor"
                                  : "Encaminhar"}
                              </span>
                            </button>
                            {devolvida && d.consolidacaoId && (
                              <button
                                type="button"
                                disabled={isPending}
                                onClick={() => {
                                  setIndeferindo(d);
                                  setParecerIndeferimento(
                                    `Análise PROAD: mantida sob competência técnica de ${d.devolvidoPorSetorNome || d.setorTecnicoAtualNome || "este setor"}.`,
                                  );
                                }}
                                className="inline-flex items-center gap-1 rounded-xl border border-red-200 bg-red-50 px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
                              >
                                Rejeitar e Manter em{" "}
                                {d.devolvidoPorSetorNome || d.setorTecnicoAtualNome || "Origem"}
                              </button>
                            )}
                          </div>
                        ) : (
                          <>
                            <div className="flex items-center gap-1.5">
                              {mudouSetor && (
                                <button
                                  type="button"
                                  disabled={isPending}
                                  onClick={() => redirecionarSetor(d)}
                                  className="inline-flex items-center gap-1 rounded-xl bg-amber-600 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-amber-700 disabled:opacity-50"
                                >
                                  <ArrowRightLeft className="h-3 w-3" />
                                  <span>Redirecionar</span>
                                </button>
                              )}
                              {!d.bloqueadoReversao && d.consolidacaoId && (
                                <button
                                  type="button"
                                  disabled={isPending}
                                  onClick={() => reverterEncaminhamento(d)}
                                  className="inline-flex items-center gap-1 rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                                >
                                  <RotateCcw className="h-3 w-3" />
                                  <span>Reverter</span>
                                </button>
                              )}
                            </div>
                            {d.consolidacaoId && (
                              <Link
                                href={`/consolidacao/${d.categoriaId}`}
                                className="text-[11px] font-medium text-[#003366] underline hover:text-[#002244]"
                              >
                                Abrir consolidação
                              </Link>
                            )}
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
      {/* Modal PROAD: Rejeitar / Indeferir Contestação de Competência */}
      {indeferindo && indeferindo.consolidacaoId && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isPending) setIndeferindo(null);
          }}
        >
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl space-y-3">
            <h3 className="text-sm font-bold text-slate-900">
              Rejeitar Contestação e Manter em{" "}
              {indeferindo.devolvidoPorSetorNome || indeferindo.setorTecnicoAtualNome}
            </h3>
            <p className="text-xs text-slate-600">
              Demanda: <strong>{indeferindo.tituloObjeto}</strong> ({indeferindo.categoriaNome}). A
              demanda voltará à fila do setor técnico original exibindo o parecer abaixo.
            </p>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Parecer da PROAD (obrigatório) *
              </label>
              <textarea
                rows={3}
                value={parecerIndeferimento}
                onChange={(e) => setParecerIndeferimento(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={isPending}
                onClick={() => setIndeferindo(null)}
                className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={isPending || parecerIndeferimento.trim().length < 5}
                onClick={() => {
                  const id = indeferindo.consolidacaoId!;
                  const parecer = parecerIndeferimento;
                  setMsgErro(null);
                  setMsgSucesso(null);
                  startTransition(async () => {
                    const res = await indeferirContestacaoCompetenciaAction(id, parecer);
                    if (res.erro) {
                      setMsgErro(res.erro);
                    } else {
                      setIndeferindo(null);
                      setParecerIndeferimento("");
                      setMsgSucesso(
                        `Contestação rejeitada: demanda mantida em ${indeferindo.devolvidoPorSetorNome || indeferindo.setorTecnicoAtualNome} com parecer da PROAD.`,
                      );
                    }
                  });
                }}
                className="rounded-xl bg-red-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-red-700 disabled:opacity-50"
              >
                {isPending ? "Salvando..." : "Confirmar e Manter no Setor"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
