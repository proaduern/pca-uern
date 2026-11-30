"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { adminExcluirDfdAction } from "@/lib/actions/dfd";
import { brl } from "@/lib/formato";
import BotaoExcluir from "../BotaoExcluir";
import DesfazerAprovacaoBotao from "./DesfazerAprovacaoBotao";

export interface DemandaLinha {
  id: string;
  ano: number;
  numero: number;
  unidadeNome: string;
  descricaoSumaria: string;
  tipificacaoNome: string;
  prioridadeFrase: string;
  qtdItens: number;
  valorTotal: number;
  status: string;
  statusLabel: string;
  createdAtIso: string;
}

type OrdenacaoDemandas =
  | "RECENTES"
  | "ANTIGOS"
  | "UNIDADE_ASC"
  | "UNIDADE_DESC"
  | "DESCRICAO_ASC"
  | "DESCRICAO_DESC"
  | "TIPIFICACAO_ASC"
  | "PRIORIDADE_ASC"
  | "ITENS_DESC"
  | "ITENS_ASC"
  | "VALOR_DESC"
  | "VALOR_ASC";

export default function DemandasTabelaClient({
  demandas,
}: {
  demandas: DemandaLinha[];
}) {
  const [busca, setBusca] = useState("");
  const [filtroUnidade, setFiltroUnidade] = useState("");
  const [filtroStatus, setFiltroStatus] = useState("");
  const [filtroTipificacao, setFiltroTipificacao] = useState("");
  const [ordenacao, setOrdenacao] = useState<OrdenacaoDemandas>("RECENTES");

  const unidadesOpcoes = useMemo(
    () =>
      [...new Set(demandas.map((d) => d.unidadeNome))].sort((a, b) =>
        a.localeCompare(b, "pt-BR"),
      ),
    [demandas],
  );

  const tipificacoesOpcoes = useMemo(
    () =>
      [...new Set(demandas.map((d) => d.tipificacaoNome).filter((t) => t !== "—"))].sort((a, b) =>
        a.localeCompare(b, "pt-BR"),
      ),
    [demandas],
  );

  const filtradas = useMemo(() => {
    const q = busca.trim().toLowerCase();
    const lista = demandas.filter((d) => {
      if (filtroUnidade && d.unidadeNome !== filtroUnidade) return false;
      if (filtroStatus && d.status !== filtroStatus) return false;
      if (filtroTipificacao && d.tipificacaoNome !== filtroTipificacao) return false;
      if (q) {
        const numFormatado = `${String(d.numero).padStart(4, "0")}/${d.ano}`;
        const bate =
          d.unidadeNome.toLowerCase().includes(q) ||
          d.descricaoSumaria.toLowerCase().includes(q) ||
          d.tipificacaoNome.toLowerCase().includes(q) ||
          d.prioridadeFrase.toLowerCase().includes(q) ||
          d.statusLabel.toLowerCase().includes(q) ||
          numFormatado.includes(q);
        if (!bate) return false;
      }
      return true;
    });

    return [...lista].sort((a, b) => {
      switch (ordenacao) {
        case "ANTIGOS":
          return a.createdAtIso.localeCompare(b.createdAtIso);
        case "UNIDADE_ASC":
          return (
            a.unidadeNome.localeCompare(b.unidadeNome, "pt-BR") ||
            a.descricaoSumaria.localeCompare(b.descricaoSumaria, "pt-BR")
          );
        case "UNIDADE_DESC":
          return b.unidadeNome.localeCompare(a.unidadeNome, "pt-BR");
        case "DESCRICAO_ASC":
          return a.descricaoSumaria.localeCompare(b.descricaoSumaria, "pt-BR");
        case "DESCRICAO_DESC":
          return b.descricaoSumaria.localeCompare(a.descricaoSumaria, "pt-BR");
        case "TIPIFICACAO_ASC":
          return a.tipificacaoNome.localeCompare(b.tipificacaoNome, "pt-BR");
        case "PRIORIDADE_ASC":
          return a.prioridadeFrase.localeCompare(b.prioridadeFrase, "pt-BR");
        case "ITENS_DESC":
          return b.qtdItens - a.qtdItens;
        case "ITENS_ASC":
          return a.qtdItens - b.qtdItens;
        case "VALOR_DESC":
          return b.valorTotal - a.valorTotal;
        case "VALOR_ASC":
          return a.valorTotal - b.valorTotal;
        case "RECENTES":
        default:
          return b.createdAtIso.localeCompare(a.createdAtIso);
      }
    });
  }, [demandas, busca, filtroUnidade, filtroStatus, filtroTipificacao, ordenacao]);

  const somaFiltradas = useMemo(
    () => filtradas.reduce((acc, d) => acc + d.valorTotal, 0),
    [filtradas],
  );

  function alternarColuna(asc: OrdenacaoDemandas, desc: OrdenacaoDemandas) {
    setOrdenacao((atual) => (atual === asc ? desc : asc));
  }

  return (
    <div className="space-y-3">
      {/* Barra de Pesquisa, Filtros e Ordenação */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs space-y-3">
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
          <div className="lg:col-span-2">
            <label className="mb-1 block text-[11px] font-semibold text-slate-600">
              Pesquisar demanda
            </label>
            <input
              type="search"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder="Buscar por unidade, nº DFD, descrição sumária, tipificação ou prioridade..."
              className="w-full rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
            />
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-semibold text-slate-600">
              Unidade Demandante
            </label>
            <select
              value={filtroUnidade}
              onChange={(e) => setFiltroUnidade(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-2.5 py-1.5 text-xs"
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
              Status / Tipificação
            </label>
            <div className="flex gap-1.5">
              <select
                value={filtroStatus}
                onChange={(e) => setFiltroStatus(e.target.value)}
                className="w-1/2 rounded-xl border border-slate-300 px-2 py-1.5 text-xs"
              >
                <option value="">Status: Todos</option>
                <option value="AGUARDANDO_APROVACAO">Aguardando aprovação</option>
                <option value="APROVADO">Aprovado</option>
                <option value="RASCUNHO">Rascunho</option>
                <option value="REPROVADO">Reprovado</option>
              </select>
              <select
                value={filtroTipificacao}
                onChange={(e) => setFiltroTipificacao(e.target.value)}
                className="w-1/2 rounded-xl border border-slate-300 px-2 py-1.5 text-xs"
              >
                <option value="">Tipificação: Todas</option>
                {tipificacoesOpcoes.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-semibold text-slate-600">
              Ordenar por
            </label>
            <select
              value={ordenacao}
              onChange={(e) => setOrdenacao(e.target.value as OrdenacaoDemandas)}
              className="w-full rounded-xl border border-slate-300 px-2.5 py-1.5 text-xs"
            >
              <option value="RECENTES">Data de criação (Mais recentes)</option>
              <option value="ANTIGOS">Data de criação (Mais antigos)</option>
              <option value="UNIDADE_ASC">Unidade (A → Z)</option>
              <option value="UNIDADE_DESC">Unidade (Z → A)</option>
              <option value="DESCRICAO_ASC">Descrição Sumária (A → Z)</option>
              <option value="DESCRICAO_DESC">Descrição Sumária (Z → A)</option>
              <option value="TIPIFICACAO_ASC">Tipificação (A → Z)</option>
              <option value="PRIORIDADE_ASC">Prioridade (A → Z)</option>
              <option value="VALOR_DESC">Valor Total (Maior → Menor)</option>
              <option value="VALOR_ASC">Valor Total (Menor → Maior)</option>
              <option value="ITENS_DESC">Qtd. de Itens (Maior → Menor)</option>
              <option value="ITENS_ASC">Qtd. de Itens (Menor → Maior)</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-slate-500">
          <div>
            Exibindo <strong>{filtradas.length}</strong> de <strong>{demandas.length}</strong>{" "}
            demandas
            {(busca || filtroUnidade || filtroStatus || filtroTipificacao) && (
              <button
                type="button"
                onClick={() => {
                  setBusca("");
                  setFiltroUnidade("");
                  setFiltroStatus("");
                  setFiltroTipificacao("");
                }}
                className="ml-2 text-[#003366] underline"
              >
                Limpar filtros
              </button>
            )}
          </div>
          <div>
            Soma das demandas filtradas:{" "}
            <strong className="text-slate-900">{brl(somaFiltradas)}</strong>
          </div>
        </div>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-slate-100 bg-white shadow-sm">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-slate-500">
            <tr>
              <th
                onClick={() => alternarColuna("UNIDADE_ASC", "UNIDADE_DESC")}
                className="cursor-pointer px-4 py-2 font-medium hover:text-slate-900"
              >
                Unidade ↕
              </th>
              <th
                onClick={() => alternarColuna("DESCRICAO_ASC", "DESCRICAO_DESC")}
                className="cursor-pointer px-4 py-2 font-medium hover:text-slate-900"
              >
                Descrição Sumária ↕
              </th>
              <th
                onClick={() => setOrdenacao("TIPIFICACAO_ASC")}
                className="cursor-pointer px-4 py-2 font-medium hover:text-slate-900"
              >
                Tipificação ↕
              </th>
              <th
                onClick={() => setOrdenacao("PRIORIDADE_ASC")}
                className="cursor-pointer px-4 py-2 font-medium hover:text-slate-900"
              >
                Prioridade ↕
              </th>
              <th
                onClick={() => alternarColuna("ITENS_DESC", "ITENS_ASC")}
                className="cursor-pointer px-4 py-2 font-medium hover:text-slate-900 whitespace-nowrap"
              >
                Itens ↕
              </th>
              <th
                onClick={() => alternarColuna("VALOR_DESC", "VALOR_ASC")}
                className="cursor-pointer px-4 py-2 font-medium hover:text-slate-900 whitespace-nowrap"
              >
                Valor Total ↕
              </th>
              <th className="px-4 py-2 font-medium">Status</th>
              <th className="px-4 py-2 font-medium">Ações</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filtradas.map((d) => (
              <tr key={d.id} className="hover:bg-slate-50/70">
                <td className="px-4 py-2 text-slate-600">{d.unidadeNome}</td>
                <td className="px-4 py-2 text-slate-900">
                  {d.descricaoSumaria || <span className="text-slate-400">(sem descrição)</span>}
                </td>
                <td className="px-4 py-2 text-slate-600">{d.tipificacaoNome}</td>
                <td className="px-4 py-2 text-slate-600">{d.prioridadeFrase}</td>
                <td className="px-4 py-2 text-slate-600">{d.qtdItens}</td>
                <td className="px-4 py-2 text-slate-600 whitespace-nowrap">{brl(d.valorTotal)}</td>
                <td className="px-4 py-2 whitespace-nowrap">
                  <span className="rounded-full bg-slate-100 px-2 py-1 text-xs text-slate-700">
                    {d.statusLabel}
                  </span>
                </td>
                <td className="px-4 py-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link href={`/dfd/${d.id}`} className="text-xs text-slate-700 underline">
                      Ver / Editar
                    </Link>
                    {d.status === "APROVADO" && <DesfazerAprovacaoBotao dfdId={d.id} />}
                    <BotaoExcluir
                      action={adminExcluirDfdAction}
                      id={d.id}
                      confirmMessage="Excluir este DFD permanentemente?"
                    />
                  </div>
                </td>
              </tr>
            ))}
            {filtradas.length === 0 && (
              <tr>
                <td colSpan={8} className="px-4 py-6 text-center text-slate-400">
                  Nenhuma demanda encontrada para os filtros selecionados.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
