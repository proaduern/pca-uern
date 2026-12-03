"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { brl } from "@/lib/formato";
import { formatarQuantidade } from "@/lib/agrupar-itens-consolidacao";
import {
  editarEspecificacaoItemConsolidacaoAction,
  excluirItemTecnicoConsolidacaoAction,
  padronizarItemPeloCatalogoConsolidacaoAction,
  restaurarItemTecnicoConsolidacaoAction,
} from "@/lib/actions/consolidacao";
import {
  obterTimelineItemDfdAction,
  obterTimelineItemTecnicoAction,
} from "@/lib/actions/fase-item";
import type { EventoTimeline } from "@/lib/fase-item";

export interface ItemConsolidadoDetalhe {
  id: string;
  origem: "dfd" | "tecnico";
  nome: string;
  unidadeNome: string;
  dfdNumero?: string | null;
  categoriaNome: string;
  quantidade: number;
  valorUnit: number | null;
  valorTotal: number;
  itemSubstituidoNome?: string | null;
  totalAjustesHistorico: number;
  excluidoTecnicamente: boolean;
  exclusaoJustificativa?: string | null;
  exclusaoEm?: string | null;
}

export interface ItemAgrupadoPreview {
  nome: string;
  demandantesTexto: string;
  quantidade: number;
  valorUnit: number | null;
  valorTotal: number;
}

export interface CatalogoOpcaoItem {
  id: string;
  item: string;
  valor: number;
  tipoBem: "CONSUMO" | "PERMANENTE";
  categoriaId: string;
  categoriaNome: string;
}

