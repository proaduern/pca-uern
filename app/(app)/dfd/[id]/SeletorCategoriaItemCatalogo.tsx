"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { brl } from "@/lib/formato";

export interface CategoriaSeletorOpcao {
  id: string;
  nome: string;
  tipo: "MATERIAL" | "SERVICO";
  semItem: boolean;
  modoServico: "OBJETO" | "VALOR" | "ITENS";
}

export interface ItemCatalogoSeletorOpcao {
  id: string;
  categoriaId: string;
  item: string;
  valor: number;
}

const LIMITE_RESULTADOS = 60;

function normalizar(texto: string): string {
  return texto
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function categoriaUsaCatalogo(
  categoria: CategoriaSeletorOpcao | null | undefined,
  tipo: "MATERIAL" | "SERVICO",
): boolean {
  if (!categoria) return false;
  return (
    (tipo === "MATERIAL" && !categoria.semItem) ||
    (tipo === "SERVICO" && categoria.modoServico === "ITENS")
  );
}

export default function SeletorCategoriaItemCatalogo({
  tipo,
  categorias,
  itensCatalogo,
  categoriaId,
  itemCatalogoId,
  onChangeCategoria,
  onChangeItem,
  ocultarCategoriasSemCatalogo = false,
  compacto = false,
  rotuloCategoria = "Categoria",
  rotuloItem = "Item do Catálogo",
  nomeCampoCategoria = "categoriaId",
  nomeCampoItem = "itemCatalogoId",
  resetKey = 0,
}: {
  tipo: "MATERIAL" | "SERVICO";
  categorias: CategoriaSeletorOpcao[];
  itensCatalogo: ItemCatalogoSeletorOpcao[];
  categoriaId: string;
  itemCatalogoId: string;
  onChangeCategoria: (categoriaId: string) => void;
  onChangeItem: (itemCatalogoId: string, categoriaIdCorrespondente: string) => void;
  ocultarCategoriasSemCatalogo?: boolean;
  compacto?: boolean;
  rotuloCategoria?: string;
  rotuloItem?: string;
  nomeCampoCategoria?: string;
  nomeCampoItem?: string;
  resetKey?: number;
}) {
  const catContainerRef = useRef<HTMLDivElement>(null);
  const itemContainerRef = useRef<HTMLDivElement>(null);
  const itemInputRef = useRef<HTMLInputElement>(null);

  const [catAberto, setCatAberto] = useState(false);
  const [catBusca, setCatBusca] = useState("");
  const [catIndiceAtivo, setCatIndiceAtivo] = useState(0);

  const [itemAberto, setItemAberto] = useState(false);
  const [itemBusca, setItemBusca] = useState("");
  const [itemIndiceAtivo, setItemIndiceAtivo] = useState(0);

  const [catAutoPreenchida, setCatAutoPreenchida] = useState(false);

  // Limpa estados internos quando resetKey ou tipo muda
  useEffect(() => {
    setCatBusca("");
    setItemBusca("");
    setCatAberto(false);
    setItemAberto(false);
    setCatAutoPreenchida(false);
  }, [resetKey, tipo]);

  // Fecha dropdowns ao clicar fora
  useEffect(() => {
    const handleClickFora = (e: MouseEvent) => {
      const target = e.target as Node;
      if (catContainerRef.current && !catContainerRef.current.contains(target)) {
        setCatAberto(false);
        setCatBusca("");
      }
      if (itemContainerRef.current && !itemContainerRef.current.contains(target)) {
        setItemAberto(false);
        setItemBusca("");
      }
    };
    document.addEventListener("mousedown", handleClickFora);
    return () => document.removeEventListener("mousedown", handleClickFora);
  }, []);

  // Índice de categorias disponíveis para a natureza selecionada
  const categoriasDisponiveis = useMemo(() => {
    return categorias
      .filter((c) => {
        if (c.tipo !== tipo) return false;
        if (ocultarCategoriasSemCatalogo && !categoriaUsaCatalogo(c, tipo)) {
          return false;
        }
        return true;
      })
      .map((c) => ({
        ...c,
        nomeNorm: normalizar(c.nome),
        usaCatalogo: categoriaUsaCatalogo(c, tipo),
      }));
  }, [categorias, tipo, ocultarCategoriasSemCatalogo]);

  const mapaCategorias = useMemo(() => {
    const map = new Map<string, (typeof categoriasDisponiveis)[number]>();
    for (const c of categoriasDisponiveis) map.set(c.id, c);
    return map;
  }, [categoriasDisponiveis]);

  const categoriaSelecionada = useMemo(
    () => (categoriaId ? mapaCategorias.get(categoriaId) ?? null : null),
    [categoriaId, mapaCategorias],
  );

  // Pré-indexa itens do catálogo pertencentes às categorias da natureza atual
  const itensIndexados = useMemo(() => {
    const lista: Array<
      ItemCatalogoSeletorOpcao & {
        itemNorm: string;
        categoriaNome: string;
        categoriaNomeNorm: string;
      }
    > = [];
    for (const it of itensCatalogo) {
      const cat = mapaCategorias.get(it.categoriaId);
      if (!cat || !cat.usaCatalogo) continue;
      lista.push({
        ...it,
        itemNorm: normalizar(it.item),
        categoriaNome: cat.nome,
        categoriaNomeNorm: cat.nomeNorm,
      });
    }
    return lista.sort((a, b) => a.item.localeCompare(b.item, "pt-BR"));
  }, [itensCatalogo, mapaCategorias]);

  const contagemPorCategoria = useMemo(() => {
    const counts = new Map<string, number>();
    for (const it of itensIndexados) {
      counts.set(it.categoriaId, (counts.get(it.categoriaId) ?? 0) + 1);
    }
    return counts;
  }, [itensIndexados]);

  const itemSelecionado = useMemo(
    () => (itemCatalogoId ? itensIndexados.find((it) => it.id === itemCatalogoId) ?? null : null),
    [itensIndexados, itemCatalogoId],
  );

  // Mostrar seletor de item do catálogo?
  // - Se nenhuma categoria foi escolhida: mostra sempre que existir ao menos 1 item de catálogo nessa natureza
  // - Se uma categoria foi escolhida: mostra somente se essa categoria usa catálogo
  const exibirSeletorItem = categoriaSelecionada
    ? categoriaSelecionada.usaCatalogo
    : itensIndexados.length > 0;

  // Filtragem de categorias
  const categoriasFiltradas = useMemo(() => {
    const q = normalizar(catBusca);
    if (!q) return categoriasDisponiveis;
    const termos = q.split(" ").filter(Boolean);
    return categoriasDisponiveis
      .filter((c) => termos.every((t) => c.nomeNorm.includes(t)))
      .sort((a, b) => {
        const aStarts = a.nomeNorm.startsWith(q) ? 0 : 1;
        const bStarts = b.nomeNorm.startsWith(q) ? 0 : 1;
        if (aStarts !== bStarts) return aStarts - bStarts;
        return a.nome.localeCompare(b.nome, "pt-BR");
      });
  }, [categoriasDisponiveis, catBusca]);

  // Filtragem de itens (respeita categoria se selecionada; busca em todas se vazia)
  const { itensVisiveis, totalItensFiltrados, baseEscopoTotal } = useMemo(() => {
    const base = categoriaSelecionada
      ? itensIndexados.filter((it) => it.categoriaId === categoriaSelecionada.id)
      : itensIndexados;

    const q = normalizar(itemBusca);
    if (!q) {
      return {
        itensVisiveis: base.slice(0, LIMITE_RESULTADOS),
        totalItensFiltrados: base.length,
        baseEscopoTotal: base.length,
      };
    }

    const termos = q.split(" ").filter(Boolean);
    const ranqueados: Array<{ it: (typeof itensIndexados)[number]; rank: number }> = [];

    for (const it of base) {
      const matchItem = termos.every((t) => it.itemNorm.includes(t));
      const matchCombinado =
        matchItem ||
        (!categoriaSelecionada &&
          termos.every(
            (t) => it.itemNorm.includes(t) || it.categoriaNomeNorm.includes(t),
          ));
      if (!matchCombinado) continue;

      let rank = 3;
      if (it.itemNorm.startsWith(q)) rank = 0;
      else if (it.itemNorm.includes(q)) rank = 1;
      else if (matchItem) rank = 2;

      ranqueados.push({ it, rank });
    }

    ranqueados.sort((a, b) => {
      if (a.rank !== b.rank) return a.rank - b.rank;
      return a.it.item.localeCompare(b.it.item, "pt-BR");
    });

    return {
      itensVisiveis: ranqueados.slice(0, LIMITE_RESULTADOS).map((r) => r.it),
      totalItensFiltrados: ranqueados.length,
      baseEscopoTotal: base.length,
    };
  }, [itensIndexados, categoriaSelecionada, itemBusca]);

  const selecionarCategoria = (novaCatId: string) => {
    setCatAutoPreenchida(false);
    setCatBusca("");
    setCatAberto(false);
    onChangeCategoria(novaCatId);
  };

  const limparCategoria = (manterBuscaItem = false) => {
    setCatAutoPreenchida(false);
    setCatBusca("");
    setCatAberto(false);
    if (!manterBuscaItem) setItemBusca("");
    onChangeCategoria("");
  };

  const selecionarItem = (it: (typeof itensIndexados)[number]) => {
    const foiAuto = !categoriaId || categoriaId !== it.categoriaId;
    setCatAutoPreenchida(foiAuto);
    setItemBusca("");
    setItemAberto(false);
    onChangeItem(it.id, it.categoriaId);
  };

  const limparItem = () => {
    setItemBusca("");
    onChangeItem("", categoriaId);
  };

  const expandirBuscaParaTodasCategorias = () => {
    const buscaAtual = itemBusca;
    setCatAutoPreenchida(false);
    onChangeCategoria("");
    setItemBusca(buscaAtual);
    setItemAberto(true);
    setItemIndiceAtivo(0);
    setTimeout(() => itemInputRef.current?.focus(), 0);
  };

  const inputClass = compacto
    ? "w-full rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 pr-8 text-xs focus:border-[#003366] focus:outline-none focus:ring-1 focus:ring-[#003366]"
    : "w-full rounded-xl border border-slate-300 bg-white px-3 py-2 pr-9 text-sm focus:border-[#003366] focus:outline-none focus:ring-1 focus:ring-[#003366]";

  return (
    <div className="space-y-3">
      {/* Hidden inputs preservam exatamente os nomes de campos esperados pelas Server Actions */}
      {nomeCampoCategoria && (
        <input type="hidden" name={nomeCampoCategoria} value={categoriaId} />
      )}
      {nomeCampoItem && exibirSeletorItem && (
        <input type="hidden" name={nomeCampoItem} value={itemCatalogoId} />
      )}

      {/* CAMPO 1: CATEGORIA (pesquisável) */}
      <div ref={catContainerRef} className="relative">
        <div className="mb-1 flex items-center justify-between gap-2">
          <label className="block text-xs font-medium text-slate-700">
            {rotuloCategoria}
          </label>
          {categoriaSelecionada && catAutoPreenchida && (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
              Preenchida automaticamente pelo item
            </span>
          )}
        </div>

        <div className="relative">
          <input
            type="text"
            role="combobox"
            aria-expanded={catAberto}
            aria-autocomplete="list"
            value={catAberto ? catBusca : (categoriaSelecionada?.nome ?? "")}
            placeholder={
              exibirSeletorItem
                ? "Pesquisar categoria (opcional — ou busque direto no item abaixo)..."
                : "Pesquisar ou selecionar categoria..."
            }
            onFocus={() => {
              setCatAberto(true);
              setCatBusca("");
              setCatIndiceAtivo(0);
            }}
            onChange={(e) => {
              setCatBusca(e.target.value);
              setCatAberto(true);
              setCatIndiceAtivo(0);
            }}
            onKeyDown={(e) => {
              if (!catAberto && (e.key === "ArrowDown" || e.key === "Enter")) {
                e.preventDefault();
                setCatAberto(true);
                return;
              }
              if (!catAberto) return;
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setCatIndiceAtivo((prev) =>
                  Math.min(prev + 1, Math.max(0, categoriasFiltradas.length - 1)),
                );
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setCatIndiceAtivo((prev) => Math.max(prev - 1, 0));
              } else if (e.key === "Enter") {
                e.preventDefault();
                const escolhida = categoriasFiltradas[catIndiceAtivo];
                if (escolhida) selecionarCategoria(escolhida.id);
              } else if (e.key === "Escape") {
                e.preventDefault();
                setCatAberto(false);
                setCatBusca("");
              }
            }}
            className={inputClass}
          />
          {categoriaId ? (
            <button
              type="button"
              onClick={() => limparCategoria(false)}
              title="Limpar categoria para pesquisar em todas"
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md px-1.5 py-0.5 text-xs text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              ✕
            </button>
          ) : (
            <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-slate-400">
              ▾
            </span>
          )}
        </div>

        {catAberto && (
          <div className="absolute z-40 mt-1 max-h-60 w-full overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-lg">
            {categoriaId && !catBusca && (
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  limparCategoria(false);
                }}
                className="flex w-full items-center justify-between border-b border-slate-100 bg-slate-50 px-3 py-2 text-left text-xs font-medium text-[#003366] hover:bg-blue-50"
              >
                <span>Todas as categorias (remover filtro)</span>
                <span className="text-[11px] text-slate-500">✕</span>
              </button>
            )}
            {categoriasFiltradas.length === 0 ? (
              <p className="px-3 py-2.5 text-xs text-slate-500">
                Nenhuma categoria encontrada para &ldquo;{catBusca}&rdquo;.
              </p>
            ) : (
              categoriasFiltradas.map((c, idx) => {
                const qtdItensCat = contagemPorCategoria.get(c.id) ?? 0;
                const selecionada = c.id === categoriaId;
                const ativa = idx === catIndiceAtivo;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      selecionarCategoria(c.id);
                    }}
                    onMouseEnter={() => setCatIndiceAtivo(idx)}
                    className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition-colors ${
                      ativa
                        ? "bg-blue-50 text-[#003366]"
                        : selecionada
                          ? "bg-slate-50 font-semibold text-slate-900"
                          : "text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    <span className="truncate">
                      {c.nome}
                      {c.semItem ? " (sem item — só valor)" : ""}
                    </span>
                    <span className="shrink-0 text-[11px] text-slate-400">
                      {c.usaCatalogo
                        ? `${qtdItensCat} ${qtdItensCat === 1 ? "item" : "itens"}`
                        : "valor livre"}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        )}
      </div>

      {/* CAMPO 2: ITEM DO CATÁLOGO (sempre liberado quando há catálogo — filtra pela categoria se escolhida, ou em todas se vazia) */}
      {exibirSeletorItem && (
        <div ref={itemContainerRef} className="relative">
          <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
            <label className="block text-xs font-medium text-slate-700">
              {rotuloItem}
            </label>
            {categoriaSelecionada ? (
              <div className="flex items-center gap-2 text-[11px]">
                <span className="text-slate-500">
                  Filtrado em <strong>{categoriaSelecionada.nome}</strong> ({baseEscopoTotal})
                </span>
                <button
                  type="button"
                  onClick={expandirBuscaParaTodasCategorias}
                  className="font-medium text-[#003366] underline hover:text-[#002244]"
                >
                  Buscar em todas
                </button>
              </div>
            ) : (
              <span className="text-[11px] text-slate-500">
                Buscando em todas as categorias ({baseEscopoTotal} itens) — categoria preenchida automaticamente
              </span>
            )}
          </div>

          <div className="relative">
            <input
              ref={itemInputRef}
              type="text"
              role="combobox"
              aria-expanded={itemAberto}
              aria-autocomplete="list"
              value={
                itemAberto
                  ? itemBusca
                  : itemSelecionado
                    ? `${itemSelecionado.item} — ${brl(itemSelecionado.valor)}`
                    : ""
              }
              placeholder={
                categoriaSelecionada
                  ? `Pesquisar item em ${categoriaSelecionada.nome}...`
                  : "Digite o nome do item (ex.: cadeira, computador, papel)..."
              }
              onFocus={() => {
                setItemAberto(true);
                setItemBusca("");
                setItemIndiceAtivo(0);
              }}
              onChange={(e) => {
                setItemBusca(e.target.value);
                setItemAberto(true);
                setItemIndiceAtivo(0);
              }}
              onKeyDown={(e) => {
                if (!itemAberto && (e.key === "ArrowDown" || e.key === "Enter")) {
                  e.preventDefault();
                  setItemAberto(true);
                  return;
                }
                if (!itemAberto) return;
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setItemIndiceAtivo((prev) =>
                    Math.min(prev + 1, Math.max(0, itensVisiveis.length - 1)),
                  );
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setItemIndiceAtivo((prev) => Math.max(prev - 1, 0));
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  const escolhido = itensVisiveis[itemIndiceAtivo];
                  if (escolhido) selecionarItem(escolhido);
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  setItemAberto(false);
                  setItemBusca("");
                }
              }}
              className={inputClass}
            />
            {itemCatalogoId ? (
              <button
                type="button"
                onClick={limparItem}
                title="Limpar item selecionado"
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md px-1.5 py-0.5 text-xs text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                ✕
              </button>
            ) : (
              <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-slate-400">
                ▾
              </span>
            )}
          </div>

          {itemAberto && (
            <div className="absolute z-40 mt-1 max-h-64 w-full overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-lg">
              {itensVisiveis.length === 0 ? (
                <div className="space-y-2 px-3 py-3 text-xs text-slate-500">
                  <p>
                    Nenhum item encontrado
                    {itemBusca ? ` para "${itemBusca}"` : ""}
                    {categoriaSelecionada
                      ? ` na categoria "${categoriaSelecionada.nome}"`
                      : ""}
                    .
                  </p>
                  {categoriaSelecionada && (
                    <button
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        expandirBuscaParaTodasCategorias();
                      }}
                      className="inline-flex items-center rounded-lg bg-[#003366] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-[#002244]"
                    >
                      Buscar {itemBusca ? `"${itemBusca}" ` : ""}em todas as categorias
                    </button>
                  )}
                </div>
              ) : (
                <>
                  {itensVisiveis.map((it, idx) => {
                    const selecionado = it.id === itemCatalogoId;
                    const ativo = idx === itemIndiceAtivo;
                    return (
                      <button
                        key={it.id}
                        type="button"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          selecionarItem(it);
                        }}
                        onMouseEnter={() => setItemIndiceAtivo(idx)}
                        className={`flex w-full flex-col gap-0.5 border-b border-slate-50 px-3 py-2 text-left text-xs last:border-b-0 transition-colors ${
                          ativo
                            ? "bg-blue-50 text-[#003366]"
                            : selecionado
                              ? "bg-emerald-50/70 font-semibold text-slate-900"
                              : "text-slate-800 hover:bg-slate-50"
                        }`}
                      >
                        <span className="leading-snug">{it.item}</span>
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-600">
                            {it.categoriaNome}
                          </span>
                          <span className="font-semibold text-slate-700">
                            {brl(it.valor)}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                  {totalItensFiltrados > LIMITE_RESULTADOS && (
                    <p className="sticky bottom-0 border-t border-slate-100 bg-slate-50 px-3 py-1.5 text-[11px] text-slate-500">
                      Mostrando {LIMITE_RESULTADOS} de {totalItensFiltrados} itens — digite mais
                      palavras para refinar a busca.
                    </p>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
