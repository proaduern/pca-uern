"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { brl } from "@/lib/formato";
import { formatarQuantidade } from "@/lib/agrupar-itens-consolidacao";
import {
  editarEspecificacaoItemConsolidacaoAction,
  excluirItemTecnicoConsolidacaoAction,
  mesclarItensConsolidacaoEmLoteAction,
  padronizarItemPeloCatalogoConsolidacaoAction,
  recategorizarItemAdminAction,
  restaurarItemTecnicoConsolidacaoAction,
  validarNaoDuplicidadeGrupoAction,
  type ModoValorPadraoEtp,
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
  dfdDescricao?: string | null;
  setorSolicitante?: string | null;
  enquadramento?: string | null;
  correlacao?: string | null;
  categoriaNome: string;
  quantidade: number;
  valorUnit: number | null;
  valorTotal: number;
  itemSubstituidoNome?: string | null;
  totalAjustesHistorico: number;
  excluidoTecnicamente: boolean;
  exclusaoJustificativa?: string | null;
  exclusaoEm?: string | null;
  duplicidadeValidadaEm?: string | null;
}

export interface ItemAgrupadoPreview {
  nome: string;
  demandantesTexto: string;
  quantidade: number;
  valorUnit: number | null;
  valorTotal: number;
  valorUnitEtpPadronizado?: number | null;
}

const JUSTIFICATIVA_PADRAO_MESCLAGEM =
  "Unificação técnica de itens equivalentes para padronização do objeto, racionalização da licitação e ganho de escala, preservando integralmente os quantitativos, os valores dos DFDs originais e as unidades demandantes.";

function normalizarChaveNome(nome: string): string {
  return nome.trim().toLowerCase().replace(/\s+/g, " ");
}

function parseValorMonetario(raw: string): number | null {
  const limpo = raw.trim().replace(/[R$\s]/g, "");
  if (!limpo) return null;
  // Se contém vírgula, trata ponto como separador de milhar e vírgula como decimal
  const normalizado = limpo.includes(",")
    ? limpo.replace(/\./g, "").replace(",", ".")
    : limpo;
  const n = Number(normalizado);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Number(n.toFixed(2));
}

export interface CatalogoOpcaoItem {
  id: string;
  item: string;
  valor: number;
  tipoBem: "CONSUMO" | "PERMANENTE";
  categoriaId: string;
  categoriaNome: string;
}

type ColunaCompilada = "nome" | "demandantes" | "quantidade" | "valorUnit" | "valorTotal";
type ColunaAjuste = "nome" | "unidade" | "quantidade" | "valorUnit" | "valorTotal";
type DirecaoOrdenacao = "asc" | "desc";

const ENQUADRAMENTO_LABEL: Record<string, string> = {
  GERAL: "Cota Geral",
  OP: "Cota OP",
  CONVENIO: "Convênio",
  RECURSO_EXTRA: "Recurso Extra",
};

function labelEnquadramento(enq?: string | null): string {
  if (!enq) return "Cota Geral";
  return ENQUADRAMENTO_LABEL[enq] ?? enq;
}