export default function EditorItensConsolidacao({
  consolidacaoId,
  categoriaId,
  categoriaNome,
  podeEditar,
  motivoBloqueio,
  itensAtivos,
  itensExcluidos,
  itensAgrupados,
  catalogoOpcoes,
  tituloSecao = "Itens Consolidados & Padronização Técnica",
  abaInicial = "compilado",
}: {
  consolidacaoId: string;
  categoriaId: string;
  categoriaNome: string;
  podeEditar: boolean;
  motivoBloqueio?: string | null;
  itensAtivos: ItemConsolidadoDetalhe[];
  itensExcluidos: ItemConsolidadoDetalhe[];
  itensAgrupados: ItemAgrupadoPreview[];
  catalogoOpcoes: CatalogoOpcaoItem[];
  tituloSecao?: string;
  abaInicial?: "compilado" | "ajustes";
}) {
  const router = useRouter();
  const [aba, setAba] = useState<"compilado" | "ajustes">(abaInicial);
  const [isPending, startTransition] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  const [sucesso, setSucesso] = useState<string | null>(null);
  const [filtroItens, setFiltroItens] = useState("");
  const [mostrarExcluidos, setMostrarExcluidos] = useState(false);

  // Modal Catálogo
  const [modalCatalogoItem, setModalCatalogoItem] = useState<ItemConsolidadoDetalhe | null>(null);
  const [buscaCatalogo, setBuscaCatalogo] = useState("");
  const [apenasCategoriaAtual, setApenasCategoriaAtual] = useState(true);
  const [catalogoSelecionadoId, setCatalogoSelecionadoId] = useState("");
  const [justificativaCatalogo, setJustificativaCatalogo] = useState("");

  // Modal Editar / Unificar
  const [modalEditarItem, setModalEditarItem] = useState<ItemConsolidadoDetalhe | null>(null);
  const [novaDescricao, setNovaDescricao] = useState("");
  const [novaQuantidade, setNovaQuantidade] = useState("");
  const [unificadoDeOutro, setUnificadoDeOutro] = useState(false);
  const [justificativaEdicao, setJustificativaEdicao] = useState("");

  // Modal Excluir / Restaurar
  const [modalExcluirItem, setModalExcluirItem] = useState<ItemConsolidadoDetalhe | null>(null);
  const [justificativaExclusao, setJustificativaExclusao] = useState("");
  const [modalRestaurarItem, setModalRestaurarItem] = useState<ItemConsolidadoDetalhe | null>(null);
  const [justificativaRestauracao, setJustificativaRestauracao] = useState("");

  // Modal Timeline
  const [timelineAlvo, setTimelineAlvo] = useState<ItemConsolidadoDetalhe | null>(null);
  const [timelineEventos, setTimelineEventos] = useState<EventoTimeline[] | null>(null);
  const [timelineCarregando, setTimelineCarregando] = useState(false);

  const totalGeral = useMemo(
    () => itensAgrupados.reduce((s, it) => s + it.valorTotal, 0),
    [itensAgrupados],
  );

  // Detecta possíveis duplicidades da mesma unidade dentro desta consolidação
  const chavesDuplicadasUnidade = useMemo(() => {
    const contagem = new Map<string, number>();
    for (const it of itensAtivos) {
      const k = `${it.unidadeNome.toLowerCase()}||${it.nome.trim().toLowerCase()}`;
      contagem.set(k, (contagem.get(k) ?? 0) + 1);
    }
    return new Set([...contagem.entries()].filter(([, n]) => n > 1).map(([k]) => k));
  }, [itensAtivos]);

  const nomesDistintosAtivos = useMemo(() => {
    return Array.from(new Set(itensAtivos.map((it) => it.nome.trim()))).sort((a, b) =>
      a.localeCompare(b, "pt-BR"),
    );
  }, [itensAtivos]);

  const itensAtivosFiltrados = useMemo(() => {
    const q = filtroItens.trim().toLowerCase();
    if (!q) return itensAtivos;
    return itensAtivos.filter(
      (it) =>
        it.nome.toLowerCase().includes(q) ||
        it.unidadeNome.toLowerCase().includes(q) ||
        (it.dfdNumero ?? "").toLowerCase().includes(q),
    );
  }, [itensAtivos, filtroItens]);

  const opcoesCatalogoFiltradas = useMemo(() => {
    const q = buscaCatalogo.trim().toLowerCase();
    const base = apenasCategoriaAtual
      ? catalogoOpcoes.filter((c) => c.categoriaId === categoriaId)
      : catalogoOpcoes;
    const filtradas = q
      ? base.filter(
          (c) =>
            c.item.toLowerCase().includes(q) || c.categoriaNome.toLowerCase().includes(q),
        )
      : base;
    return filtradas.slice(0, 80);
  }, [catalogoOpcoes, apenasCategoriaAtual, categoriaId, buscaCatalogo]);

  const itemCatalogoSelecionado = useMemo(
    () => catalogoOpcoes.find((c) => c.id === catalogoSelecionadoId) ?? null,
    [catalogoOpcoes, catalogoSelecionadoId],
  );

  function executarAcao(fn: () => Promise<void>, msgSucesso: string, onDone?: () => void) {
    setErro(null);
    setSucesso(null);
    startTransition(async () => {
      try {
        await fn();
        setSucesso(msgSucesso);
        onDone?.();
        router.refresh();
      } catch (e) {
        setErro(e instanceof Error ? e.message : "Erro ao processar ajuste.");
      }
    });
  }

  async function abrirTimeline(item: ItemConsolidadoDetalhe) {
    setTimelineAlvo(item);
    setTimelineEventos(null);
    setTimelineCarregando(true);
    try {
      const eventos =
        item.origem === "dfd"
          ? await obterTimelineItemDfdAction(item.id)
          : await obterTimelineItemTecnicoAction(item.id);
      setTimelineEventos(eventos);
    } catch {
      setTimelineEventos([]);
    } finally {
      setTimelineCarregando(false);
    }
  }

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900">
            {tituloSecao} ({itensAgrupados.length} item(ns) compilado(s))
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Itens idênticos são agrupados automaticamente no DFD Consolidado, ETP e TR. Toda
            padronização, alteração ou retirada técnica exige justificativa e fica registrada na
            timeline do item.
          </p>
        </div>

        <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1 text-xs">
          <button
            type="button"
            onClick={() => setAba("compilado")}
            className={`rounded-lg px-3 py-1.5 font-semibold transition ${
              aba === "compilado"
                ? "bg-[#003366] text-white shadow-xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            Tabela Compilada ({itensAgrupados.length})
          </button>
          <button
            type="button"
            onClick={() => setAba("ajustes")}
            className={`rounded-lg px-3 py-1.5 font-semibold transition ${
              aba === "ajustes"
                ? "bg-[#003366] text-white shadow-xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            ✏️ Ajustar / Padronizar Itens ({itensAtivos.length})
          </button>
        </div>
      </div>

      {!podeEditar && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <strong>Edição bloqueada:</strong>{" "}
          {motivoBloqueio ||
            "O ETP desta demanda já foi finalizado. Alterações na lista de itens exigem atuação da PROAD (Admin)."}
        </div>
      )}

      {chavesDuplicadasUnidade.size > 0 && podeEditar && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
          <span>
            ⚠️ Foram detectados <strong>{chavesDuplicadasUnidade.size}</strong> caso(s) em que a
            mesma unidade demandou o mesmo item mais de uma vez. Revise na aba{" "}
            <strong>Ajustar / Padronizar Itens</strong>.
          </span>
          {aba !== "ajustes" && (
            <button
              type="button"
              onClick={() => setAba("ajustes")}
              className="rounded-lg bg-amber-700 px-2.5 py-1 font-semibold text-white hover:bg-amber-800"
            >
              Revisar agora
            </button>
          )}
        </div>
      )}

      {erro && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
          {erro}
        </div>
      )}
      {sucesso && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
          {sucesso}
        </div>
      )}

      {/* ABA 1: TABELA COMPILADA (COMO VAI PARA DFD CONSOLIDADO, ETP E TR) */}
      {aba === "compilado" && (
        <div className="space-y-3">
          {itensAgrupados.length === 0 ? (
            <p className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-6 text-center text-xs text-slate-500">
              Nenhum item ativo nesta demanda. Restaure um item na aba{" "}
              <strong>Ajustar / Padronizar Itens</strong> ou devolva a demanda à PROAD.
            </p>
          ) : (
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
          )}

          {itensExcluidos.length > 0 && (
            <p className="text-[11px] text-slate-500">
              Nota: há <strong>{itensExcluidos.length}</strong> item(ns) retirado(s) tecnicamente
              com justificativa (omitidos desta tabela e dos documentos, mas preservados no
              histórico da aba <em>Ajustar / Padronizar Itens</em> e na timeline).
            </p>
          )}
        </div>
      )}

      {/* ABA 2: AJUSTE TÉCNICO ITEM A ITEM POR DEMANDANTE */}
      {aba === "ajustes" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <input
              type="text"
              value={filtroItens}
              onChange={(e) => setFiltroItens(e.target.value)}
              placeholder="Filtrar por descrição do item, unidade demandante ou nº DFD..."
              className="w-full sm:w-96 rounded-xl border border-slate-300 px-3 py-1.5 text-xs focus:border-[#003366] focus:outline-none"
            />
            <span className="text-[11px] text-slate-500">
              Exibindo {itensAtivosFiltrados.length} de {itensAtivos.length} item(ns) ativo(s)
            </span>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase text-slate-500">
                <tr>
                  <th className="px-3 py-2">Item / Especificação</th>
                  <th className="px-3 py-2">Demandante</th>
                  <th className="px-3 py-2 text-right">Qtd.</th>
                  <th className="px-3 py-2 text-right">Valor Unit.</th>
                  <th className="px-3 py-2 text-right">Total</th>
                  <th className="px-3 py-2 text-right">Ações Técnicas</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {itensAtivosFiltrados.map((it) => {
                  const chaveDup = `${it.unidadeNome.toLowerCase()}||${it.nome.trim().toLowerCase()}`;
                  const possivelDup = chavesDuplicadasUnidade.has(chaveDup);

                  return (
                    <tr key={`${it.origem}:${it.id}`} className="hover:bg-slate-50/70">
                      <td className="px-3 py-2.5 align-top">
                        <div className="font-medium text-slate-900">{it.nome}</div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          {it.itemSubstituidoNome && it.itemSubstituidoNome !== it.nome && (
                            <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[10px] text-blue-800 border border-blue-200">
                              Original: {it.itemSubstituidoNome}
                            </span>
                          )}
                          {it.totalAjustesHistorico > 0 && (
                            <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-800 border border-indigo-200">
                              {it.totalAjustesHistorico} ajuste(s) na timeline
                            </span>
                          )}
                          {possivelDup && (
                            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900 border border-amber-300">
                              ⚠️ Possível duplicidade nesta unidade
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 align-top text-slate-700">
                        <div>{it.unidadeNome}</div>
                        {it.dfdNumero && (
                          <div className="text-[10px] text-slate-400">DFD nº {it.dfdNumero}</div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 align-top text-right font-semibold text-slate-800">
                        {formatarQuantidade(it.quantidade)}
                      </td>
                      <td className="px-3 py-2.5 align-top text-right text-slate-600">
                        {it.valorUnit != null ? brl(it.valorUnit) : "—"}
                      </td>
                      <td className="px-3 py-2.5 align-top text-right font-semibold text-slate-900">
                        {brl(it.valorTotal)}
                      </td>
                      <td className="px-3 py-2.5 align-top text-right">
                        <div className="flex flex-wrap justify-end gap-1">
                          {podeEditar && (
                            <>
                              <button
                                type="button"
                                disabled={isPending}
                                onClick={() => {
                                  setModalCatalogoItem(it);
                                  setBuscaCatalogo("");
                                  setApenasCategoriaAtual(true);
                                  setCatalogoSelecionadoId("");
                                  setJustificativaCatalogo("");
                                }}
                                className="rounded-lg border border-blue-200 bg-blue-50 px-2 py-1 text-[11px] font-semibold text-blue-800 hover:bg-blue-100 disabled:opacity-50"
                                title="Padronizar vinculando a um item do Catálogo (atualiza o valor unitário de referência)"
                              >
                                📚 Catálogo
                              </button>
                              <button
                                type="button"
                                disabled={isPending}
                                onClick={() => {
                                  setModalEditarItem(it);
                                  setNovaDescricao(it.nome);
                                  setNovaQuantidade(String(it.quantidade));
                                  setUnificadoDeOutro(false);
                                  setJustificativaEdicao("");
                                }}
                                className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                                title="Editar descrição/especificação, unificar com outro item ou ajustar quantidade"
                              >
                                ✏️ Editar
                              </button>
                              <button
                                type="button"
                                disabled={isPending}
                                onClick={() => {
                                  setModalExcluirItem(it);
                                  setJustificativaExclusao("");
                                }}
                                className="rounded-lg border border-red-200 bg-red-50 px-2 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
                                title="Retirar item da licitação mediante justificativa obrigatória"
                              >
                                🗑 Retirar
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => abrirTimeline(it)}
                            className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100"
                            title="Ver timeline completa de auditoria deste item"
                          >
                            🕒 Timeline
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Seção recolhível de Itens Retirados Tecnicamente */}
          {itensExcluidos.length > 0 && (
            <div className="rounded-xl border border-red-200 bg-red-50/40 p-3">
              <button
                type="button"
                onClick={() => setMostrarExcluidos((v) => !v)}
                className="flex w-full items-center justify-between text-left text-xs font-semibold text-red-900"
              >
                <span>
                  Itens retirados tecnicamente com justificativa ({itensExcluidos.length}) — não
                  entram no DFD Consolidado, ETP ou TR
                </span>
                <span className="text-[11px] underline">
                  {mostrarExcluidos ? "Ocultar" : "Mostrar"}
                </span>
              </button>

              {mostrarExcluidos && (
                <div className="mt-3 space-y-2">
                  {itensExcluidos.map((it) => (
                    <div
                      key={`${it.origem}:${it.id}`}
                      className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-red-200 bg-white p-2.5 text-xs"
                    >
                      <div className="space-y-0.5">
                        <div className="font-medium text-slate-700 line-through">{it.nome}</div>
                        <div className="text-[11px] text-slate-500">
                          Demandante: <strong>{it.unidadeNome}</strong> • Qtd.:{" "}
                          {formatarQuantidade(it.quantidade)} • Valor: {brl(it.valorTotal)}
                        </div>
                        {it.exclusaoJustificativa && (
                          <div className="text-[11px] text-red-800">
                            <strong>Justificativa da retirada:</strong> {it.exclusaoJustificativa}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => abrirTimeline(it)}
                          className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-100"
                        >
                          🕒 Timeline
                        </button>
                        {podeEditar && (
                          <button
                            type="button"
                            disabled={isPending}
                            onClick={() => {
                              setModalRestaurarItem(it);
                              setJustificativaRestauracao("");
                            }}
                            className="rounded-lg border border-emerald-300 bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
                          >
                            ↩ Restaurar
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* MODAL 1: PADRONIZAR PELO CATÁLOGO */}
      {modalCatalogoItem && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setModalCatalogoItem(null);
          }}
        >
          <div className="w-full max-w-2xl rounded-2xl bg-white p-5 shadow-xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                📚 Padronizar Item pelo Catálogo Institucional
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Demandante: <strong>{modalCatalogoItem.unidadeNome}</strong> • Item atual:{" "}
                <span className="font-medium text-slate-800">{modalCatalogoItem.nome}</span> (Qtd.:{" "}
                {formatarQuantidade(modalCatalogoItem.quantidade)})
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={buscaCatalogo}
                onChange={(e) => setBuscaCatalogo(e.target.value)}
                placeholder="Pesquisar item no catálogo por nome ou especificação..."
                className="flex-1 min-w-[220px] rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-[#003366] focus:outline-none"
              />
              <label className="flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={apenasCategoriaAtual}
                  onChange={(e) => setApenasCategoriaAtual(e.target.checked)}
                />
                Apenas categoria &ldquo;{categoriaNome}&rdquo;
              </label>
            </div>

            <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100">
              {opcoesCatalogoFiltradas.length === 0 ? (
                <p className="p-3 text-center text-xs text-slate-500">
                  Nenhum item encontrado no catálogo com esse filtro. Desmarque &ldquo;Apenas
                  categoria atual&rdquo; para buscar no catálogo completo.
                </p>
              ) : (
                opcoesCatalogoFiltradas.map((opt) => {
                  const selecionado = catalogoSelecionadoId === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setCatalogoSelecionadoId(opt.id)}
                      className={`w-full px-3 py-2 text-left text-xs transition flex items-start justify-between gap-2 ${
                        selecionado
                          ? "bg-blue-50 text-[#003366] font-semibold"
                          : "hover:bg-slate-50 text-slate-800"
                      }`}
                    >
                      <div>
                        <div>{opt.item}</div>
                        <div className="text-[10px] text-slate-400">
                          {opt.categoriaNome} • {opt.tipoBem === "CONSUMO" ? "Consumo" : "Permanente"}
                        </div>
                      </div>
                      <span className="shrink-0 font-mono text-[11px] font-semibold text-emerald-700">
                        {brl(opt.valor)}
                      </span>
                    </button>
                  );
                })
              )}
            </div>

            {itemCatalogoSelecionado && (
              <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-3 text-xs text-blue-950 space-y-1">
                <div>
                  <strong>Novo item padronizado:</strong> {itemCatalogoSelecionado.item}
                </div>
                <div>
                  <strong>Valor unitário de referência (atualizado automaticamente):</strong>{" "}
                  {modalCatalogoItem.valorUnit != null ? brl(modalCatalogoItem.valorUnit) : "—"} →{" "}
                  <strong>{brl(itemCatalogoSelecionado.valor)}</strong> (Novo total estimado:{" "}
                  {brl(itemCatalogoSelecionado.valor * modalCatalogoItem.quantidade)})
                </div>
              </div>
            )}

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Justificativa técnica (obrigatória — será gravada na timeline) *
              </label>
              <textarea
                rows={3}
                value={justificativaCatalogo}
                onChange={(e) => setJustificativaCatalogo(e.target.value)}
                placeholder="Ex.: Padronização da especificação para o item correspondente do catálogo institucional visando unificação no ETP/TR."
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-[#003366] focus:outline-none"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setModalCatalogoItem(null)}
                className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={
                  isPending || !catalogoSelecionadoId || justificativaCatalogo.trim().length < 5
                }
                onClick={() =>
                  executarAcao(
                    () =>
                      padronizarItemPeloCatalogoConsolidacaoAction({
                        consolidacaoId,
                        origem: modalCatalogoItem.origem,
                        itemId: modalCatalogoItem.id,
                        itemCatalogoId: catalogoSelecionadoId,
                        justificativa: justificativaCatalogo,
                      }),
                    "Item padronizado pelo catálogo e registrado na timeline!",
                    () => setModalCatalogoItem(null),
                  )
                }
                className="rounded-xl bg-[#003366] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#002244] disabled:opacity-50"
              >
                {isPending ? "Salvando..." : "Confirmar Padronização"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 2: EDITAR DESCRIÇÃO / UNIFICAR / AJUSTAR QUANTIDADE */}
      {modalEditarItem && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setModalEditarItem(null);
          }}
        >
          <div className="w-full max-w-xl rounded-2xl bg-white p-5 shadow-xl space-y-4">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                ✏️ Ajustar Especificação / Unificar Item
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Demandante: <strong>{modalEditarItem.unidadeNome}</strong>
                {modalEditarItem.dfdNumero ? ` (DFD nº ${modalEditarItem.dfdNumero})` : ""}
              </p>
            </div>

            {nomesDistintosAtivos.length > 1 && (
              <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-3 space-y-1.5">
                <label className="block text-[11px] font-semibold text-indigo-950">
                  Atalho de unificação: adotar a descrição exata de outro item desta demanda
                </label>
                <select
                  defaultValue=""
                  onChange={(e) => {
                    if (e.target.value) {
                      setNovaDescricao(e.target.value);
                      setUnificadoDeOutro(true);
                    }
                  }}
                  className="w-full rounded-lg border border-indigo-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                >
                  <option value="">— Selecionar outro item desta demanda para unificar —</option>
                  {nomesDistintosAtivos
                    .filter((n) => n !== modalEditarItem.nome.trim())
                    .map((nome) => (
                      <option key={nome} value={nome}>
                        {nome}
                      </option>
                    ))}
                </select>
                <p className="text-[10px] text-indigo-800">
                  Ao adotar a mesma descrição, o sistema agrupa automaticamente os dois pedidos em
                  uma única linha no DFD Consolidado, ETP e TR, mantendo ambos na coluna Demandantes.
                </p>
              </div>
            )}

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Descrição / Especificação do Item *
              </label>
              <textarea
                rows={3}
                value={novaDescricao}
                onChange={(e) => {
                  setNovaDescricao(e.target.value);
                  setUnificadoDeOutro(false);
                }}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-[#003366] focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Quantidade
                </label>
                <input
                  type="number"
                  step="any"
                  min="0.01"
                  value={novaQuantidade}
                  onChange={(e) => setNovaQuantidade(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-[#003366] focus:outline-none"
                />
              </div>
              <div className="flex flex-col justify-end text-xs text-slate-500 pb-2">
                <span>
                  Valor unit. ref.:{" "}
                  <strong>
                    {modalEditarItem.valorUnit != null ? brl(modalEditarItem.valorUnit) : "—"}
                  </strong>
                </span>
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Justificativa técnica (obrigatória — será gravada na timeline) *
              </label>
              <textarea
                rows={3}
                value={justificativaEdicao}
                onChange={(e) => setJustificativaEdicao(e.target.value)}
                placeholder="Ex.: Ajuste de especificação para padronizar nomenclatura com demais setores demandantes e permitir agrupamento no ETP/TR."
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-[#003366] focus:outline-none"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setModalEditarItem(null)}
                className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={
                  isPending ||
                  novaDescricao.trim().length < 3 ||
                  justificativaEdicao.trim().length < 5
                }
                onClick={() =>
                  executarAcao(
                    () =>
                      editarEspecificacaoItemConsolidacaoAction({
                        consolidacaoId,
                        origem: modalEditarItem.origem,
                        itemId: modalEditarItem.id,
                        novaDescricao,
                        novaQuantidade: Number(novaQuantidade) || modalEditarItem.quantidade,
                        tipoAcao: unificadoDeOutro ? "UNIFICACAO_ITEM" : undefined,
                        justificativa: justificativaEdicao,
                      }),
                    "Especificação atualizada e registrada na timeline do item!",
                    () => setModalEditarItem(null),
                  )
                }
                className="rounded-xl bg-[#003366] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#002244] disabled:opacity-50"
              >
                {isPending ? "Salvando..." : "Salvar Ajuste"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 3: EXCLUIR / RETIRAR ITEM COM JUSTIFICATIVA */}
      {modalExcluirItem && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setModalExcluirItem(null);
          }}
        >
          <div className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-xl space-y-4">
            <div>
              <h3 className="text-sm font-bold text-red-800">
                🗑 Retirar Item da Demanda (Exclusão Técnica Justificada)
              </h3>
              <p className="text-xs text-slate-600 mt-1">
                Item: <strong>{modalExcluirItem.nome}</strong> — Demandante:{" "}
                <strong>{modalExcluirItem.unidadeNome}</strong> (Qtd.:{" "}
                {formatarQuantidade(modalExcluirItem.quantidade)}).
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                O item deixará de compor o DFD Consolidado, ETP e TR, mas permanecerá preservado no
                DFD de origem com o registro desta justificativa na timeline (podendo ser restaurado
                enquanto o ETP não estiver finalizado).
              </p>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Justificativa obrigatória para retirada (mínimo 8 caracteres) *
              </label>
              <textarea
                rows={3}
                value={justificativaExclusao}
                onChange={(e) => setJustificativaExclusao(e.target.value)}
                placeholder="Ex.: Item lançado em duplicidade pela unidade demandante no mesmo exercício."
                className="w-full rounded-xl border border-red-300 px-3 py-2 text-xs focus:border-red-600 focus:outline-none"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setModalExcluirItem(null)}
                className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={isPending || justificativaExclusao.trim().length < 8}
                onClick={() =>
                  executarAcao(
                    () =>
                      excluirItemTecnicoConsolidacaoAction({
                        consolidacaoId,
                        origem: modalExcluirItem.origem,
                        itemId: modalExcluirItem.id,
                        justificativa: justificativaExclusao,
                      }),
                    "Item retirado tecnicamente com justificativa registrada na timeline.",
                    () => setModalExcluirItem(null),
                  )
                }
                className="rounded-xl bg-red-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                {isPending ? "Retirando..." : "Confirmar Retirada"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 4: RESTAURAR ITEM RETIRADO */}
      {modalRestaurarItem && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setModalRestaurarItem(null);
          }}
        >
          <div className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-xl space-y-4">
            <div>
              <h3 className="text-sm font-bold text-emerald-800">
                ↩ Restaurar Item na Demanda
              </h3>
              <p className="text-xs text-slate-600 mt-1">
                Item: <strong>{modalRestaurarItem.nome}</strong> — Demandante:{" "}
                <strong>{modalRestaurarItem.unidadeNome}</strong>
              </p>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Motivo da restauração (obrigatório — gravado na timeline) *
              </label>
              <textarea
                rows={2}
                value={justificativaRestauracao}
                onChange={(e) => setJustificativaRestauracao(e.target.value)}
                placeholder="Ex.: Confirmado com a unidade demandante que não se trata de duplicidade."
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-emerald-600 focus:outline-none"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setModalRestaurarItem(null)}
                className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={isPending || justificativaRestauracao.trim().length < 5}
                onClick={() =>
                  executarAcao(
                    () =>
                      restaurarItemTecnicoConsolidacaoAction({
                        consolidacaoId,
                        origem: modalRestaurarItem.origem,
                        itemId: modalRestaurarItem.id,
                        justificativa: justificativaRestauracao,
                      }),
                    "Item restaurado e evento registrado na timeline!",
                    () => setModalRestaurarItem(null),
                  )
                }
                className="rounded-xl bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {isPending ? "Restaurando..." : "Confirmar Restauração"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 5: TIMELINE DO ITEM */}
      {timelineAlvo && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setTimelineAlvo(null);
          }}
        >
          <div className="w-full max-w-xl rounded-2xl bg-white p-5 shadow-xl space-y-4 max-h-[85vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  🕒 Timeline de Auditoria do Item
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {timelineAlvo.nome} — <strong>{timelineAlvo.unidadeNome}</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTimelineAlvo(null)}
                className="rounded-lg border border-slate-200 px-2 py-1 text-xs text-slate-600 hover:bg-slate-50"
              >
                Fechar
              </button>
            </div>

            {timelineCarregando ? (
              <p className="py-6 text-center text-xs text-slate-500">Carregando histórico...</p>
            ) : !timelineEventos || timelineEventos.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                Nenhum evento registrado para este item.
              </p>
            ) : (
              <ol className="relative border-l border-slate-200 ml-2 space-y-4">
                {timelineEventos.map((ev, idx) => (
                  <li key={idx} className="ml-4">
                    <span className="absolute -left-1.5 mt-1 h-3 w-3 rounded-full border border-white bg-[#003366]" />
                    <time className="text-[10px] font-mono text-slate-400">{ev.data}</time>
                    <h4 className="text-xs font-semibold text-slate-900">{ev.titulo}</h4>
                    {ev.desc && <p className="text-xs text-slate-600 mt-0.5">{ev.desc}</p>}
                  </li>
                ))}
              </ol>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
