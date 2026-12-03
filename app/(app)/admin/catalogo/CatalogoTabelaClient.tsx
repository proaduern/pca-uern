"use client";

import { useMemo, useState, useTransition } from "react";
import {
  converterTipoBemCategoriaCatalogoAction,
  excluirItemCatalogoAction,
} from "@/lib/actions/admin";
import { brl } from "@/lib/formato";
import BotaoExcluir from "../BotaoExcluir";
import RestricaoItemForm from "./RestricaoItemForm";
import EditarItemCatalogoForm from "./EditarItemCatalogoForm";
import LiberarItemCotaGeralOPToggle from "./LiberarItemCotaGeralOPToggle";
import MesclarItemCatalogoForm from "./MesclarItemCatalogoForm";

export interface ItemCatalogoLinha {
  id: string;
  categoriaId: string;
  categoriaNome: string;
  item: string;
  descricaoTecnica?: string | null;
  valor: number;
  tipoBem: "CONSUMO" | "PERMANENTE";
  liberadoCotaGeralParaOP: boolean;
  restricaoModo: "TODAS" | "SOMENTE" | "EXCETO" | "HERDA";
  unidadesRestritasIds: string[];
  usoDfdCount: number;
}

type OrdenacaoCatalogo =
  | "CATEGORIA_ASC"
  | "ITEM_ASC"
  | "ITEM_DESC"
  | "VALOR_DESC"
  | "VALOR_ASC"
  | "TIPO_CONSUMO"
  | "TIPO_PERMANENTE"
  | "USO_DESC"
  | "USO_ASC";