function chaveDuplicidadeSetor(
  unidadeNome: string,
  setorSolicitante: string | null | undefined,
  nomeItem: string,
): string {
  const unid = unidadeNome.trim().toLowerCase().replace(/\s+/g, " ");
  const setorRaw = (setorSolicitante ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  const setor = setorRaw && setorRaw !== unid ? setorRaw : "";
  const item = nomeItem.trim().toLowerCase().replace(/\s+/g, " ");
  return `${unid}||${setor}||${item}`;
}

export default function EditorItensConsolidacao({
  consolidacaoId,
  categoriaId,
  categoriaNome,
  podeEditar,
  isAdmin = false,
  categoriasDisponiveis = [],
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
  isAdmin?: boolean;
  categoriasDisponiveis?: Array<{ id: string; nome: string; setorTecnicoNome: string | null }>;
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
  const [filtroCompilado, setFiltroCompilado] = useState("");
  const [somenteDuplicidades, setSomenteDuplicidades] = useState(false);
  const [mostrarExcluidos, setMostrarExcluidos] = useState(false);

  // Seleção em lote nas duas abas
  const [selecionadosCompilados, setSelecionadosCompilados] = useState<Set<string>>(() => new Set());
  const [selecionadosAjustes, setSelecionadosAjustes] = useState<Set<string>>(() => new Set());

  // Modal Mesclagem em Lote (compartilhado entre Tabela Compilada e Ajustar Itens)
  const [modalMesclarItens, setModalMesclarItens] = useState<ItemConsolidadoDetalhe[] | null>(null);
  const [mesclarDescricaoFinal, setMesclarDescricaoFinal] = useState("");
  const [mesclarModoValor, setMesclarModoValor] = useState<ModoValorPadraoEtp>("MEDIA");
  const [mesclarValorItemEscolhido, setMesclarValorItemEscolhido] = useState("");
  const [mesclarValorManual, setMesclarValorManual] = useState("");
  const [mesclarJustificativa, setMesclarJustificativa] = useState(JUSTIFICATIVA_PADRAO_MESCLAGEM);
  const [mesclarCiente, setMesclarCiente] = useState(false);

  // Ordenação — Aba Tabela Compilada
  const [ordCompCol, setOrdCompCol] = useState<ColunaCompilada>("nome");
  const [ordCompDir, setOrdCompDir] = useState<DirecaoOrdenacao>("asc");

  // Ordenação — Aba Ajustar / Padronizar Itens
  const [ordAjCol, setOrdAjCol] = useState<ColunaAjuste>("nome");
  const [ordAjDir, setOrdAjDir] = useState<DirecaoOrdenacao>("asc");

  // Modal Inspetor de Duplicidades (null = fechado, "ALL" = todos os grupos, ou chave específica)
  const [duplicidadeInspecionada, setDuplicidadeInspecionada] = useState<string | null>(null);
  const [validandoNaoDupChave, setValidandoNaoDupChave] = useState<string | null>(null);
  const [justificativaNaoDup, setJustificativaNaoDup] = useState("");

  // Modal Catálogo
  const [modalCatalogoItem, setModalCatalogoItem] = useState<ItemConsolidadoDetalhe | null>(null);
  const [buscaCatalogo, setBuscaCatalogo] = useState("");
  const [apenasCategoriaAtual, setApenasCategoriaAtual] = useState(true);
  const [catalogoSelecionadoId, setCatalogoSelecionadoId] = useState("");
  const [justificativaCatalogo, setJustificativaCatalogo] = useState("");
  const [cienteCatalogo, setCienteCatalogo] = useState(false);

  // Modal Editar / Unificar
  const [modalEditarItem, setModalEditarItem] = useState<ItemConsolidadoDetalhe | null>(null);
  const [novaDescricao, setNovaDescricao] = useState("");
  const [novaQuantidade, setNovaQuantidade] = useState("");
  const [unificadoDeOutro, setUnificadoDeOutro] = useState(false);
  const [justificativaEdicao, setJustificativaEdicao] = useState("");
  const [cienteEdicao, setCienteEdicao] = useState(false);

  // Modal Excluir / Restaurar
  const [modalExcluirItem, setModalExcluirItem] = useState<ItemConsolidadoDetalhe | null>(null);
  const [justificativaExclusao, setJustificativaExclusao] = useState("");
  const [cienteExclusao, setCienteExclusao] = useState(false);

  // Modal Recategorizar (exclusivo PROAD / Admin)
  const [modalRecategorizarItem, setModalRecategorizarItem] =
    useState<ItemConsolidadoDetalhe | null>(null);
  const [novaCategoriaDestinoId, setNovaCategoriaDestinoId] = useState("");
  const [justificativaRecat, setJustificativaRecat] = useState("");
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

  // Mapeia grupos onde o MESMO demandante + MESMO setor solicitante/interno demandou o MESMO item 2+ vezes
  // (subsetores diferentes dentro da mesma unidade, ex.: Geografia vs Biblioteca, NÃO acusam duplicidade)
  const gruposDuplicidadeUnidade = useMemo(() => {
    const mapa = new Map<string, ItemConsolidadoDetalhe[]>();
    for (const it of itensAtivos) {
      const k = chaveDuplicidadeSetor(it.unidadeNome, it.setorSolicitante, it.nome);
      const lista = mapa.get(k) ?? [];
      lista.push(it);
      mapa.set(k, lista);
    }
    const duplicados = new Map<string, ItemConsolidadoDetalhe[]>();
    for (const [k, lista] of mapa.entries()) {
      // Se o grupo já foi auditado e validado como "NÃO é duplicata" em todas as ocorrências, não alerta mais
      const jaValidadoComoDistinto = lista.every((x) => Boolean(x.duplicidadeValidadaEm));
      if (lista.length > 1 && !jaValidadoComoDistinto) {
        duplicados.set(k, lista);
      }
    }
    return duplicados;
  }, [itensAtivos]);

  const nomesDistintosAtivos = useMemo(() => {
    return Array.from(new Set(itensAtivos.map((it) => it.nome.trim()))).sort((a, b) =>
      a.localeCompare(b, "pt-BR"),
    );
  }, [itensAtivos]);

  // Filtro + Ordenação da Tabela Compilada
  const itensAgrupadosOrdenados = useMemo(() => {
    const q = filtroCompilado.trim().toLowerCase();
    const lista = q
      ? itensAgrupados.filter(
          (it) =>
            it.nome.toLowerCase().includes(q) || it.demandantesTexto.toLowerCase().includes(q),
        )
      : [...itensAgrupados];
    const fator = ordCompDir === "asc" ? 1 : -1;
    lista.sort((a, b) => {
      switch (ordCompCol) {
        case "nome":
          return a.nome.localeCompare(b.nome, "pt-BR") * fator;
        case "demandantes":
          return a.demandantesTexto.localeCompare(b.demandantesTexto, "pt-BR") * fator;
        case "quantidade":
          return (a.quantidade - b.quantidade) * fator;
        case "valorUnit":
          return ((a.valorUnit ?? 0) - (b.valorUnit ?? 0)) * fator;
        case "valorTotal":
          return (a.valorTotal - b.valorTotal) * fator;
      }
    });
    return lista;
  }, [itensAgrupados, filtroCompilado, ordCompCol, ordCompDir]);

  // Itens subjacentes resolvidos a partir das seleções em lote
  const itensSelecionadosDaCompilada = useMemo(() => {
    if (selecionadosCompilados.size === 0) return [];
    return itensAtivos.filter((it) => selecionadosCompilados.has(normalizarChaveNome(it.nome)));
  }, [itensAtivos, selecionadosCompilados]);

  const itensSelecionadosDosAjustes = useMemo(() => {
    if (selecionadosAjustes.size === 0) return [];
    return itensAtivos.filter((it) => selecionadosAjustes.has(`${it.origem}:${it.id}`));
  }, [itensAtivos, selecionadosAjustes]);

  function alternarSelecaoCompilado(chave: string) {
    setSelecionadosCompilados((prev) => {
      const next = new Set(prev);
      if (next.has(chave)) next.delete(chave);
      else next.add(chave);
      return next;
    });
  }

  function alternarTodosCompiladosFiltrados() {
    const chavesVisiveis = itensAgrupadosOrdenados.map((it) => normalizarChaveNome(it.nome));
    const todosMarcados =
      chavesVisiveis.length > 0 && chavesVisiveis.every((k) => selecionadosCompilados.has(k));
    setSelecionadosCompilados((prev) => {
      const next = new Set(prev);
      if (todosMarcados) {
        for (const k of chavesVisiveis) next.delete(k);
      } else {
        for (const k of chavesVisiveis) next.add(k);
      }
      return next;
    });
  }

  function alternarSelecaoAjuste(chaveItem: string) {
    setSelecionadosAjustes((prev) => {
      const next = new Set(prev);
      if (next.has(chaveItem)) next.delete(chaveItem);
      else next.add(chaveItem);
      return next;
    });
  }

  function alternarTodosAjustesFiltrados() {
    const chavesVisiveis = itensAtivosFiltradosEOrdenados.map((it) => `${it.origem}:${it.id}`);
    const todosMarcados =
      chavesVisiveis.length > 0 && chavesVisiveis.every((k) => selecionadosAjustes.has(k));
    setSelecionadosAjustes((prev) => {
      const next = new Set(prev);
      if (todosMarcados) {
        for (const k of chavesVisiveis) next.delete(k);
      } else {
        for (const k of chavesVisiveis) next.add(k);
      }
      return next;
    });
  }

  function abrirModalMesclagem(itensAlvo: ItemConsolidadoDetalhe[]) {
    if (itensAlvo.length < 2) return;
    // Pré-seleciona o nome com maior quantidade somada entre os selecionados
    const porNome = new Map<string, { nome: string; qtd: number }>();
    const valoresUnicos = new Set<number>();
    for (const it of itensAlvo) {
      const k = normalizarChaveNome(it.nome);
      const cur = porNome.get(k);
      if (cur) cur.qtd += it.quantidade;
      else porNome.set(k, { nome: it.nome.trim(), qtd: it.quantidade });
      const vUnit =
        it.valorUnit != null
          ? Number(it.valorUnit.toFixed(2))
          : it.quantidade > 0
            ? Number((it.valorTotal / it.quantidade).toFixed(2))
            : null;
      if (vUnit != null && vUnit > 0) valoresUnicos.add(vUnit);
    }
    const melhorNome =
      [...porNome.values()].sort((a, b) => b.qtd - a.qtd)[0]?.nome ?? itensAlvo[0].nome.trim();
    const primeiroValor = [...valoresUnicos].sort((a, b) => a - b)[0];

    setModalMesclarItens(itensAlvo);
    setMesclarDescricaoFinal(melhorNome);
    setMesclarModoValor("MEDIA");
    setMesclarValorItemEscolhido(primeiroValor != null ? String(primeiroValor) : "");
    setMesclarValorManual("");
    setMesclarJustificativa(JUSTIFICATIVA_PADRAO_MESCLAGEM);
    setMesclarCiente(false);
  }

  const resumoModalMesclar = useMemo(() => {
    if (!modalMesclarItens || modalMesclarItens.length === 0) return null;
    const porNome = new Map<
      string,
      { nome: string; qtdTotal: number; ocorrencias: number; valorTotal: number }
    >();
    const porValor = new Map<number, Set<string>>();
    const porUnidade = new Map<string, number>();
    let qtdTotal = 0;
    let valorTotalDfds = 0;

    for (const it of modalMesclarItens) {
      const k = normalizarChaveNome(it.nome);
      const cur = porNome.get(k);
      if (cur) {
        cur.qtdTotal += it.quantidade;
        cur.ocorrencias += 1;
        cur.valorTotal += it.valorTotal;
      } else {
        porNome.set(k, {
          nome: it.nome.trim(),
          qtdTotal: it.quantidade,
          ocorrencias: 1,
          valorTotal: it.valorTotal,
        });
      }

      const vUnit =
        it.valorUnit != null
          ? Number(it.valorUnit.toFixed(2))
          : it.quantidade > 0
            ? Number((it.valorTotal / it.quantidade).toFixed(2))
            : null;
      if (vUnit != null && vUnit > 0) {
        const set = porValor.get(vUnit) ?? new Set<string>();
        set.add(it.nome.trim());
        porValor.set(vUnit, set);
      }

      porUnidade.set(it.unidadeNome, (porUnidade.get(it.unidadeNome) ?? 0) + it.quantidade);
      qtdTotal += it.quantidade;
      valorTotalDfds += it.valorTotal;
    }

    const mediaPonderada = qtdTotal > 0 ? Number((valorTotalDfds / qtdTotal).toFixed(2)) : 0;
    const nomesDistintos = [...porNome.values()].sort((a, b) => b.qtdTotal - a.qtdTotal);
    const valoresDistintos = [...porValor.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([valor, exemplos]) => ({ valor, exemplos: [...exemplos] }));
    const demandantesTexto = [...porUnidade.entries()]
      .sort((a, b) => a[0].localeCompare(b[0], "pt-BR"))
      .map(([u, q]) => `${u} (${formatarQuantidade(q)})`)
      .join(", ");

    const valorManualParsed = parseValorMonetario(mesclarValorManual);
    const valorItemParsed = mesclarValorItemEscolhido ? Number(mesclarValorItemEscolhido) : null;
    const valorEtpEfetivo =
      mesclarModoValor === "MEDIA"
        ? mediaPonderada
        : mesclarModoValor === "ITEM"
          ? valorItemParsed != null && Number.isFinite(valorItemParsed) && valorItemParsed > 0
            ? valorItemParsed
            : null
          : valorManualParsed;

    const valorTotalEtpEfetivo =
      valorEtpEfetivo != null ? Number((valorEtpEfetivo * qtdTotal).toFixed(2)) : null;

    return {
      nomesDistintos,
      valoresDistintos,
      haDivergenciaPreco: valoresDistintos.length > 1,
      qtdTotal: Number(qtdTotal.toFixed(2)),
      valorTotalDfds: Number(valorTotalDfds.toFixed(2)),
      mediaPonderada,
      demandantesTexto,
      valorEtpEfetivo,
      valorTotalEtpEfetivo,
    };
  }, [modalMesclarItens, mesclarModoValor, mesclarValorItemEscolhido, mesclarValorManual]);

  // Filtro + Ordenação da Aba Ajustar / Padronizar Itens
  const itensAtivosFiltradosEOrdenados = useMemo(() => {
    const q = filtroItens.trim().toLowerCase();
    const filtrados = itensAtivos.filter((it) => {
      if (somenteDuplicidades) {
        const k = chaveDuplicidadeSetor(it.unidadeNome, it.setorSolicitante, it.nome);
        if (!gruposDuplicidadeUnidade.has(k)) return false;
      }
      if (!q) return true;
      return (
        it.nome.toLowerCase().includes(q) ||
        it.unidadeNome.toLowerCase().includes(q) ||
        (it.dfdNumero ?? "").toLowerCase().includes(q) ||
        (it.setorSolicitante ?? "").toLowerCase().includes(q)
      );
    });

    const fator = ordAjDir === "asc" ? 1 : -1;
    return [...filtrados].sort((a, b) => {
      switch (ordAjCol) {
        case "nome": {
          const cmp = a.nome.localeCompare(b.nome, "pt-BR");
          return cmp !== 0 ? cmp * fator : a.unidadeNome.localeCompare(b.unidadeNome, "pt-BR");
        }
        case "unidade": {
          const cmp = a.unidadeNome.localeCompare(b.unidadeNome, "pt-BR");
          return cmp !== 0 ? cmp * fator : a.nome.localeCompare(b.nome, "pt-BR");
        }
        case "quantidade":
          return (a.quantidade - b.quantidade) * fator;
        case "valorUnit":
          return ((a.valorUnit ?? 0) - (b.valorUnit ?? 0)) * fator;
        case "valorTotal":
          return (a.valorTotal - b.valorTotal) * fator;
      }
    });
  }, [itensAtivos, filtroItens, somenteDuplicidades, gruposDuplicidadeUnidade, ordAjCol, ordAjDir]);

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

  function alternarOrdCompilada(col: ColunaCompilada) {
    if (ordCompCol === col) {
      setOrdCompDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setOrdCompCol(col);
      setOrdCompDir(col === "nome" || col === "demandantes" ? "asc" : "desc");
    }
  }

  function alternarOrdAjuste(col: ColunaAjuste) {
    if (ordAjCol === col) {
      setOrdAjDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setOrdAjCol(col);
      setOrdAjDir(col === "nome" || col === "unidade" ? "asc" : "desc");
    }
  }

  function setaOrdenacao(ativo: boolean, dir: DirecaoOrdenacao) {
    if (!ativo) return <span className="ml-1 text-slate-300">↕</span>;
    return <span className="ml-1 text-[#003366]">{dir === "asc" ? "↑" : "↓"}</span>;
  }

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

  // Grupos exibidos no modal Inspetor de Duplicidades
  const gruposNoInspetor = useMemo(() => {
    if (!duplicidadeInspecionada) return [];
    if (duplicidadeInspecionada === "ALL") {
      return Array.from(gruposDuplicidadeUnidade.entries());
    }
    const lista = gruposDuplicidadeUnidade.get(duplicidadeInspecionada);
    return lista ? [[duplicidadeInspecionada, lista] as [string, ItemConsolidadoDetalhe[]]] : [];
  }, [duplicidadeInspecionada, gruposDuplicidadeUnidade]);

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900">
            {tituloSecao} ({itensAgrupados.length} item(ns) compilado(s))
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Itens idênticos são agrupados automaticamente no DFD Consolidado, ETP e TR. Clique nos
            cabeçalhos para ordenar. Toda padronização, alteração ou retirada técnica exige
            justificativa e fica registrada na timeline do item.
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

      {gruposDuplicidadeUnidade.size > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2.5 text-xs text-amber-950">
          <span>
            ⚠️ Foram detectados <strong>{gruposDuplicidadeUnidade.size}</strong> caso(s) em que o{" "}
            <strong>mesmo demandante e mesmo setor solicitante</strong> lançou o mesmo item mais de
            uma vez (pedidos de subsetores distintos não disparam alerta).
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setDuplicidadeInspecionada("ALL");
                setValidandoNaoDupChave(null);
              }}
              className="rounded-lg bg-amber-700 px-2.5 py-1 font-semibold text-white hover:bg-amber-800"
            >
              🔍 Inspecionar duplicidades
            </button>
            {somenteDuplicidades ? (
              <button
                type="button"
                onClick={() => {
                  setSomenteDuplicidades(false);
                  setFiltroItens("");
                }}
                className="rounded-lg bg-slate-800 px-2.5 py-1 font-semibold text-white hover:bg-slate-900"
              >
                ✕ Mostrar todos os itens
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setAba("ajustes");
                  setSomenteDuplicidades(true);
                }}
                className="rounded-lg border border-amber-400 bg-white px-2.5 py-1 font-semibold text-amber-900 hover:bg-amber-100"
              >
                Filtrar na tabela
              </button>
            )}
          </div>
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

      {/* ABA 1: TABELA COMPILADA (COM FILTRO, ORDENAÇÃO E MESCLAGEM EM LOTE) */}
      {aba === "compilado" && (
        <div className="space-y-3">
          {itensAgrupados.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 flex-1">
                <input
                  type="text"
                  value={filtroCompilado}
                  onChange={(e) => setFiltroCompilado(e.target.value)}
                  placeholder="Filtrar item compilado ou unidade demandante..."
                  className="w-full sm:w-96 rounded-xl border border-slate-300 px-3 py-1.5 text-xs focus:border-[#003366] focus:outline-none"
                />
                {filtroCompilado.trim().length > 0 && (
                  <button
                    type="button"
                    onClick={() => setFiltroCompilado("")}
                    className="rounded-xl bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-900 transition"
                  >
                    ✕ Limpar filtro
                  </button>
                )}
              </div>
              <span className="text-[11px] text-slate-500">
                Exibindo {itensAgrupadosOrdenados.length} de {itensAgrupados.length} item(ns)
                compilado(s)
              </span>
            </div>
          )}

          {podeEditar && selecionadosCompilados.size > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-300 bg-indigo-50 px-3.5 py-2.5 text-xs text-indigo-950">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-bold">
                  {selecionadosCompilados.size} item(ns) compilado(s) selecionado(s)
                </span>
                <span className="text-indigo-700">
                  ({itensSelecionadosDaCompilada.length} pedido(s) • Qtd. somada:{" "}
                  {formatarQuantidade(
                    itensSelecionadosDaCompilada.reduce((s, it) => s + it.quantidade, 0),
                  )}
                  )
                </span>
                {selecionadosCompilados.size < 2 && (
                  <span className="text-[11px] text-indigo-700 italic">
                    — marque mais 1 item para mesclar
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isPending || selecionadosCompilados.size < 2 || itensSelecionadosDaCompilada.length < 2}
                  onClick={() => abrirModalMesclagem(itensSelecionadosDaCompilada)}
                  className="rounded-xl bg-[#003366] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#002244] disabled:opacity-50 transition"
                >
                  🔗 Mesclar Selecionados
                </button>
                <button
                  type="button"
                  onClick={() => setSelecionadosCompilados(new Set())}
                  className="rounded-xl border border-indigo-300 bg-white px-2.5 py-1.5 text-xs font-medium text-indigo-900 hover:bg-indigo-100"
                >
                  Limpar seleção
                </button>
              </div>
            </div>
          )}

          {itensAgrupadosOrdenados.length === 0 ? (
            <p className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-6 text-center text-xs text-slate-500">
              {itensAgrupados.length === 0 ? (
                <>
                  Nenhum item ativo nesta demanda. Restaure um item na aba{" "}
                  <strong>Ajustar / Padronizar Itens</strong> ou devolva a demanda à PROAD.
                </>
              ) : (
                "Nenhum item compilado encontrado para o filtro informado."
              )}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase text-slate-600">
                  <tr>
                    {podeEditar && (
                      <th className="w-9 px-3 py-2 text-center">
                        <input
                          type="checkbox"
                          aria-label="Selecionar todos os itens compilados filtrados"
                          checked={
                            itensAgrupadosOrdenados.length > 0 &&
                            itensAgrupadosOrdenados.every((it) =>
                              selecionadosCompilados.has(normalizarChaveNome(it.nome)),
                            )
                          }
                          onChange={alternarTodosCompiladosFiltrados}
                          className="h-3.5 w-3.5 rounded border-slate-300 text-[#003366] cursor-pointer"
                        />
                      </th>
                    )}
                    <th className="px-3 py-2">#</th>
                    <th className="px-3 py-2">
                      <button
                        type="button"
                        onClick={() => alternarOrdCompilada("nome")}
                        className="inline-flex items-center font-semibold uppercase hover:text-[#003366]"
                      >
                        Item Compilado {setaOrdenacao(ordCompCol === "nome", ordCompDir)}
                      </button>
                    </th>
                    <th className="px-3 py-2">
                      <button
                        type="button"
                        onClick={() => alternarOrdCompilada("demandantes")}
                        className="inline-flex items-center font-semibold uppercase hover:text-[#003366]"
                      >
                        Demandantes (Qtd.) {setaOrdenacao(ordCompCol === "demandantes", ordCompDir)}
                      </button>
                    </th>
                    <th className="px-3 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => alternarOrdCompilada("quantidade")}
                        className="inline-flex items-center font-semibold uppercase hover:text-[#003366]"
                      >
                        Qtd. Total {setaOrdenacao(ordCompCol === "quantidade", ordCompDir)}
                      </button>
                    </th>
                    <th className="px-3 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => alternarOrdCompilada("valorUnit")}
                        className="inline-flex items-center font-semibold uppercase hover:text-[#003366]"
                      >
                        Valor Unit. {setaOrdenacao(ordCompCol === "valorUnit", ordCompDir)}
                      </button>
                    </th>
                    <th className="px-3 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => alternarOrdCompilada("valorTotal")}
                        className="inline-flex items-center font-semibold uppercase hover:text-[#003366]"
                      >
                        Valor Total {setaOrdenacao(ordCompCol === "valorTotal", ordCompDir)}
                      </button>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {itensAgrupadosOrdenados.map((it, idx) => {
                    const chave = normalizarChaveNome(it.nome);
                    const selecionado = selecionadosCompilados.has(chave);
                    return (
                      <tr
                        key={chave}
                        className={selecionado ? "bg-indigo-50/60 hover:bg-indigo-50" : "hover:bg-slate-50/70"}
                      >
                        {podeEditar && (
                          <td className="px-3 py-2 text-center align-top">
                            <input
                              type="checkbox"
                              aria-label={`Selecionar ${it.nome}`}
                              checked={selecionado}
                              onChange={() => alternarSelecaoCompilado(chave)}
                              className="h-3.5 w-3.5 rounded border-slate-300 text-[#003366] cursor-pointer mt-0.5"
                            />
                          </td>
                        )}
                        <td className="px-3 py-2 text-slate-400">{idx + 1}</td>
                        <td className="px-3 py-2 font-medium text-slate-900">{it.nome}</td>
                        <td className="px-3 py-2 text-slate-600">{it.demandantesTexto}</td>
                        <td className="px-3 py-2 text-right font-semibold text-slate-800">
                          {formatarQuantidade(it.quantidade)}
                        </td>
                        <td className="px-3 py-2 text-right text-slate-600">
                          <div>{it.valorUnit != null ? brl(it.valorUnit) : "—"}</div>
                          {it.valorUnitEtpPadronizado != null && (
                            <div
                              className="mt-0.5 inline-block rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-800 border border-indigo-200"
                              title="Valor unitário padrão definido na mesclagem para fins de ETP (valores originais dos DFDs preservados)"
                            >
                              ETP: {brl(it.valorUnitEtpPadronizado)}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right font-semibold text-slate-900">
                          {brl(it.valorTotal)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t border-slate-200 bg-slate-50 font-bold text-slate-900">
                    <td colSpan={podeEditar ? 6 : 5} className="px-3 py-2 text-right">
                      Total Consolidado (DFDs):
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

      {/* ABA 2: AJUSTE TÉCNICO ITEM A ITEM POR DEMANDANTE (COM ORDENAÇÃO + INSPETOR) */}
      {aba === "ajustes" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 flex-1">
              <input
                type="text"
                value={filtroItens}
                onChange={(e) => setFiltroItens(e.target.value)}
                placeholder="Filtrar por descrição, unidade demandante, setor ou nº DFD..."
                className="w-full sm:w-96 rounded-xl border border-slate-300 px-3 py-1.5 text-xs focus:border-[#003366] focus:outline-none"
              />
              {gruposDuplicidadeUnidade.size > 0 && !somenteDuplicidades && (
                <button
                  type="button"
                  onClick={() => setSomenteDuplicidades(true)}
                  className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 transition"
                >
                  ⚠️ Somente possíveis duplicidades ({gruposDuplicidadeUnidade.size})
                </button>
              )}
              {(somenteDuplicidades || filtroItens.trim().length > 0) && (
                <button
                  type="button"
                  onClick={() => {
                    setSomenteDuplicidades(false);
                    setFiltroItens("");
                  }}
                  className="rounded-xl bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-900 transition"
                >
                  ✕ Limpar filtro / Mostrar todos os itens
                </button>
              )}
            </div>
            <span className="text-[11px] text-slate-500">
              Exibindo {itensAtivosFiltradosEOrdenados.length} de {itensAtivos.length} item(ns)
              ativo(s)
            </span>
          </div>

          {podeEditar && selecionadosAjustes.size > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-300 bg-indigo-50 px-3.5 py-2.5 text-xs text-indigo-950">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-bold">
                  {selecionadosAjustes.size} item(ns) selecionado(s)
                </span>
                <span className="text-indigo-700">
                  (Qtd. somada:{" "}
                  {formatarQuantidade(
                    itensSelecionadosDosAjustes.reduce((s, it) => s + it.quantidade, 0),
                  )}
                  )
                </span>
                {selecionadosAjustes.size < 2 && (
                  <span className="text-[11px] text-indigo-700 italic">
                    — marque mais 1 item para mesclar
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isPending || itensSelecionadosDosAjustes.length < 2}
                  onClick={() => abrirModalMesclagem(itensSelecionadosDosAjustes)}
                  className="rounded-xl bg-[#003366] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#002244] disabled:opacity-50 transition"
                >
                  🔗 Mesclar Selecionados
                </button>
                <button
                  type="button"
                  onClick={() => setSelecionadosAjustes(new Set())}
                  className="rounded-xl border border-indigo-300 bg-white px-2.5 py-1.5 text-xs font-medium text-indigo-900 hover:bg-indigo-100"
                >
                  Limpar seleção
                </button>
              </div>
            </div>
          )}

          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase text-slate-600">
                <tr>
                  {podeEditar && (
                    <th className="w-9 px-3 py-2 text-center">
                      <input
                        type="checkbox"
                        aria-label="Selecionar todos os itens filtrados"
                        checked={
                          itensAtivosFiltradosEOrdenados.length > 0 &&
                          itensAtivosFiltradosEOrdenados.every((it) =>
                            selecionadosAjustes.has(`${it.origem}:${it.id}`),
                          )
                        }
                        onChange={alternarTodosAjustesFiltrados}
                        className="h-3.5 w-3.5 rounded border-slate-300 text-[#003366] cursor-pointer"
                      />
                    </th>
                  )}
                  <th className="px-3 py-2">
                    <button
                      type="button"
                      onClick={() => alternarOrdAjuste("nome")}
                      className="inline-flex items-center font-semibold uppercase hover:text-[#003366]"
                    >
                      Item / Especificação {setaOrdenacao(ordAjCol === "nome", ordAjDir)}
                    </button>
                  </th>
                  <th className="px-3 py-2">
                    <button
                      type="button"
                      onClick={() => alternarOrdAjuste("unidade")}
                      className="inline-flex items-center font-semibold uppercase hover:text-[#003366]"
                    >
                      Demandante {setaOrdenacao(ordAjCol === "unidade", ordAjDir)}
                    </button>
                  </th>
                  <th className="px-3 py-2 text-right">
                    <button
                      type="button"
                      onClick={() => alternarOrdAjuste("quantidade")}
                      className="inline-flex items-center font-semibold uppercase hover:text-[#003366]"
                    >
                      Qtd. {setaOrdenacao(ordAjCol === "quantidade", ordAjDir)}
                    </button>
                  </th>
                  <th className="px-3 py-2 text-right">
                    <button
                      type="button"
                      onClick={() => alternarOrdAjuste("valorUnit")}
                      className="inline-flex items-center font-semibold uppercase hover:text-[#003366]"
                    >
                      Valor Unit. {setaOrdenacao(ordAjCol === "valorUnit", ordAjDir)}
                    </button>
                  </th>
                  <th className="px-3 py-2 text-right">
                    <button
                      type="button"
                      onClick={() => alternarOrdAjuste("valorTotal")}
                      className="inline-flex items-center font-semibold uppercase hover:text-[#003366]"
                    >
                      Total {setaOrdenacao(ordAjCol === "valorTotal", ordAjDir)}
                    </button>
                  </th>
                  <th className="px-3 py-2 text-right">Ações Técnicas</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {itensAtivosFiltradosEOrdenados.map((it) => {
                  const chaveDup = chaveDuplicidadeSetor(
                    it.unidadeNome,
                    it.setorSolicitante,
                    it.nome,
                  );
                  const ocorrenciasDup = gruposDuplicidadeUnidade.get(chaveDup);
                  const chaveSelecao = `${it.origem}:${it.id}`;
                  const selecionado = selecionadosAjustes.has(chaveSelecao);

                  return (
                    <tr
                      key={chaveSelecao}
                      className={selecionado ? "bg-indigo-50/60 hover:bg-indigo-50" : "hover:bg-slate-50/70"}
                    >
                      {podeEditar && (
                        <td className="px-3 py-2.5 text-center align-top">
                          <input
                            type="checkbox"
                            aria-label={`Selecionar ${it.nome} (${it.unidadeNome})`}
                            checked={selecionado}
                            onChange={() => alternarSelecaoAjuste(chaveSelecao)}
                            className="h-3.5 w-3.5 rounded border-slate-300 text-[#003366] cursor-pointer mt-0.5"
                          />
                        </td>
                      )}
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
                          {ocorrenciasDup && (
                            <button
                              type="button"
                              onClick={() => setDuplicidadeInspecionada(chaveDup)}
                              className="rounded bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-950 border border-amber-400 hover:bg-amber-200 transition cursor-pointer"
                              title="Clique para comparar todas as ocorrências deste item neste mesmo demandante/setor"
                            >
                              ⚠️ Possível duplicidade neste setor ({ocorrenciasDup.length}x) —
                              clique para comparar
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 align-top text-slate-700">
                        <div className="font-medium text-slate-800">{it.unidadeNome}</div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[10px] text-slate-500">
                          {it.dfdNumero && <span>DFD nº {it.dfdNumero}</span>}
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-600">
                            {labelEnquadramento(it.enquadramento)}
                          </span>
                          {it.setorSolicitante && it.setorSolicitante !== it.unidadeNome && (
                            <span className="text-slate-500">• {it.setorSolicitante}</span>
                          )}
                        </div>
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
                                  setCienteCatalogo(false);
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
                                  setCienteEdicao(false);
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
                                  setCienteExclusao(false);
                                }}
                                className="rounded-lg border border-red-200 bg-red-50 px-2 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
                                title="Retirar item da licitação mediante justificativa obrigatória"
                              >
                                🗑 Retirar
                              </button>
                              {isAdmin &&
                                it.origem === "dfd" &&
                                categoriasDisponiveis.length > 0 && (
                                  <button
                                    type="button"
                                    disabled={isPending}
                                    onClick={() => {
                                      setModalRecategorizarItem(it);
                                      setNovaCategoriaDestinoId("");
                                      setJustificativaRecat("");
                                    }}
                                    className="rounded-lg border border-purple-200 bg-purple-50 px-2 py-1 text-[11px] font-semibold text-purple-800 hover:bg-purple-100 disabled:opacity-50"
                                    title="Ação exclusiva PROAD: mover este item para outra categoria e sincronizar origem e destino"
                                  >
                                    🔀 Categoria
                                  </button>
                                )}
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
                          Demandante: <strong>{it.unidadeNome}</strong>
                          {it.dfdNumero ? ` (DFD nº ${it.dfdNumero})` : ""} • Qtd.:{" "}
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

      {/* MODAL INSPETOR COMPARATIVO DE DUPLICIDADES NA MESMA UNIDADE */}
      {duplicidadeInspecionada && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDuplicidadeInspecionada(null);
          }}
        >
          <div className="w-full max-w-3xl rounded-2xl bg-white p-5 shadow-xl space-y-4 max-h-[88vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-amber-950">
                  🔍 Inspetor de Possíveis Duplicidades na Mesma Unidade
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  Este alerta indica que a <strong>mesma unidade demandante</strong> possui 2 ou
                  mais lançamentos do mesmo item nesta consolidação. Compare o nº do DFD, o setor
                  interno, a fonte (enquadramento) e a justificativa para decidir se é duplicidade
                  ou pedido legítimo.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDuplicidadeInspecionada(null)}
                className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs text-slate-600 hover:bg-slate-50"
              >
                Fechar
              </button>
            </div>

            {gruposNoInspetor.length === 0 ? (
              <p className="rounded-xl bg-emerald-50 px-4 py-4 text-center text-xs font-medium text-emerald-800">
                ✅ Nenhuma duplicidade pendente para este item!
              </p>
            ) : (
              <div className="space-y-4">
                {gruposNoInspetor.map(([chave, lista]) => {
                  const primeiro = lista[0];
                  const dfdsDistintos = new Set(lista.map((x) => x.dfdNumero ?? x.id)).size;
                  const enqDistintos = new Set(lista.map((x) => labelEnquadramento(x.enquadramento)))
                    .size;
                  const setoresDistintos = new Set(
                    lista.map((x) => (x.setorSolicitante || "").trim()).filter(Boolean),
                  ).size;
                  const somaQtd = lista.reduce((s, x) => s + x.quantidade, 0);
                  const somaVal = lista.reduce((s, x) => s + x.valorTotal, 0);

                  return (
                    <div
                      key={chave}
                      className="rounded-xl border border-amber-200 bg-amber-50/40 p-3.5 space-y-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="text-xs font-bold text-slate-900">{primeiro.nome}</div>
                          <div className="text-[11px] text-slate-600">
                            Unidade: <strong>{primeiro.unidadeNome}</strong>
                            {primeiro.setorSolicitante &&
                            primeiro.setorSolicitante.trim().toLowerCase() !==
                              primeiro.unidadeNome.trim().toLowerCase() ? (
                              <>
                                {" "}
                                • Setor: <strong>{primeiro.setorSolicitante}</strong>
                              </>
                            ) : null}{" "}
                            • <strong>{lista.length} ocorrências</strong> • Soma:{" "}
                            <strong>{formatarQuantidade(somaQtd)} un.</strong> ({brl(somaVal)})
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {dfdsDistintos === 1 ? (
                            <span className="rounded-full bg-red-100 border border-red-300 px-2 py-0.5 text-[10px] font-semibold text-red-800">
                              Mesmo DFD (alta chance de duplicidade)
                            </span>
                          ) : (
                            <span className="rounded-full bg-amber-100 border border-amber-300 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
                              {dfdsDistintos} DFDs distintos
                            </span>
                          )}
                          {enqDistintos > 1 && (
                            <span className="rounded-full bg-blue-100 border border-blue-300 px-2 py-0.5 text-[10px] font-semibold text-blue-900">
                              Fontes/cotas diferentes ({enqDistintos})
                            </span>
                          )}
                          {setoresDistintos > 1 && (
                            <span className="rounded-full bg-emerald-100 border border-emerald-300 px-2 py-0.5 text-[10px] font-semibold text-emerald-900">
                              Setores internos distintos ({setoresDistintos})
                            </span>
                          )}
                          {podeEditar && (
                            <button
                              type="button"
                              onClick={() => {
                                setValidandoNaoDupChave(chave);
                                setJustificativaNaoDup(
                                  `Confirmado pelo Setor Técnico: pedidos distintos e legítimos na unidade ${primeiro.unidadeNome}, mantidos integralmente na contratação.`,
                                );
                              }}
                              className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-emerald-700 shadow-xs"
                            >
                              ✅ Confirmar que NÃO é duplicata (manter todos)
                            </button>
                          )}
                        </div>
                      </div>

                      {validandoNaoDupChave === chave && (
                        <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-3 space-y-2 text-xs">
                          <div className="font-semibold text-emerald-950">
                            ✅ Manter todas as {lista.length} ocorrências na licitação (NÃO é
                            duplicata)
                          </div>
                          <p className="text-[11px] text-emerald-800">
                            Nenhum item será excluído. Os quantitativos continuarão somados
                            normalmente no DFD Consolidado, ETP e TR, o alerta de duplicidade será
                            encerrado para este grupo e esta conferência ficará gravada na timeline.
                          </p>
                          <textarea
                            rows={2}
                            value={justificativaNaoDup}
                            onChange={(e) => setJustificativaNaoDup(e.target.value)}
                            className="w-full rounded-lg border border-emerald-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                          />
                          <div className="flex justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setValidandoNaoDupChave(null)}
                              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] text-slate-700"
                            >
                              Cancelar
                            </button>
                            <button
                              type="button"
                              disabled={isPending || justificativaNaoDup.trim().length < 5}
                              onClick={() =>
                                executarAcao(
                                  () =>
                                    validarNaoDuplicidadeGrupoAction({
                                      consolidacaoId,
                                      itens: lista.map((x) => ({ origem: x.origem, id: x.id })),
                                      justificativa: justificativaNaoDup,
                                    }),
                                  "Conferência registrada na timeline: pedidos mantidos integralmente e alerta encerrado!",
                                  () => {
                                    setValidandoNaoDupChave(null);
                                    if (gruposNoInspetor.length <= 1) {
                                      setDuplicidadeInspecionada(null);
                                    }
                                  },
                                )
                              }
                              className="rounded-lg bg-emerald-700 px-3 py-1 text-[11px] font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
                            >
                              {isPending ? "Registrando..." : "Confirmar e Manter Todos"}
                            </button>
                          </div>
                        </div>
                      )}

                      <div className="grid grid-cols-1 gap-2.5">
                        {lista.map((oc, idxOc) => {
                          const outrosDfds = lista
                            .filter((x) => x.id !== oc.id && x.dfdNumero)
                            .map((x) => `DFD nº ${x.dfdNumero}`);
                          const sugestaoJust =
                            outrosDfds.length > 0
                              ? `Duplicidade identificada na unidade ${oc.unidadeNome}: mesmo item já contemplado em ${outrosDfds.join(", ")}.`
                              : `Item lançado em duplicidade na unidade ${oc.unidadeNome}.`;

                          return (
                            <div
                              key={`${oc.origem}:${oc.id}`}
                              className="rounded-xl border border-slate-200 bg-white p-3 text-xs space-y-1.5"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-bold text-white">
                                    Ocorrência #{idxOc + 1}
                                  </span>
                                  {oc.dfdNumero ? (
                                    <span className="rounded bg-slate-100 border border-slate-200 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-800">
                                      DFD nº {oc.dfdNumero}
                                    </span>
                                  ) : (
                                    <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600">
                                      Inclusão Técnica
                                    </span>
                                  )}
                                  <span className="rounded bg-blue-50 border border-blue-200 px-2 py-0.5 text-[10px] font-semibold text-blue-800">
                                    {labelEnquadramento(oc.enquadramento)}
                                  </span>
                                  {oc.setorSolicitante && (
                                    <span className="rounded bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-medium text-emerald-800">
                                      Setor: {oc.setorSolicitante}
                                    </span>
                                  )}
                                </div>
                                <div className="font-semibold text-slate-900">
                                  Qtd.: {formatarQuantidade(oc.quantidade)} •{" "}
                                  {brl(oc.valorTotal)}
                                </div>
                              </div>

                              {oc.dfdDescricao && (
                                <p className="text-[11px] text-slate-600">
                                  <strong>Objeto do DFD:</strong> {oc.dfdDescricao}
                                </p>
                              )}
                              {oc.correlacao && (
                                <p className="text-[11px] text-slate-600">
                                  <strong>Justificativa / Aplicação informada:</strong>{" "}
                                  {oc.correlacao}
                                </p>
                              )}

                              <div className="pt-1 flex flex-wrap items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => abrirTimeline(oc)}
                                  className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-100"
                                >
                                  🕒 Timeline
                                </button>
                                {podeEditar && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setDuplicidadeInspecionada(null);
                                        setModalEditarItem(oc);
                                        setNovaDescricao(oc.nome);
                                        setNovaQuantidade(String(oc.quantidade));
                                        setUnificadoDeOutro(false);
                                        setJustificativaEdicao("");
                                        setCienteEdicao(false);
                                      }}
                                      className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                                    >
                                      ✏️ Editar Qtd./Descrição
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setDuplicidadeInspecionada(null);
                                        setModalExcluirItem(oc);
                                        setJustificativaExclusao(sugestaoJust);
                                        setCienteExclusao(false);
                                      }}
                                      title="Elimina apenas esta ocorrência da licitação (use somente se confirmar que é cópia duplicada)"
                                      className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-100"
                                    >
                                      🗑 Excluir este pedido (é duplicata)
                                    </button>
                                  </>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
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

            <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 space-y-2">
              <p>
                <strong>⚠️ Consequência desta ação:</strong> se você padronizar este item pelo
                catálogo, a licitação (DFD Consolidado, ETP e TR) passará a considerar o{" "}
                <strong>novo item do catálogo e seu valor unitário de referência</strong> em
                substituição ao pedido original. O histórico completo permanece registrado na
                timeline.
              </p>
              <label className="flex items-start gap-2 font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={cienteCatalogo}
                  onChange={(e) => setCienteCatalogo(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  Estou ciente de que a licitação adotará o novo item e o valor unitário de
                  referência do catálogo.
                </span>
              </label>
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
                  isPending ||
                  !catalogoSelecionadoId ||
                  justificativaCatalogo.trim().length < 5 ||
                  !cienteCatalogo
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

            <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 space-y-2">
              <p>
                <strong>⚠️ Consequência desta ação:</strong> se você alterar este item, a licitação
                (DFD Consolidado, ETP e TR) passará a considerar a{" "}
                <strong>nova descrição e quantidade informadas</strong> em substituição ao texto
                demandado originalmente. O histórico permanece na timeline.
              </p>
              <label className="flex items-start gap-2 font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={cienteEdicao}
                  onChange={(e) => setCienteEdicao(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  Estou ciente de que a licitação considerará a nova descrição/quantidade informada.
                </span>
              </label>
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
                  justificativaEdicao.trim().length < 5 ||
                  !cienteEdicao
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
                <strong>{modalExcluirItem.unidadeNome}</strong>
                {modalExcluirItem.dfdNumero ? ` (DFD nº ${modalExcluirItem.dfdNumero})` : ""} •
                Qtd.: {formatarQuantidade(modalExcluirItem.quantidade)}.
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

            <div className="rounded-xl border border-red-300 bg-red-50 p-3 text-xs text-red-950 space-y-2">
              <p>
                <strong>⚠️ Atenção às consequências:</strong> se você excluir/retirar este item, ele{" "}
                <strong>NÃO será licitado</strong> e deixará de constar no DFD Consolidado, no ETP e
                no Termo de Referência (ficando registrado na timeline do demandante como retirado
                tecnicamente).
              </p>
              <label className="flex items-start gap-2 font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={cienteExclusao}
                  onChange={(e) => setCienteExclusao(e.target.checked)}
                  className="mt-0.5"
                />
                <span>Estou ciente de que este item NÃO será licitado.</span>
              </label>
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
                disabled={isPending || justificativaExclusao.trim().length < 8 || !cienteExclusao}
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

      {/* MODAL 6 (PROAD / ADMIN): MOVER ITEM DE CATEGORIA COM SINCRONIZAÇÃO ORIGEM + DESTINO */}
      {isAdmin && modalRecategorizarItem && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isPending) setModalRecategorizarItem(null);
          }}
        >
          <div className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-xl space-y-4">
            <div>
              <h3 className="text-sm font-bold text-purple-950">
                🔀 Mover Item para Outra Categoria (PROAD)
              </h3>
              <p className="text-xs text-slate-600 mt-1">
                Item: <strong>{modalRecategorizarItem.nome}</strong> — Demandante:{" "}
                <strong>{modalRecategorizarItem.unidadeNome}</strong> (Categoria atual:{" "}
                <strong>{categoriaNome}</strong>).
              </p>
            </div>

            <div className="rounded-xl border border-indigo-200 bg-indigo-50 p-3 text-[11px] text-indigo-950 space-y-1">
              <p>
                <strong>O que acontecerá automaticamente:</strong>
              </p>
              <ul className="list-disc pl-4 space-y-0.5">
                <li>
                  O item sairá de <strong>{categoriaNome}</strong> e será vinculado à categoria de
                  destino (com registro na timeline e mantendo o DFD aprovado).
                </li>
                <li>
                  <strong>Todos os atos técnicos já feitos</strong> (validações de duplicatas,
                  exclusões justificadas, revisões do DFD e especificações) serão{" "}
                  <strong>100% preservados</strong>.
                </li>
                <li>
                  Tanto a demanda de origem quanto a de destino (se aberta) serão colocadas em{" "}
                  <strong>Pendentes de Encaminhamento</strong> em <em>Encaminhamento aos Setores</em>{" "}
                  para que você confira e reencaminhe ambas com segurança.
                </li>
              </ul>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Categoria de destino *
              </label>
              <select
                value={novaCategoriaDestinoId}
                onChange={(e) => setNovaCategoriaDestinoId(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-800"
              >
                <option value="">Selecione a nova categoria...</option>
                {categoriasDisponiveis
                  .filter((c) => c.id !== categoriaId)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nome}
                      {c.setorTecnicoNome ? ` — Setor: ${c.setorTecnicoNome}` : ""}
                    </option>
                  ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Justificativa administrativa (obrigatória — gravada na timeline) *
              </label>
              <textarea
                rows={3}
                value={justificativaRecat}
                onChange={(e) => setJustificativaRecat(e.target.value)}
                placeholder="Ex.: Item pertence à categoria Áudio e Vídeo (competência da Comissão de TV e Rádio), não Informática."
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={isPending}
                onClick={() => setModalRecategorizarItem(null)}
                className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={
                  isPending || !novaCategoriaDestinoId || justificativaRecat.trim().length < 5
                }
                onClick={() => {
                  const alvo = modalRecategorizarItem;
                  const catDestId = novaCategoriaDestinoId;
                  const just = justificativaRecat;
                  setErro(null);
                  setSucesso(null);
                  startTransition(async () => {
                    try {
                      const res = await recategorizarItemAdminAction({
                        consolidacaoId,
                        itemDfdId: alvo.id,
                        novaCategoriaId: catDestId,
                        justificativa: just,
                      });
                      setModalRecategorizarItem(null);
                      setNovaCategoriaDestinoId("");
                      setJustificativaRecat("");
                      setSucesso(
                        res.destinoRevertidoParaReencaminhamento
                          ? `Item movido para "${res.categoriaDestinoNome}"! Ambas as demandas (${res.categoriaOrigemNome} e ${res.categoriaDestinoNome}) foram colocadas em Pendentes de Encaminhamento com todos os atos técnicos preservados.`
                          : res.destinoJaAvancadoVirouComplementar
                            ? `Item movido para "${res.categoriaDestinoNome}" como demanda complementar pendente (o processo já avançado de ${res.categoriaDestinoNome} não foi alterado).`
                            : `Item movido para "${res.categoriaDestinoNome}" e disponível em Pendentes de Encaminhamento!`,
                      );
                      router.refresh();
                    } catch (e) {
                      setErro(e instanceof Error ? e.message : "Erro ao mover item de categoria.");
                    }
                  });
                }}
                className="rounded-xl bg-purple-700 px-4 py-1.5 text-xs font-bold text-white hover:bg-purple-800 disabled:opacity-50"
              >
                {isPending ? "Movendo..." : "Confirmar Mudança de Categoria"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 6: MESCLAGEM EM LOTE (TABELA COMPILADA / AJUSTAR ITENS) */}
      {modalMesclarItens && resumoModalMesclar && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setModalMesclarItens(null);
          }}
        >
          <div className="w-full max-w-2xl rounded-2xl bg-white p-5 shadow-xl space-y-4 max-h-[92vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  🔗 Mesclar Itens em Lote ({modalMesclarItens.length} pedido(s) selecionado(s))
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Os pedidos selecionados serão unificados sob uma única descrição para a
                  licitação. Os valores dos DFDs originais e das cotas das unidades permanecem
                  intactos.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalMesclarItens(null)}
                className="rounded-lg border border-slate-200 px-2 py-1 text-xs text-slate-600 hover:bg-slate-50"
              >
                Fechar
              </button>
            </div>

            {/* 1. Escolha da descrição final */}
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-700">
                1. Escolha qual descrição adotar (ou edite abaixo) *
              </label>
              <div className="max-h-36 overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100">
                {resumoModalMesclar.nomesDistintos.map((n) => {
                  const ativo = mesclarDescricaoFinal.trim() === n.nome;
                  return (
                    <label
                      key={n.nome}
                      className={`flex items-start justify-between gap-2 px-3 py-2 text-xs cursor-pointer transition ${
                        ativo ? "bg-indigo-50 text-[#003366] font-semibold" : "hover:bg-slate-50 text-slate-800"
                      }`}
                    >
                      <span className="flex items-start gap-2">
                        <input
                          type="radio"
                          name="mesclarNomeBase"
                          checked={ativo}
                          onChange={() => setMesclarDescricaoFinal(n.nome)}
                          className="mt-0.5"
                        />
                        <span>{n.nome}</span>
                      </span>
                      <span className="shrink-0 text-[11px] font-mono text-slate-500">
                        {n.ocorrencias} ped. • Qtd. {formatarQuantidade(n.qtdTotal)}
                      </span>
                    </label>
                  );
                })}
              </div>
              <textarea
                rows={2}
                value={mesclarDescricaoFinal}
                onChange={(e) => setMesclarDescricaoFinal(e.target.value)}
                placeholder="Descrição final padronizada do item unificado..."
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-[#003366] focus:outline-none"
              />
            </div>

            {/* 2. Critério de Valor Unitário Padrão para fins de ETP */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5">
              <div>
                <div className="text-xs font-semibold text-slate-800">
                  2. Valor unitário padrão para fins de ETP (preserva os valores dos DFDs originais)
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Nenhuma cota ou DFD original será alterado. Defina abaixo qual valor unitário
                  servirá como referência no ETP e ficará registrado na timeline de cada item:
                </p>
              </div>

              <div className="space-y-2 text-xs">
                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="mesclarModoValor"
                    checked={mesclarModoValor === "MEDIA"}
                    onChange={() => setMesclarModoValor("MEDIA")}
                    className="mt-0.5"
                  />
                  <span>
                    <strong>Média ponderada dos DFDs</strong> —{" "}
                    <span className="font-mono font-semibold text-emerald-700">
                      {brl(resumoModalMesclar.mediaPonderada)}
                    </span>{" "}
                    <span className="text-slate-500">(padrão automático do agrupamento)</span>
                  </span>
                </label>

                {resumoModalMesclar.valoresDistintos.length > 0 && (
                  <div className="space-y-1.5">
                    <label className="flex items-start gap-2 cursor-pointer">
                      <input
                        type="radio"
                        name="mesclarModoValor"
                        checked={mesclarModoValor === "ITEM"}
                        onChange={() => setMesclarModoValor("ITEM")}
                        className="mt-0.5"
                      />
                      <span>
                        <strong>Escolher o valor de um dos itens selecionados</strong>
                      </span>
                    </label>
                    {mesclarModoValor === "ITEM" && (
                      <div className="ml-5">
                        <select
                          value={mesclarValorItemEscolhido}
                          onChange={(e) => setMesclarValorItemEscolhido(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                        >
                          {resumoModalMesclar.valoresDistintos.map((v) => (
                            <option key={v.valor} value={String(v.valor)}>
                              {brl(v.valor)} — {v.exemplos[0].slice(0, 75)}
                              {v.exemplos.length > 1 ? ` (+${v.exemplos.length - 1})` : ""}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                )}

                <div className="space-y-1.5">
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="mesclarModoValor"
                      checked={mesclarModoValor === "MANUAL"}
                      onChange={() => setMesclarModoValor("MANUAL")}
                      className="mt-0.5"
                    />
                    <span>
                      <strong>Atribuir um valor manualmente para o ETP</strong>
                    </span>
                  </label>
                  {mesclarModoValor === "MANUAL" && (
                    <div className="ml-5 flex items-center gap-2">
                      <span className="text-xs font-semibold text-slate-600">R$</span>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={mesclarValorManual}
                        onChange={(e) => setMesclarValorManual(e.target.value)}
                        placeholder="Ex.: 14,50"
                        className="w-40 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono focus:border-[#003366] focus:outline-none"
                      />
                      <span className="text-[11px] text-slate-500">
                        (aplicado apenas ao ETP e registrado na timeline)
                      </span>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Prévia do resultado */}
            <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-3 text-xs text-blue-950 space-y-1">
              <div className="font-bold">Prévia após mesclagem:</div>
              <div>
                <strong>Item único:</strong> {mesclarDescricaoFinal.trim() || "—"}
              </div>
              <div>
                <strong>Qtd. Total:</strong> {formatarQuantidade(resumoModalMesclar.qtdTotal)} •{" "}
                <strong>Demandantes:</strong> {resumoModalMesclar.demandantesTexto}
              </div>
              <div>
                <strong>Total preservado nos DFDs (Cotas):</strong>{" "}
                <span className="font-mono font-semibold">
                  {brl(resumoModalMesclar.valorTotalDfds)}
                </span>{" "}
                <span className="text-blue-800">(R$ 0,00 de alteração)</span>
              </div>
              <div>
                <strong>Valor padrão p/ ETP:</strong>{" "}
                {resumoModalMesclar.valorEtpEfetivo != null ? (
                  <>
                    <span className="font-mono font-semibold text-indigo-900">
                      {brl(resumoModalMesclar.valorEtpEfetivo)}
                    </span>{" "}
                    (Total estimado ETP:{" "}
                    <span className="font-mono font-semibold">
                      {brl(resumoModalMesclar.valorTotalEtpEfetivo ?? 0)}
                    </span>
                    )
                  </>
                ) : (
                  <span className="text-red-700 font-semibold">informe um valor válido</span>
                )}
              </div>
            </div>

            {/* 3. Justificativa única padrão (editável) */}
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                3. Justificativa única (padrão pré-preenchido — editável, gravada na timeline de
                todos os itens mesclados) *
              </label>
              <textarea
                rows={3}
                value={mesclarJustificativa}
                onChange={(e) => setMesclarJustificativa(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-[#003366] focus:outline-none"
              />
            </div>

            <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
              <label className="flex items-start gap-2 font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={mesclarCiente}
                  onChange={(e) => setMesclarCiente(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  Confirmo a mesclagem dos {modalMesclarItens.length} pedido(s) sob a descrição
                  unificada acima, preservando os valores originais dos DFDs e registrando o valor
                  padrão para o ETP na timeline de auditoria.
                </span>
              </label>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setModalMesclarItens(null)}
                className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={
                  isPending ||
                  mesclarDescricaoFinal.trim().length < 3 ||
                  mesclarJustificativa.trim().length < 5 ||
                  resumoModalMesclar.valorEtpEfetivo == null ||
                  !mesclarCiente
                }
                onClick={() => {
                  const itensPayload = modalMesclarItens.map((it) => ({
                    origem: it.origem,
                    id: it.id,
                  }));
                  const valorEtp = resumoModalMesclar.valorEtpEfetivo;
                  executarAcao(
                    async () => {
                      await mesclarItensConsolidacaoEmLoteAction({
                        consolidacaoId,
                        itens: itensPayload,
                        descricaoFinal: mesclarDescricaoFinal,
                        modoValorEtp: mesclarModoValor,
                        valorUnitarioEtp: valorEtp,
                        justificativa: mesclarJustificativa,
                      });
                    },
                    `${itensPayload.length} item(ns) mesclado(s) com sucesso em "${mesclarDescricaoFinal.trim()}" (DFDs originais preservados e histórico gravado na timeline)!`,
                    () => {
                      setModalMesclarItens(null);
                      setSelecionadosCompilados(new Set());
                      setSelecionadosAjustes(new Set());
                    },
                  );
                }}
                className="rounded-xl bg-[#003366] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#002244] disabled:opacity-50"
              >
                {isPending ? "Mesclando..." : "Confirmar Mesclagem"}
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
