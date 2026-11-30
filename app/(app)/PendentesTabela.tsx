"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { aprovarSelecionadosAction } from "@/lib/actions/admin";
import { adminAtualizarProcessoSeiDfdAction } from "@/lib/actions/dfd";
import { brl } from "@/lib/formato";
import AprovacaoAcoes from "./AprovacaoAcoes";

interface PendenteResumo {
  id: string;
  ano?: number;
  numero?: number;
  descricaoSumaria: string;
  unidadeNome: string;
  setorTecnicoNome?: string;
  setoresDetalhados?: { nome: string; qtdItens: number }[];
  processoSeiOrigem?: string | null;
  idSeiDfdOrigem?: string | null;
  prioridadeFrase: string;
  totalItens: number;
  totalValor: number;
  enviadoParaAprovacaoEm: Date | null;
}

type OrdenacaoPendentes =
  | "ENVIO_ASC"
  | "ENVIO_DESC"
  | "DFD_ASC"
  | "DFD_DESC"
  | "UNIDADE_ASC"
  | "UNIDADE_DESC"
  | "SETOR_ASC"
  | "SETOR_DESC"
  | "ITENS_DESC"
  | "ITENS_ASC"
  | "VALOR_DESC"
  | "VALOR_ASC";

export default function PendentesTabela({ pendentes }: { pendentes: PendenteResumo[] }) {
  const [selecionados, setSelecionados] = useState<Set<string>>(new Set());
  const [busca, setBusca] = useState("");
  const [filtroUnidade, setFiltroUnidade] = useState("");
  const [filtroSetor, setFiltroSetor] = useState("");
  const [ordenacao, setOrdenacao] = useState<OrdenacaoPendentes>("ENVIO_ASC");
  const [isPending, startTransition] = useTransition();
  const [erro, setErro] = useState<string | null>(null);

  const [editandoSei, setEditandoSei] = useState<{
    id: string;
    processoSeiOrigem: string;
    idSeiDfdOrigem: string;
    descricao: string;
  } | null>(null);
  const [salvandoSei, setSalvandoSei] = useState(false);
  const [erroSei, setErroSei] = useState<string | null>(null);

  const unidadesOpcoes = useMemo(
    () =>
      [...new Set(pendentes.map((p) => p.unidadeNome))].sort((a, b) =>
        a.localeCompare(b, "pt-BR"),
      ),
    [pendentes],
  );

  const setoresOpcoes = useMemo(() => {
    const s = new Set<string>();
    for (const p of pendentes) {
      if (p.setoresDetalhados && p.setoresDetalhados.length > 0) {
        for (const sd of p.setoresDetalhados) s.add(sd.nome);
      } else if (p.setorTecnicoNome && p.setorTecnicoNome !== "—") {
        s.add(p.setorTecnicoNome);
      }
    }
    return [...s].sort((a, b) => a.localeCompare(b, "pt-BR"));
  }, [pendentes]);

  const filtrados = useMemo(() => {
    const q = busca.trim().toLowerCase();
    const lista = pendentes.filter((p) => {
      if (filtroUnidade && p.unidadeNome !== filtroUnidade) return false;
      if (filtroSetor) {
        const temSetor =
          p.setorTecnicoNome === filtroSetor ||
          (p.setoresDetalhados ?? []).some((s) => s.nome === filtroSetor);
        if (!temSetor) return false;
      }
      if (q) {
        const numFmt =
          p.numero && p.ano ? `${String(p.numero).padStart(4, "0")}/${p.ano}` : "";
        const bate =
          p.descricaoSumaria.toLowerCase().includes(q) ||
          p.unidadeNome.toLowerCase().includes(q) ||
          (p.setorTecnicoNome ?? "").toLowerCase().includes(q) ||
          (p.processoSeiOrigem ?? "").toLowerCase().includes(q) ||
          (p.idSeiDfdOrigem ?? "").toLowerCase().includes(q) ||
          p.prioridadeFrase.toLowerCase().includes(q) ||
          numFmt.includes(q);
        if (!bate) return false;
      }
      return true;
    });

    return [...lista].sort((a, b) => {
      switch (ordenacao) {
        case "ENVIO_DESC": {
          const tA = a.enviadoParaAprovacaoEm ? new Date(a.enviadoParaAprovacaoEm).getTime() : 0;
          const tB = b.enviadoParaAprovacaoEm ? new Date(b.enviadoParaAprovacaoEm).getTime() : 0;
          return tB - tA;
        }
        case "DFD_ASC":
          return a.descricaoSumaria.localeCompare(b.descricaoSumaria, "pt-BR");
        case "DFD_DESC":
          return b.descricaoSumaria.localeCompare(a.descricaoSumaria, "pt-BR");
        case "UNIDADE_ASC":
          return (
            a.unidadeNome.localeCompare(b.unidadeNome, "pt-BR") ||
            a.descricaoSumaria.localeCompare(b.descricaoSumaria, "pt-BR")
          );
        case "UNIDADE_DESC":
          return b.unidadeNome.localeCompare(a.unidadeNome, "pt-BR");
        case "SETOR_ASC":
          return (a.setorTecnicoNome ?? "").localeCompare(b.setorTecnicoNome ?? "", "pt-BR");
        case "SETOR_DESC":
          return (b.setorTecnicoNome ?? "").localeCompare(a.setorTecnicoNome ?? "", "pt-BR");
        case "ITENS_DESC":
          return b.totalItens - a.totalItens;
        case "ITENS_ASC":
          return a.totalItens - b.totalItens;
        case "VALOR_DESC":
          return b.totalValor - a.totalValor;
        case "VALOR_ASC":
          return a.totalValor - b.totalValor;
        case "ENVIO_ASC":
        default: {
          const tA = a.enviadoParaAprovacaoEm ? new Date(a.enviadoParaAprovacaoEm).getTime() : 0;
          const tB = b.enviadoParaAprovacaoEm ? new Date(b.enviadoParaAprovacaoEm).getTime() : 0;
          return tA - tB;
        }
      }
    });
  }, [pendentes, busca, filtroUnidade, filtroSetor, ordenacao]);

  const somaFiltrados = useMemo(
    () => filtrados.reduce((acc, p) => acc + p.totalValor, 0),
    [filtrados],
  );

  function alternarColuna(asc: OrdenacaoPendentes, desc: OrdenacaoPendentes) {
    setOrdenacao((atual) => (atual === asc ? desc : asc));
  }

  function alternar(id: string, marcado: boolean) {
    setSelecionados((atual) => {
      const novo = new Set(atual);
      if (marcado) novo.add(id);
      else novo.delete(id);
      return novo;
    });
  }

  function alternarTodos(marcado: boolean) {
    setSelecionados(marcado ? new Set(filtrados.map((p) => p.id)) : new Set());
  }

  function aprovarLote() {
    if (selecionados.size === 0) {
      setErro("Selecione ao menos um DFD.");
      return;
    }
    if (!confirm(`Aprovar ${selecionados.size} DFD(s) selecionado(s) em lote?`)) return;
    setErro(null);
    startTransition(async () => {
      const resultado = await aprovarSelecionadosAction([...selecionados]);
      if (resultado.erro) {
        setErro(resultado.erro);
        return;
      }
      setSelecionados(new Set());
    });
  }

  return (
    <div className="space-y-3">
      {pendentes.length > 0 && (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs space-y-3">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
            <div className="lg:col-span-2">
              <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                Pesquisar DFD pendente
              </label>
              <input
                type="search"
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                placeholder="Buscar por nº DFD, descrição, unidade, setor técnico ou processo SEI..."
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                Unidade Demandante
              </label>
              <select
                value={filtroUnidade}
                onChange={(e) => setFiltroUnidade(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="">Todas as unidades ({unidadesOpcoes.length})</option>
                {unidadesOpcoes.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                Setor Técnico
              </label>
              <select
                value={filtroSetor}
                onChange={(e) => setFiltroSetor(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="">Todos os setores ({setoresOpcoes.length})</option>
                {setoresOpcoes.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                Ordenar por
              </label>
              <select
                value={ordenacao}
                onChange={(e) => setOrdenacao(e.target.value as OrdenacaoPendentes)}
                className="w-full rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="ENVIO_ASC">Data de envio (Mais antigos)</option>
                <option value="ENVIO_DESC">Data de envio (Mais recentes)</option>
                <option value="UNIDADE_ASC">Unidade Demandante (A → Z)</option>
                <option value="UNIDADE_DESC">Unidade Demandante (Z → A)</option>
                <option value="DFD_ASC">Descrição do DFD (A → Z)</option>
                <option value="DFD_DESC">Descrição do DFD (Z → A)</option>
                <option value="SETOR_ASC">Setor Técnico (A → Z)</option>
                <option value="SETOR_DESC">Setor Técnico (Z → A)</option>
                <option value="VALOR_DESC">Valor Total (Maior → Menor)</option>
                <option value="VALOR_ASC">Valor Total (Menor → Maior)</option>
                <option value="ITENS_DESC">Qtd. de Itens (Maior → Menor)</option>
                <option value="ITENS_ASC">Qtd. de Itens (Menor → Maior)</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-3">
              <button
                disabled={isPending}
                onClick={aprovarLote}
                className="rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-600 disabled:opacity-60"
              >
                Aprovar Selecionados em Lote ({selecionados.size})
              </button>
              {erro && <span className="text-xs text-red-600">{erro}</span>}
            </div>
            <div className="text-xs text-slate-500">
              Exibindo <strong>{filtrados.length}</strong> de <strong>{pendentes.length}</strong>{" "}
              pendentes • Total filtrado:{" "}
              <strong className="text-slate-900">{brl(somaFiltrados)}</strong>
              {(busca || filtroUnidade || filtroSetor) && (
                <button
                  type="button"
                  onClick={() => {
                    setBusca("");
                    setFiltroUnidade("");
                    setFiltroSetor("");
                  }}
                  className="ml-2 text-[#003366] underline"
                >
                  Limpar filtros
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      <div className="overflow-x-auto rounded-2xl border border-slate-100 bg-white shadow-sm">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-slate-500">
            <tr>
              <th className="px-3 py-2 font-medium">
                <input
                  type="checkbox"
                  checked={filtrados.length > 0 && filtrados.every((p) => selecionados.has(p.id))}
                  onChange={(e) => alternarTodos(e.target.checked)}
                />
              </th>
              <th
                onClick={() => alternarColuna("DFD_ASC", "DFD_DESC")}
                className="cursor-pointer px-3 py-2 font-medium hover:text-slate-900"
              >
                DFD / Categoria e Setores ↕
              </th>
              <th
                onClick={() => alternarColuna("UNIDADE_ASC", "UNIDADE_DESC")}
                className="cursor-pointer px-3 py-2 font-medium hover:text-slate-900"
              >
                Unidade Demandante ↕
              </th>
              <th
                onClick={() => alternarColuna("SETOR_ASC", "SETOR_DESC")}
                className="cursor-pointer px-3 py-2 font-medium hover:text-slate-900"
              >
                Setor Técnico ↕
              </th>
              <th className="px-3 py-2 font-medium">Processo SEI / DFD SEI</th>
              <th
                onClick={() => alternarColuna("ITENS_DESC", "ITENS_ASC")}
                className="cursor-pointer px-3 py-2 font-medium hover:text-slate-900 whitespace-nowrap"
              >
                Itens ↕
              </th>
              <th
                onClick={() => alternarColuna("VALOR_DESC", "VALOR_ASC")}
                className="cursor-pointer px-3 py-2 font-medium hover:text-slate-900 whitespace-nowrap"
              >
                Valor Total ↕
              </th>
              <th className="px-3 py-2 font-medium">Ações</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filtrados.map((d) => (
              <tr key={d.id} className="hover:bg-slate-50">
                <td className="px-3 py-2">
                  <input
                    type="checkbox"
                    checked={selecionados.has(d.id)}
                    onChange={(e) => alternar(d.id, e.target.checked)}
                  />
                </td>
                <td className="px-3 py-2 text-slate-900">
                  <Link href={`/dfd/${d.id}`} className="font-medium text-[#003366] hover:underline">
                    {d.numero && d.ano ? `DFD ${String(d.numero).padStart(4, "0")}/${d.ano} — ` : ""}
                    {d.descricaoSumaria}
                  </Link>
                  <div className="text-[11px] text-slate-500">Prioridade: {d.prioridadeFrase}</div>
                </td>
                <td className="px-3 py-2 font-medium text-slate-700">{d.unidadeNome}</td>
                <td className="px-3 py-2 text-xs text-slate-600">
                  {d.setoresDetalhados && d.setoresDetalhados.length > 1 ? (
                    <div className="space-y-1">
                      <span className="inline-block rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                        Múltiplos Setores ({d.setoresDetalhados.length})
                      </span>
                      <div className="flex flex-col gap-0.5">
                        {d.setoresDetalhados.map((s) => (
                          <span
                            key={s.nome}
                            className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-700"
                          >
                            <span>{s.nome}</span>
                            <span className="text-[10px] font-bold text-[#003366]">
                              ({s.qtdItens} {s.qtdItens === 1 ? "item" : "itens"})
                            </span>
                          </span>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <span>{d.setorTecnicoNome ?? "—"}</span>
                  )}
                </td>
                <td className="px-3 py-2 font-mono text-xs text-slate-600">
                  <div className="flex items-start justify-between gap-1">
                    <div>
                      {d.processoSeiOrigem && <div className="text-slate-800">{d.processoSeiOrigem}</div>}
                      {d.idSeiDfdOrigem && <div className="text-[10px] text-slate-500">DFD SEI: {d.idSeiDfdOrigem}</div>}
                      {!d.processoSeiOrigem && !d.idSeiDfdOrigem && <span className="text-slate-400">Não informado</span>}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setErroSei(null);
                        setEditandoSei({
                          id: d.id,
                          processoSeiOrigem: d.processoSeiOrigem ?? "",
                          idSeiDfdOrigem: d.idSeiDfdOrigem ?? "",
                          descricao: (d.numero && d.ano ? `DFD ${String(d.numero).padStart(4, "0")}/${d.ano} — ` : "") + d.descricaoSumaria,
                        });
                      }}
                      title="Editar Processo SEI e ID SEI do DFD"
                      className="rounded p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700 transition"
                    >
                      ✏️
                    </button>
                  </div>
                </td>
                <td className="px-3 py-2 text-slate-600">{d.totalItens}</td>
                <td className="px-3 py-2 font-medium text-slate-800">{brl(d.totalValor)}</td>
                <td className="px-3 py-2">
                  <AprovacaoAcoes dfdId={d.id} />
                </td>
              </tr>
            ))}
            {filtrados.length === 0 && (
              <tr>
                <td colSpan={8} className="px-4 py-6 text-center text-slate-400">
                  Nenhum DFD aguardando aprovação para os filtros selecionados.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {editandoSei && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl space-y-4">
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                Editar Processo SEI e ID SEI do DFD
              </h3>
              <p className="text-xs text-slate-500 line-clamp-2 mt-0.5">
                {editandoSei.descricao}
              </p>
            </div>

            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Processo SEI (Origem / Referência)
                </label>
                <input
                  type="text"
                  value={editandoSei.processoSeiOrigem}
                  onChange={(e) =>
                    setEditandoSei((ant) => ant && { ...ant, processoSeiOrigem: e.target.value })
                  }
                  placeholder="Ex.: 04410158.000182/2026-56"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  ID SEI do DFD (Origem / Referência)
                </label>
                <input
                  type="text"
                  value={editandoSei.idSeiDfdOrigem}
                  onChange={(e) =>
                    setEditandoSei((ant) => ant && { ...ant, idSeiDfdOrigem: e.target.value })
                  }
                  placeholder="Ex.: 40668368"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono"
                />
              </div>

              {erroSei && <p className="text-xs text-red-600">{erroSei}</p>}
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={salvandoSei}
                onClick={() => setEditandoSei(null)}
                className="rounded-xl px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={salvandoSei}
                onClick={async () => {
                  if (!editandoSei) return;
                  setSalvandoSei(true);
                  setErroSei(null);
                  try {
                    const res = await adminAtualizarProcessoSeiDfdAction(
                      editandoSei.id,
                      editandoSei.processoSeiOrigem,
                      editandoSei.idSeiDfdOrigem,
                    );
                    if (res.erro) {
                      setErroSei(res.erro);
                    } else {
                      const pIdx = pendentes.findIndex((p) => p.id === editandoSei.id);
                      if (pIdx >= 0) {
                        pendentes[pIdx].processoSeiOrigem = editandoSei.processoSeiOrigem.trim() || null;
                        pendentes[pIdx].idSeiDfdOrigem = editandoSei.idSeiDfdOrigem.trim() || null;
                      }
                      setEditandoSei(null);
                    }
                  } catch {
                    setErroSei("Erro ao salvar dados SEI.");
                  } finally {
                    setSalvandoSei(false);
                  }
                }}
                className="rounded-xl bg-[#003366] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#002244] disabled:opacity-50"
              >
                {salvandoSei ? "Salvando..." : "Salvar Alterações"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