export default function CatalogoTabelaClient({
  itens,
  categorias,
  unidades,
}: {
  itens: ItemCatalogoLinha[];
  categorias: { id: string; nome: string }[];
  unidades: { id: string; nome: string }[];
}) {
  const [busca, setBusca] = useState("");
  const [filtroCategoriaId, setFiltroCategoriaId] = useState("");
  const [filtroTipoBem, setFiltroTipoBem] = useState<"" | "PERMANENTE" | "CONSUMO">("");
  const [filtroUso, setFiltroUso] = useState<"" | "EM_USO" | "SEM_USO">("");
  const [ordenacao, setOrdenacao] = useState<OrdenacaoCatalogo>("CATEGORIA_ASC");
  const [isPendingLote, startTransitionLote] = useTransition();
  const [msgLote, setMsgLote] = useState<string | null>(null);

  const resumoItens = useMemo(
    () =>
      itens.map((it) => ({
        id: it.id,
        categoriaId: it.categoriaId,
        categoriaNome: it.categoriaNome,
        item: it.item,
        valor: it.valor,
        tipoBem: it.tipoBem,
        usoDfdCount: it.usoDfdCount,
      })),
    [itens],
  );

  const filtrados = useMemo(() => {
    const q = busca.trim().toLowerCase();
    const lista = itens.filter((it) => {
      if (filtroCategoriaId && it.categoriaId !== filtroCategoriaId) return false;
      if (filtroTipoBem && it.tipoBem !== filtroTipoBem) return false;
      if (filtroUso === "EM_USO" && it.usoDfdCount === 0) return false;
      if (filtroUso === "SEM_USO" && it.usoDfdCount > 0) return false;
      if (q && !it.item.toLowerCase().includes(q) && !it.categoriaNome.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });

    return [...lista].sort((a, b) => {
      switch (ordenacao) {
        case "ITEM_ASC":
          return a.item.localeCompare(b.item, "pt-BR");
        case "ITEM_DESC":
          return b.item.localeCompare(a.item, "pt-BR");
        case "VALOR_DESC":
          return b.valor - a.valor;
        case "VALOR_ASC":
          return a.valor - b.valor;
        case "TIPO_CONSUMO":
          return a.tipoBem === b.tipoBem
            ? a.item.localeCompare(b.item, "pt-BR")
            : a.tipoBem === "CONSUMO"
              ? -1
              : 1;
        case "TIPO_PERMANENTE":
          return a.tipoBem === b.tipoBem
            ? a.item.localeCompare(b.item, "pt-BR")
            : a.tipoBem === "PERMANENTE"
              ? -1
              : 1;
        case "USO_DESC":
          return b.usoDfdCount - a.usoDfdCount || a.item.localeCompare(b.item, "pt-BR");
        case "USO_ASC":
          return a.usoDfdCount - b.usoDfdCount || a.item.localeCompare(b.item, "pt-BR");
        case "CATEGORIA_ASC":
        default: {
          const cDiff = a.categoriaNome.localeCompare(b.categoriaNome, "pt-BR");
          return cDiff !== 0 ? cDiff : a.item.localeCompare(b.item, "pt-BR");
        }
      }
    });
  }, [itens, busca, filtroCategoriaId, filtroTipoBem, filtroUso, ordenacao]);

  const categoriaSelecionada = categorias.find((c) => c.id === filtroCategoriaId);
  const qtdConsumoNaCategoriaSelecionada = useMemo(() => {
    if (!filtroCategoriaId) return 0;
    return itens.filter((i) => i.categoriaId === filtroCategoriaId && i.tipoBem === "CONSUMO")
      .length;
  }, [itens, filtroCategoriaId]);

  function alternarOrdenacaoColuna(alvoAsc: OrdenacaoCatalogo, alvoDesc: OrdenacaoCatalogo) {
    setOrdenacao((atual) => (atual === alvoAsc ? alvoDesc : alvoAsc));
  }

  return (
    <div className="space-y-3">
      {/* Barra de Pesquisa, Filtros e Ordenação */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs space-y-3">
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
          <div className="lg:col-span-2">
            <label className="mb-1 block text-[11px] font-semibold text-slate-600">
              Pesquisar item ou categoria
            </label>
            <input
              type="search"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder="Digite parte do nome do item (ex.: cadeira, mesa, armário, poltrona)..."
              className="w-full rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
            />
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-semibold text-slate-600">
              Filtrar por Categoria
            </label>
            <select
              value={filtroCategoriaId}
              onChange={(e) => {
                setFiltroCategoriaId(e.target.value);
                setMsgLote(null);
              }}
              className="w-full rounded-xl border border-slate-300 px-2.5 py-1.5 text-xs"
            >
              <option value="">Todas as categorias ({itens.length})</option>
              {categorias.map((c) => {
                const count = itens.filter((i) => i.categoriaId === c.id).length;
                return (
                  <option key={c.id} value={c.id}>
                    {c.nome} ({count})
                  </option>
                );
              })}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-semibold text-slate-600">
              Tipo de Bem / Uso em DFDs
            </label>
            <div className="flex gap-1.5">
              <select
                value={filtroTipoBem}
                onChange={(e) => setFiltroTipoBem(e.target.value as "" | "PERMANENTE" | "CONSUMO")}
                className="w-1/2 rounded-xl border border-slate-300 px-2 py-1.5 text-xs"
              >
                <option value="">Tipo: Todos</option>
                <option value="CONSUMO">Consumo</option>
                <option value="PERMANENTE">Permanente</option>
              </select>
              <select
                value={filtroUso}
                onChange={(e) => setFiltroUso(e.target.value as "" | "EM_USO" | "SEM_USO")}
                className="w-1/2 rounded-xl border border-slate-300 px-2 py-1.5 text-xs"
              >
                <option value="">Uso: Todos</option>
                <option value="EM_USO">Em uso (&gt;0)</option>
                <option value="SEM_USO">Sem uso (0)</option>
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-semibold text-slate-600">
              Ordenar por
            </label>
            <select
              value={ordenacao}
              onChange={(e) => setOrdenacao(e.target.value as OrdenacaoCatalogo)}
              className="w-full rounded-xl border border-slate-300 px-2.5 py-1.5 text-xs"
            >
              <option value="CATEGORIA_ASC">Categoria e Item (A → Z)</option>
              <option value="ITEM_ASC">Nome do Item (A → Z)</option>
              <option value="ITEM_DESC">Nome do Item (Z → A)</option>
              <option value="VALOR_DESC">Valor Unitário (Maior → Menor)</option>
              <option value="VALOR_ASC">Valor Unitário (Menor → Maior)</option>
              <option value="TIPO_CONSUMO">Tipo de Bem (Consumo primeiro)</option>
              <option value="TIPO_PERMANENTE">Tipo de Bem (Permanente primeiro)</option>
              <option value="USO_DESC">Uso em DFDs (Mais usados primeiro)</option>
              <option value="USO_ASC">Uso em DFDs (Sem uso primeiro)</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-slate-500">
          <div>
            Exibindo <strong>{filtrados.length}</strong> de <strong>{itens.length}</strong> itens do
            catálogo
            {(busca || filtroCategoriaId || filtroTipoBem || filtroUso) && (
              <button
                type="button"
                onClick={() => {
                  setBusca("");
                  setFiltroCategoriaId("");
                  setFiltroTipoBem("");
                  setFiltroUso("");
                  setMsgLote(null);
                }}
                className="ml-2 text-[#003366] underline"
              >
                Limpar filtros
              </button>
            )}
          </div>

          {categoriaSelecionada && qtdConsumoNaCategoriaSelecionada > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={isPendingLote}
                onClick={() => {
                  if (
                    !confirm(
                      `Converter todos os ${qtdConsumoNaCategoriaSelecionada} item(ns) marcados como "Consumo" na categoria "${categoriaSelecionada.nome}" para "Permanente" (atualizando também o tipo de bem nos DFDs vinculados)?`,
                    )
                  ) {
                    return;
                  }
                  setMsgLote(null);
                  startTransitionLote(async () => {
                    const res = await converterTipoBemCategoriaCatalogoAction(
                      categoriaSelecionada.id,
                      "PERMANENTE",
                    );
                    if (res.erro) setMsgLote(res.erro);
                    else
                      setMsgLote(
                        `Todos os itens de "${categoriaSelecionada.nome}" foram atualizados para Permanente.`,
                      );
                  });
                }}
                className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-60"
              >
                {isPendingLote
                  ? "Convertendo..."
                  : `Converter ${qtdConsumoNaCategoriaSelecionada} item(ns) "Consumo" de ${categoriaSelecionada.nome} para "Permanente"`}
              </button>
            </div>
          )}
        </div>
        {msgLote && <p className="text-xs font-medium text-emerald-700">{msgLote}</p>}
      </div>

      {/* Tabela do Catálogo */}
      <div className="overflow-x-auto rounded-2xl border border-slate-100 bg-white shadow-sm">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-slate-500">
            <tr>
              <th
                onClick={() => setOrdenacao("CATEGORIA_ASC")}
                className="cursor-pointer px-4 py-2 font-medium hover:text-slate-900"
              >
                Categoria ↕
              </th>
              <th
                onClick={() => alternarOrdenacaoColuna("ITEM_ASC", "ITEM_DESC")}
                className="cursor-pointer px-4 py-2 font-medium hover:text-slate-900"
              >
                Item ↕
              </th>
              <th
                onClick={() => alternarOrdenacaoColuna("VALOR_DESC", "VALOR_ASC")}
                className="cursor-pointer px-4 py-2 font-medium hover:text-slate-900 whitespace-nowrap"
              >
                Valor ↕
              </th>
              <th
                onClick={() => alternarOrdenacaoColuna("TIPO_CONSUMO", "TIPO_PERMANENTE")}
                className="cursor-pointer px-4 py-2 font-medium hover:text-slate-900"
              >
                Tipo ↕
              </th>
              <th
                onClick={() => alternarOrdenacaoColuna("USO_DESC", "USO_ASC")}
                className="cursor-pointer px-4 py-2 font-medium hover:text-slate-900 whitespace-nowrap"
              >
                Uso em DFDs ↕
              </th>
              <th className="px-4 py-2 font-medium">Cota Geral p/ unid. OP</th>
              <th className="px-4 py-2 font-medium">Visibilidade</th>
              <th className="px-4 py-2 font-medium">Ações</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filtrados.map((it) => (
              <tr key={it.id} className="hover:bg-slate-50/70">
                <td className="px-4 py-2 text-slate-600">{it.categoriaNome}</td>
                <td className="px-4 py-2 text-slate-900">
                  <div>{it.item}</div>
                  {it.descricaoTecnica && (
                    <details className="mt-1">
                      <summary className="cursor-pointer text-[11px] font-medium text-[#003366] hover:underline">
                        Ver especificação técnica cadastrada
                      </summary>
                      <p className="mt-1 whitespace-pre-wrap rounded-lg border border-slate-200 bg-slate-50 p-2 text-[11px] text-slate-600">
                        {it.descricaoTecnica}
                      </p>
                    </details>
                  )}
                </td>
                <td className="px-4 py-2 text-slate-600 whitespace-nowrap">{brl(it.valor)}</td>
                <td className="px-4 py-2">
                  <span
                    className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${
                      it.tipoBem === "CONSUMO"
                        ? "bg-amber-50 text-amber-800 border border-amber-200"
                        : "bg-slate-100 text-slate-700"
                    }`}
                  >
                    {it.tipoBem === "CONSUMO" ? "Consumo" : "Permanente"}
                  </span>
                </td>
                <td className="px-4 py-2 whitespace-nowrap">
                  {it.usoDfdCount > 0 ? (
                    <span className="inline-block rounded-full bg-blue-50 px-2 py-0.5 text-xs font-semibold text-[#003366]">
                      {it.usoDfdCount} {it.usoDfdCount === 1 ? "lançamento" : "lançamentos"}
                    </span>
                  ) : (
                    <span className="text-xs text-slate-400">0 DFDs</span>
                  )}
                </td>
                <td className="px-4 py-2">
                  <LiberarItemCotaGeralOPToggle
                    itemId={it.id}
                    valorInicial={it.liberadoCotaGeralParaOP}
                  />
                </td>
                <td className="px-4 py-2">
                  <RestricaoItemForm
                    itemId={it.id}
                    modoAtual={it.restricaoModo}
                    unidadesRestritasIds={it.unidadesRestritasIds}
                    unidades={unidades}
                  />
                </td>
                <td className="px-4 py-2 space-y-1">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <EditarItemCatalogoForm
                      item={{
                        id: it.id,
                        categoriaId: it.categoriaId,
                        item: it.item,
                        descricaoTecnica: it.descricaoTecnica ?? null,
                        valor: it.valor,
                        tipoBem: it.tipoBem,
                      }}
                      categorias={categorias}
                    />
                    <MesclarItemCatalogoForm
                      itemOrigem={{
                        id: it.id,
                        categoriaId: it.categoriaId,
                        categoriaNome: it.categoriaNome,
                        item: it.item,
                        valor: it.valor,
                        tipoBem: it.tipoBem,
                        usoDfdCount: it.usoDfdCount,
                      }}
                      todosItens={resumoItens}
                    />
                    {it.usoDfdCount === 0 ? (
                      <BotaoExcluir action={excluirItemCatalogoAction} id={it.id} />
                    ) : (
                      <span
                        className="cursor-not-allowed text-[11px] text-slate-400"
                        title="Item em uso em DFD(s): utilize 'Mesclar' para substituir antes de remover do catálogo."
                      >
                        Em uso
                      </span>
                    )}
                  </div>
                </td>
              </tr>
            ))}
            {filtrados.length === 0 && (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-slate-400">
                  Nenhum item de catálogo encontrado para os filtros aplicados.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
