"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Edit3,
  Layers,
  Link2,
  Link2Off,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { brl } from "@/lib/formato";
import {
  alternarAtivoRecorrenteAction,
  alternarTodosCategoriaRecorrenteAction,
  aplicarCargaInicialRecorrentesAction,
  excluirDemandaRecorrenteAction,
  liberarUnidadeNaCategoriaAction,
  salvarDemandaRecorrenteAction,
  sincronizarTodasRecorrentesComSgcAction,
  vincularSgcDemandaRecorrenteAction,
} from "@/lib/actions/recorrentes";
import type {
  Enquadramento,
  ModoRestricao,
  ModoReplicacaoRecorrente,
  ModoServico,
  TipoCategoria,
  TipoDemanda,
} from "@prisma/client";

export interface CategoriaRecorrenteDTO {
  id: string;
  nome: string;
  tipo: TipoCategoria;
  modoServico: ModoServico;
  semItem: boolean;
  setorTecnicoId: string | null;
  setorTecnicoNome: string | null;
  restricaoModo: ModoRestricao;
  unidadesRestritasIds: string[];
  unidadesRestritasNomes: string[];
}

export interface RecorrenteDTO {
  id: string;
  ativo: boolean;
  categoriaId: string;
  categoriaNome: string;
  unidadeId: string;
  unidadeNome: string;
  titulo: string;
  justificativaBase: string | null;
  tipoDemanda: TipoDemanda;
  enquadramentoPadrao: Enquadramento;
  modoReplicacao: ModoReplicacaoRecorrente;
  valorReferencia: number | null;
  origemDfdId: string | null;
  ordem: number;
  observacoes: string | null;
  sgcContratoId: string | null;
  sgcRascunhoId: string | null;
  sgcOrigemVinculo: string | null;
  sgcNumeroContrato: string | null;
  sgcProcessoSei: string | null;
  sgcFornecedorNome: string | null;
  sgcFornecedorCnpj: string | null;
  sgcStatusContrato: string | null;
  sgcVigenciaInicio: string | null;
  sgcVigenciaFim: string | null;
  sgcValorAnualizado: number | null;
  sgcAnosVigencia: number | null;
  sgcSincronizadoEm: string | null;
}

export interface OpcaoSgcRecorrenteDTO {
  id: string;
  origem: "CONTRATO" | "RASCUNHO";
  numeroContrato: string;
  processoSeiMae: string;
  objeto: string;
  fornecedorNome: string;
  fornecedorCnpj: string;
  status: string;
  vigenciaInicio: string | null;
  vigenciaFim: string | null;
  valorGlobal: number;
  valorAnualizado: number;
  anosVigencia: number;
  pcaRecorrenteId: string | null;
  pcaRecorrenteTitulo: string | null;
}

export interface DfdRefDTO {
  id: string;
  ano: number;
  numero: number;
  descricaoSumaria: string;
  justificativa: string;
  tipoDemanda: TipoDemanda;
  unidadeId: string;
  unidadeNome: string;
  categoriasIds: string[];
  valorTotal: number;
  qtdItens: number;
  valorPorCategoria: Record<string, number>;
  qtdPorCategoria: Record<string, number>;
}

interface Props {
  anoMinimoGeracao: number;
  categorias: CategoriaRecorrenteDTO[];
  unidades: { id: string; nome: string }[];
  setoresTecnicos: { id: string; nome: string }[];
  recorrentes: RecorrenteDTO[];
  dfdsReferencia: DfdRefDTO[];
  sgcConectado: boolean;
  sgcOpcoes: OpcaoSgcRecorrenteDTO[];
}

function temConflitoVisibilidade(
  cat: CategoriaRecorrenteDTO | undefined,
  unidadeId: string,
): boolean {
  if (!cat || !unidadeId) return false;
  if (cat.restricaoModo === "TODAS") return false;
  const naLista = cat.unidadesRestritasIds.includes(unidadeId);
  return cat.restricaoModo === "SOMENTE" ? !naLista : naLista;
}

export default function DemandasRecorrentesClient({
  anoMinimoGeracao,
  categorias,
  unidades,
  setoresTecnicos,
  recorrentes,
  dfdsReferencia,
  sgcConectado,
  sgcOpcoes,
}: Props) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [aba, setAba] = useState<"CATEGORIAS" | "UNIDADES">("CATEGORIAS");
  const [busca, setBusca] = useState("");
  const [filtroStatus, setFiltroStatus] = useState<
    "TODAS" | "COM_RECORRENCIA" | "SEM_RECORRENCIA" | "CONFLITO" | "VINCULADAS_SGC"
  >("TODAS");
  const [filtroSetorId, setFiltroSetorId] = useState("");
  const [filtroUnidadeId, setFiltroUnidadeId] = useState("");
  const [expandidas, setExpandidas] = useState<Record<string, boolean>>({});
  const [feedback, setFeedback] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(
    null,
  );

  // Modal de Vínculo Bidirecional PCA ↔ SGC
  const [modalSgcRecorrente, setModalSgcRecorrente] = useState<RecorrenteDTO | null>(null);
  const [buscaSgc, setBuscaSgc] = useState("");
  const [filtroOrigemSgc, setFiltroOrigemSgc] = useState<"TODOS" | "CONTRATO" | "RASCUNHO">("TODOS");

  // Estado do modal Criar / Editar
  const [modalAberto, setModalAberto] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [formCategoriaId, setFormCategoriaId] = useState("");
  const [formUnidadeId, setFormUnidadeId] = useState("");
  const [formOrigemDfdId, setFormOrigemDfdId] = useState("");
  const [formTitulo, setFormTitulo] = useState("");
  const [formJustificativa, setFormJustificativa] = useState("");
  const [formTipoDemanda, setFormTipoDemanda] = useState<TipoDemanda>("RENOVACAO");
  const [formEnquadramento, setFormEnquadramento] = useState<Enquadramento>("GERAL");
  const [formModoReplicacao, setFormModoReplicacao] =
    useState<ModoReplicacaoRecorrente>("OBJETO_VALOR");
  const [formValorRef, setFormValorRef] = useState("");
  const [formObservacoes, setFormObservacoes] = useState("");
  const [formAtivo, setFormAtivo] = useState(true);
  const [formLiberarVisib, setFormLiberarVisib] = useState(true);

  const catPorId = useMemo(
    () => new Map(categorias.map((c) => [c.id, c])),
    [categorias],
  );
  const dfdRefPorId = useMemo(
    () => new Map(dfdsReferencia.map((d) => [d.id, d])),
    [dfdsReferencia],
  );

  const recorrentesPorCat = useMemo(() => {
    const mapa = new Map<string, RecorrenteDTO[]>();
    for (const r of recorrentes) {
      const arr = mapa.get(r.categoriaId) ?? [];
      arr.push(r);
      mapa.set(r.categoriaId, arr);
    }
    return mapa;
  }, [recorrentes]);

  // Métricas resumidas
  const metricas = useMemo(() => {
    const ativos = recorrentes.filter((r) => r.ativo);
    const catsComAtivo = new Set(ativos.map((r) => r.categoriaId));
    const unidsComAtivo = new Set(ativos.map((r) => r.unidadeId));
    const valorTotalRef = ativos.reduce((s, r) => s + (r.valorReferencia ?? 0), 0);
    const conflitos = ativos.filter((r) =>
      temConflitoVisibilidade(catPorId.get(r.categoriaId), r.unidadeId),
    ).length;
    const vinculadasSgc = recorrentes.filter(
      (r) => Boolean(r.sgcContratoId || r.sgcRascunhoId),
    ).length;
    return {
      totalCategorias: categorias.length,
      catsComRecorrencia: catsComAtivo.size,
      totalAtivos: ativos.length,
      totalPausados: recorrentes.length - ativos.length,
      unidadesContempladas: unidsComAtivo.size,
      valorTotalRef,
      conflitos,
      vinculadasSgc,
    };
  }, [categorias.length, recorrentes, catPorId]);

  const categoriasFiltradas = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return categorias.filter((c) => {
      const recs = recorrentesPorCat.get(c.id) ?? [];
      const recsAtivos = recs.filter((r) => r.ativo);
      const temConflitoCat = recsAtivos.some((r) =>
        temConflitoVisibilidade(c, r.unidadeId),
      );

      if (filtroStatus === "COM_RECORRENCIA" && recs.length === 0) return false;
      if (filtroStatus === "SEM_RECORRENCIA" && recs.length > 0) return false;
      if (filtroStatus === "CONFLITO" && !temConflitoCat) return false;
      if (
        filtroStatus === "VINCULADAS_SGC" &&
        !recs.some((r) => Boolean(r.sgcContratoId || r.sgcRascunhoId))
      ) {
        return false;
      }
      if (filtroSetorId && c.setorTecnicoId !== filtroSetorId) return false;
      if (
        filtroUnidadeId &&
        !recs.some((r) => r.unidadeId === filtroUnidadeId)
      ) {
        return false;
      }

      if (!q) return true;
      if (c.nome.toLowerCase().includes(q)) return true;
      if ((c.setorTecnicoNome ?? "").toLowerCase().includes(q)) return true;
      return recs.some(
        (r) =>
          r.titulo.toLowerCase().includes(q) ||
          r.unidadeNome.toLowerCase().includes(q),
      );
    });
  }, [
    categorias,
    recorrentesPorCat,
    busca,
    filtroStatus,
    filtroSetorId,
    filtroUnidadeId,
  ]);

  const porUnidadeResumo = useMemo(() => {
    const q = busca.trim().toLowerCase();
    const mapa = new Map<
      string,
      { unidadeId: string; unidadeNome: string; itens: RecorrenteDTO[] }
    >();
    for (const r of recorrentes) {
      if (filtroUnidadeId && r.unidadeId !== filtroUnidadeId) continue;
      if (filtroSetorId) {
        const c = catPorId.get(r.categoriaId);
        if (c?.setorTecnicoId !== filtroSetorId) continue;
      }
      if (
        q &&
        !r.unidadeNome.toLowerCase().includes(q) &&
        !r.titulo.toLowerCase().includes(q) &&
        !r.categoriaNome.toLowerCase().includes(q)
      ) {
        continue;
      }
      const cur = mapa.get(r.unidadeId) ?? {
        unidadeId: r.unidadeId,
        unidadeNome: r.unidadeNome,
        itens: [],
      };
      cur.itens.push(r);
      mapa.set(r.unidadeId, cur);
    }
    return Array.from(mapa.values()).sort((a, b) =>
      a.unidadeNome.localeCompare(b.unidadeNome, "pt-BR"),
    );
  }, [recorrentes, busca, filtroUnidadeId, filtroSetorId, catPorId]);

  const dfdsDaCategoriaModal = useMemo(() => {
    if (!formCategoriaId) return dfdsReferencia.slice(0, 100);
    const daCat = dfdsReferencia.filter((d) =>
      d.categoriasIds.includes(formCategoriaId),
    );
    return daCat.length > 0 ? daCat : dfdsReferencia.slice(0, 100);
  }, [dfdsReferencia, formCategoriaId]);

  const catSelecionadaModal = catPorId.get(formCategoriaId);
  const conflitoNoModal = temConflitoVisibilidade(
    catSelecionadaModal,
    formUnidadeId,
  );

  function abrirModalNovo(categoriaIdPre = "") {
    const cat = categoriaIdPre ? catPorId.get(categoriaIdPre) : undefined;
    // Sugere automaticamente a unidade se a categoria tiver SOMENTE 1 unidade permitida
    const unidSugerida =
      cat && cat.restricaoModo === "SOMENTE" && cat.unidadesRestritasIds.length === 1
        ? cat.unidadesRestritasIds[0]
        : "";
    setEditId(null);
    setFormCategoriaId(categoriaIdPre);
    setFormUnidadeId(unidSugerida);
    setFormOrigemDfdId("");
    setFormTitulo(cat ? cat.nome : "");
    setFormJustificativa("");
    setFormTipoDemanda(cat?.tipo === "MATERIAL" ? "NOVA" : "RENOVACAO");
    setFormEnquadramento("GERAL");
    setFormModoReplicacao(
      cat?.tipo === "MATERIAL" && !cat.semItem ? "COPIAR_ITENS_DFD" : "OBJETO_VALOR",
    );
    setFormValorRef("");
    setFormObservacoes("");
    setFormAtivo(true);
    setFormLiberarVisib(true);
    setModalAberto(true);
  }

  function abrirModalEditar(r: RecorrenteDTO) {
    setEditId(r.id);
    setFormCategoriaId(r.categoriaId);
    setFormUnidadeId(r.unidadeId);
    setFormOrigemDfdId(r.origemDfdId ?? "");
    setFormTitulo(r.titulo);
    setFormJustificativa(r.justificativaBase ?? "");
    setFormTipoDemanda(r.tipoDemanda);
    setFormEnquadramento(r.enquadramentoPadrao);
    setFormModoReplicacao(r.modoReplicacao);
    setFormValorRef(r.valorReferencia != null ? String(r.valorReferencia) : "");
    setFormObservacoes(r.observacoes ?? "");
    setFormAtivo(r.ativo);
    setFormLiberarVisib(true);
    setModalAberto(true);
  }

  function aplicarDfdOrigemNoModal(dfdId: string) {
    setFormOrigemDfdId(dfdId);
    const dfd = dfdRefPorId.get(dfdId);
    if (!dfd) return;
    setFormTitulo(dfd.descricaoSumaria);
    setFormJustificativa(dfd.justificativa);
    setFormTipoDemanda(dfd.tipoDemanda);
    if (!formUnidadeId) setFormUnidadeId(dfd.unidadeId);
    const valCat = formCategoriaId
      ? dfd.valorPorCategoria[formCategoriaId] ?? dfd.valorTotal
      : dfd.valorTotal;
    const qtdCat = formCategoriaId
      ? dfd.qtdPorCategoria[formCategoriaId] ?? dfd.qtdItens
      : dfd.qtdItens;
    setFormValorRef(valCat.toFixed(2));
    if (qtdCat > 1) {
      setFormModoReplicacao("COPIAR_ITENS_DFD");
    }
  }

  function handleSalvarModal(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    startTransition(async () => {
      const res = await salvarDemandaRecorrenteAction({
        id: editId,
        categoriaId: formCategoriaId,
        unidadeId: formUnidadeId,
        titulo: formTitulo,
        justificativaBase: formJustificativa,
        tipoDemanda: formTipoDemanda,
        enquadramentoPadrao: formEnquadramento,
        modoReplicacao: formModoReplicacao,
        valorReferencia: formValorRef.trim() ? Number(formValorRef) : null,
        origemDfdId: formOrigemDfdId || null,
        ativo: formAtivo,
        observacoes: formObservacoes,
        liberarVisibilidadeCategoria: conflitoNoModal && formLiberarVisib,
      });
      if (res.erro) {
        setFeedback({ tipo: "erro", texto: res.erro });
        return;
      }
      setModalAberto(false);
      setFeedback({ tipo: "ok", texto: res.mensagem ?? "Salvo com sucesso." });
      router.refresh();
    });
  }

  function handleAlternarAtivo(id: string, ativo: boolean) {
    setFeedback(null);
    startTransition(async () => {
      const res = await alternarAtivoRecorrenteAction(id, ativo);
      if (res.erro) setFeedback({ tipo: "erro", texto: res.erro });
      router.refresh();
    });
  }

  function handleAlternarTodosCat(catId: string, ativo: boolean) {
    setFeedback(null);
    startTransition(async () => {
      const res = await alternarTodosCategoriaRecorrenteAction(catId, ativo);
      if (res.erro) setFeedback({ tipo: "erro", texto: res.erro });
      router.refresh();
    });
  }

  function handleLiberarVisibilidade(catId: string, unidId: string) {
    setFeedback(null);
    startTransition(async () => {
      const res = await liberarUnidadeNaCategoriaAction(catId, unidId);
      if (res.erro) setFeedback({ tipo: "erro", texto: res.erro });
      else setFeedback({ tipo: "ok", texto: res.mensagem ?? "Unidade liberada." });
      router.refresh();
    });
  }

  function handleExcluir(r: RecorrenteDTO) {
    if (
      !window.confirm(
        `Remover o modelo recorrente "${r.titulo}" (${r.unidadeNome})?\n\nIsso não exclui nenhum DFD já existente; apenas deixa de gerar este rascunho nos próximos PCAs.`,
      )
    ) {
      return;
    }
    setFeedback(null);
    startTransition(async () => {
      const res = await excluirDemandaRecorrenteAction(r.id);
      if (res.erro) setFeedback({ tipo: "erro", texto: res.erro });
      else setFeedback({ tipo: "ok", texto: res.mensagem ?? "Removido." });
      router.refresh();
    });
  }

  function handleCargaInicial() {
    if (
      !window.confirm(
        "Aplicar a carga inicial conciliada das demandas recorrentes (para PCA 2028+)?\n\n• Nenhum DFD será criado no PCA 2027.\n• Modelos já existentes não serão duplicados.",
      )
    ) {
      return;
    }
    setFeedback(null);
    startTransition(async () => {
      const res = await aplicarCargaInicialRecorrentesAction();
      if (res.erro) setFeedback({ tipo: "erro", texto: res.erro });
      else setFeedback({ tipo: "ok", texto: res.mensagem ?? "Carga aplicada." });
      router.refresh();
    });
  }

  function abrirModalSgc(r: RecorrenteDTO) {
    setModalSgcRecorrente(r);
    setBuscaSgc("");
    setFiltroOrigemSgc("TODOS");
  }

  function handleVincularSgc(
    recorrenteId: string,
    alvo: { alvoTipo: "CONTRATO" | "RASCUNHO"; alvoId: string } | null,
  ) {
    setFeedback(null);
    startTransition(async () => {
      const res = await vincularSgcDemandaRecorrenteAction(recorrenteId, alvo);
      if (res.erro) {
        setFeedback({ tipo: "erro", texto: res.erro });
      } else {
        setFeedback({ tipo: "ok", texto: res.mensagem ?? "Vínculo atualizado." });
        setModalSgcRecorrente(null);
      }
      router.refresh();
    });
  }

  function handleSincronizarSgc() {
    setFeedback(null);
    startTransition(async () => {
      const res = await sincronizarTodasRecorrentesComSgcAction();
      if (res.erro) setFeedback({ tipo: "erro", texto: res.erro });
      else setFeedback({ tipo: "ok", texto: res.mensagem ?? "Sincronizado com o SGC." });
      router.refresh();
    });
  }

  const sgcOpcoesFiltradas = useMemo(() => {
    const q = buscaSgc.trim().toLowerCase();
    return sgcOpcoes.filter((op) => {
      if (filtroOrigemSgc !== "TODOS" && op.origem !== filtroOrigemSgc) return false;
      if (!q) return true;
      return (
        op.numeroContrato.toLowerCase().includes(q) ||
        op.fornecedorNome.toLowerCase().includes(q) ||
        op.fornecedorCnpj.toLowerCase().includes(q) ||
        op.processoSeiMae.toLowerCase().includes(q) ||
        op.objeto.toLowerCase().includes(q)
      );
    });
  }, [sgcOpcoes, buscaSgc, filtroOrigemSgc]);

  function formatarDataPtBr(iso: string | null) {
    if (!iso) return "—";
    const d = iso.slice(0, 10).split("-");
    return d.length === 3 ? `${d[2]}/${d[1]}/${d[0]}` : iso;
  }

  return (
    <div className="space-y-5">
      {/* Cabeçalho */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-lg font-semibold text-slate-900">
            <RefreshCw className="h-5 w-5 text-[#003366]" />
            Demandas Recorrentes (Rascunhos Automáticos)
          </h1>
          <p className="mt-0.5 text-sm text-slate-600">
            Atribua quais categorias e objetos são recorrentes e a qual unidade demandante
            ficam vinculados para abertura automática em <strong>RASCUNHO</strong> nos
            próximos PCAs.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {recorrentes.length === 0 && (
            <button
              type="button"
              onClick={handleCargaInicial}
              disabled={isPending}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#003366]/30 bg-white px-3.5 py-2 text-xs font-semibold text-[#003366] shadow-xs hover:bg-slate-50 disabled:opacity-50"
            >
              <Sparkles className="h-4 w-4" />
              Aplicar carga inicial conciliada
            </button>
          )}
          <button
            type="button"
            onClick={handleSincronizarSgc}
            disabled={isPending || !sgcConectado}
            title={
              sgcConectado
                ? `Sincronizar vigências e valores anualizados com o SGC (${sgcOpcoes.length} contratos/rascunhos disponíveis)`
                : "SGC temporariamente indisponível"
            }
            className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-semibold text-indigo-800 shadow-xs hover:bg-indigo-100 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isPending ? "animate-spin" : ""}`} />
            Sincronizar com SGC ({metricas.vinculadasSgc})
          </button>
          <button
            type="button"
            onClick={() => abrirModalNovo()}
            disabled={isPending}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#003366] px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-[#002855] disabled:opacity-50"
          >
            <Plus className="h-4 w-4" />
            Nova Demanda Recorrente
          </button>
        </div>
      </div>

      {/* Aviso de segurança: só gera a partir do PCA 2028 */}
      <div className="flex items-start gap-2.5 rounded-2xl border border-sky-200 bg-sky-50 px-4 py-3 text-xs text-sky-900">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-sky-700" />
        <div>
          <strong>PCA 2027 preservado:</strong> este cadastro gerencia apenas os{" "}
          <strong>modelos de recorrência</strong>. Os rascunhos de DFD{" "}
          <strong>não ficam soltos no sistema</strong> — eles só são gerados automaticamente
          quando a PROAD criar/abrir um novo PCA a partir de{" "}
          <strong>{anoMinimoGeracao}</strong> em <em>PCA e Publicação PNCP</em>.
        </div>
      </div>

      {feedback && (
        <div
          className={`flex items-center justify-between rounded-xl border px-4 py-2.5 text-xs font-medium ${
            feedback.tipo === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-red-200 bg-red-50 text-red-800"
          }`}
        >
          <span>{feedback.texto}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="ml-3 opacity-70 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Cards de resumo */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <div className="rounded-2xl border border-slate-100 bg-white p-3.5 shadow-xs">
          <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
            Categorias cadastradas
          </div>
          <div className="mt-1 text-2xl font-bold text-slate-900">
            {metricas.totalCategorias}
          </div>
          <div className="text-[11px] text-slate-500">
            {metricas.catsComRecorrencia} com recorrência ativa
          </div>
        </div>
        <div className="rounded-2xl border border-slate-100 bg-white p-3.5 shadow-xs">
          <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
            Rascunhos ativos (PCA {anoMinimoGeracao}+)
          </div>
          <div className="mt-1 text-2xl font-bold text-[#003366]">
            {metricas.totalAtivos}
          </div>
          <div className="text-[11px] text-slate-500">
            {metricas.totalPausados} pausado(s)
          </div>
        </div>
        <div className="rounded-2xl border border-slate-100 bg-white p-3.5 shadow-xs">
          <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
            Unidades contempladas
          </div>
          <div className="mt-1 text-2xl font-bold text-slate-900">
            {metricas.unidadesContempladas}
          </div>
          <div className="text-[11px] text-slate-500">receberão rascunhos prontos</div>
        </div>
        <div className="rounded-2xl border border-slate-100 bg-white p-3.5 shadow-xs">
          <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
            Valor ref. total (ativos)
          </div>
          <div className="mt-1 text-lg font-bold text-slate-900">
            {brl(metricas.valorTotalRef)}
          </div>
          <div className="text-[11px] text-slate-500">base estimada p/ revisão</div>
        </div>
        <div
          className={`rounded-2xl border p-3.5 shadow-xs ${
            metricas.conflitos > 0
              ? "border-amber-200 bg-amber-50"
              : "border-emerald-200 bg-emerald-50/70"
          }`}
        >
          <div className="text-[11px] font-medium uppercase tracking-wide text-slate-600">
            Alinhamento c/ Catálogo
          </div>
          <div
            className={`mt-1 flex items-center gap-1.5 text-xl font-bold ${
              metricas.conflitos > 0 ? "text-amber-800" : "text-emerald-800"
            }`}
          >
            {metricas.conflitos > 0 ? (
              <>
                <AlertTriangle className="h-5 w-5" /> {metricas.conflitos} alerta(s)
              </>
            ) : (
              <>
                <CheckCircle2 className="h-5 w-5" /> 100% alinhado
              </>
            )}
          </div>
          <div className="text-[11px] text-slate-600">
            {metricas.conflitos > 0
              ? "Unidade bloqueada na visibilidade"
              : "Sem conflitos de visibilidade"}
          </div>
        </div>
      </div>

      {/* Abas + Filtros */}
      <div className="rounded-2xl border border-slate-100 bg-white p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div className="inline-flex rounded-xl bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => setAba("CATEGORIAS")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                aba === "CATEGORIAS"
                  ? "bg-white text-[#003366] shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              Por Categoria ({categorias.length})
            </button>
            <button
              type="button"
              onClick={() => setAba("UNIDADES")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                aba === "UNIDADES"
                  ? "bg-white text-[#003366] shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <Building2 className="h-3.5 w-3.5" />
              Por Unidade Demandante ({porUnidadeResumo.length})
            </button>
          </div>

          <div className="text-xs text-slate-500">
            {aba === "CATEGORIAS"
              ? `Exibindo ${categoriasFiltradas.length} de ${categorias.length} categoria(s)`
              : `Exibindo ${porUnidadeResumo.length} unidade(s) com rascunhos configurados`}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-4">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder="Buscar categoria, objeto ou unidade..."
              className="w-full rounded-xl border border-slate-200 py-2 pl-9 pr-3 text-xs text-slate-900 focus:border-[#003366] focus:outline-none"
            />
          </div>

          {aba === "CATEGORIAS" && (
            <select
              value={filtroStatus}
              onChange={(e) => setFiltroStatus(e.target.value as typeof filtroStatus)}
              className="rounded-xl border border-slate-200 px-3 py-2 text-xs text-slate-700 focus:border-[#003366] focus:outline-none"
            >
              <option value="TODAS">Status: Todas as categorias</option>
              <option value="COM_RECORRENCIA">Apenas com recorrência vinculada</option>
              <option value="VINCULADAS_SGC">Apenas vinculadas ao SGC ({metricas.vinculadasSgc})</option>
              <option value="SEM_RECORRENCIA">Apenas sem recorrência</option>
              <option value="CONFLITO">Apenas com conflito de visibilidade</option>
            </select>
          )}

          <select
            value={filtroSetorId}
            onChange={(e) => setFiltroSetorId(e.target.value)}
            className="rounded-xl border border-slate-200 px-3 py-2 text-xs text-slate-700 focus:border-[#003366] focus:outline-none"
          >
            <option value="">Setor Técnico: Todos</option>
            {setoresTecnicos.map((st) => (
              <option key={st.id} value={st.id}>
                {st.nome}
              </option>
            ))}
          </select>

          <select
            value={filtroUnidadeId}
            onChange={(e) => setFiltroUnidadeId(e.target.value)}
            className="rounded-xl border border-slate-200 px-3 py-2 text-xs text-slate-700 focus:border-[#003366] focus:outline-none"
          >
            <option value="">Unidade Demandante: Todas</option>
            {unidades.map((u) => (
              <option key={u.id} value={u.id}>
                {u.nome}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* ABA 1: POR CATEGORIA */}
      {aba === "CATEGORIAS" && (
        <div className="overflow-x-auto rounded-2xl border border-slate-100 bg-white shadow-xs">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-3 font-semibold">Categoria / Competência</th>
                <th className="w-36 px-4 py-3 font-semibold">Recorrente?</th>
                <th className="px-4 py-3 font-semibold">
                  Demandante(s) e Objeto(s) para Rascunho (PCA {anoMinimoGeracao}+)
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {categoriasFiltradas.map((cat) => {
                const recs = recorrentesPorCat.get(cat.id) ?? [];
                const ativos = recs.filter((r) => r.ativo);
                const aberta = !!expandidas[cat.id];
                const visiveis =
                  aberta || recs.length <= 3 ? recs : recs.slice(0, 3);
                const ocultos = recs.length - visiveis.length;

                return (
                  <tr key={cat.id} className="align-top hover:bg-slate-50/50">
                    <td className="w-80 px-4 py-3">
                      <div className="font-semibold text-slate-900">{cat.nome}</div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                        <span className="rounded-md bg-slate-100 px-1.5 py-0.5 font-medium text-slate-700">
                          {cat.tipo === "MATERIAL"
                            ? "Material"
                            : `Serviço (${cat.modoServico})`}
                        </span>
                        <span>
                          ST: <strong>{cat.setorTecnicoNome ?? "Sem setor"}</strong>
                        </span>
                      </div>
                      <div className="mt-1 text-[11px] text-slate-500">
                        Visibilidade:{" "}
                        {cat.restricaoModo === "TODAS" ? (
                          <span>Todas as unidades</span>
                        ) : cat.restricaoModo === "SOMENTE" ? (
                          <span className="font-medium text-sky-800">
                            Somente:{" "}
                            {cat.unidadesRestritasNomes.slice(0, 3).join(", ")}
                            {cat.unidadesRestritasNomes.length > 3
                              ? ` (+${cat.unidadesRestritasNomes.length - 3})`
                              : ""}
                          </span>
                        ) : (
                          <span className="font-medium text-amber-800">
                            Exceto {cat.unidadesRestritasNomes.length} unidade(s)
                          </span>
                        )}
                      </div>
                    </td>

                    <td className="px-4 py-3">
                      {recs.length === 0 ? (
                        <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-500">
                          Não recorrente
                        </span>
                      ) : (
                        <div className="space-y-1.5">
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                              ativos.length > 0
                                ? "bg-emerald-100 text-emerald-800"
                                : "bg-amber-100 text-amber-800"
                            }`}
                          >
                            {ativos.length > 0
                              ? `Ativo (${ativos.length})`
                              : `Pausado (${recs.length})`}
                          </span>
                          {recs.length > 1 && (
                            <div>
                              <button
                                type="button"
                                disabled={isPending}
                                onClick={() =>
                                  handleAlternarTodosCat(cat.id, ativos.length === 0)
                                }
                                className="text-[11px] font-medium text-[#003366] hover:underline disabled:opacity-50"
                              >
                                {ativos.length > 0 ? "Pausar todos" : "Ativar todos"}
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </td>

                    <td className="px-4 py-3">
                      <div className="space-y-2">
                        {visiveis.map((r) => {
                          const conflito = temConflitoVisibilidade(cat, r.unidadeId);
                          return (
                            <div
                              key={r.id}
                              className={`flex flex-col justify-between gap-2 rounded-xl border p-2.5 sm:flex-row sm:items-center ${
                                !r.ativo
                                  ? "border-slate-200 bg-slate-50/80 opacity-75"
                                  : conflito
                                    ? "border-amber-300 bg-amber-50/70"
                                    : "border-slate-200 bg-white"
                              }`}
                            >
                              <div className="min-w-0 flex-1 space-y-0.5">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="inline-flex items-center gap-1 rounded-md bg-[#003366]/10 px-2 py-0.5 text-[11px] font-semibold text-[#003366]">
                                    <Building2 className="h-3 w-3" />
                                    {r.unidadeNome}
                                  </span>
                                  {r.modoReplicacao === "COPIAR_ITENS_DFD" && (
                                    <span className="inline-flex items-center gap-1 rounded-md bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">
                                      <Copy className="h-2.5 w-2.5" />
                                      Copia itens do DFD base
                                    </span>
                                  )}
                                  {!r.ativo && (
                                    <span className="rounded-md bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                                      Pausado
                                    </span>
                                  )}
                                  {r.valorReferencia != null && (
                                    <span className="text-[11px] font-medium text-slate-600">
                                      Ref.: {brl(r.valorReferencia)}
                                    </span>
                                  )}
                                </div>
                                <div className="font-medium text-slate-900">
                                  {r.titulo}
                                </div>
                                {(r.sgcContratoId || r.sgcRascunhoId) && (
                                  <div
                                    className={`mt-1 inline-flex flex-wrap items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] ${
                                      r.sgcStatusContrato === "ENCERRADO" ||
                                      r.sgcStatusContrato === "RESCINDIDO"
                                        ? "border-red-200 bg-red-50 text-red-800"
                                        : r.sgcOrigemVinculo === "RASCUNHO"
                                          ? "border-amber-200 bg-amber-50 text-amber-900"
                                          : "border-emerald-200 bg-emerald-50 text-emerald-900"
                                    }`}
                                  >
                                    <Link2 className="h-3 w-3 shrink-0" />
                                    <span className="font-bold">
                                      {r.sgcOrigemVinculo === "RASCUNHO"
                                        ? `SGC Rascunho ${r.sgcNumeroContrato || ""}`
                                        : `SGC CT ${r.sgcNumeroContrato || ""}`}
                                    </span>
                                    {r.sgcFornecedorNome && (
                                      <span className="truncate max-w-[220px]">
                                        · {r.sgcFornecedorNome}
                                      </span>
                                    )}
                                    {r.sgcVigenciaFim && (
                                      <span>· Fim: {formatarDataPtBr(r.sgcVigenciaFim)}</span>
                                    )}
                                    {r.sgcValorAnualizado != null && r.sgcValorAnualizado > 0 && (
                                      <span className="font-semibold">
                                        · Anual SGC: {brl(r.sgcValorAnualizado)}
                                      </span>
                                    )}
                                    {r.sgcAnosVigencia != null && r.sgcAnosVigencia >= 10 && (
                                      <span className="rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-bold text-red-800">
                                        Limite 10 anos → Nova Licitação
                                      </span>
                                    )}
                                  </div>
                                )}
                                {r.observacoes && (
                                  <div className="text-[11px] text-slate-500">
                                    {r.observacoes}
                                  </div>
                                )}
                                {conflito && (
                                  <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-amber-800">
                                    <span className="inline-flex items-center gap-1 font-medium">
                                      <AlertTriangle className="h-3.5 w-3.5" />
                                      Unidade não autorizada na visibilidade atual da categoria.
                                    </span>
                                    <button
                                      type="button"
                                      disabled={isPending}
                                      onClick={() =>
                                        handleLiberarVisibilidade(cat.id, r.unidadeId)
                                      }
                                      className="rounded-md bg-amber-200 px-2 py-0.5 text-[11px] font-semibold text-amber-950 hover:bg-amber-300"
                                    >
                                      Liberar unidade na categoria
                                    </button>
                                  </div>
                                )}
                              </div>

                              <div className="flex shrink-0 items-center gap-1">
                                <button
                                  type="button"
                                  title={
                                    r.sgcContratoId || r.sgcRascunhoId
                                      ? "Gerenciar vínculo bidirecional com o SGC"
                                      : "Vincular a contrato ou rascunho no SGC"
                                  }
                                  disabled={isPending}
                                  onClick={() => abrirModalSgc(r)}
                                  className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold transition ${
                                    r.sgcContratoId || r.sgcRascunhoId
                                      ? "border-indigo-300 bg-indigo-50 text-indigo-800 hover:bg-indigo-100"
                                      : "border-slate-200 bg-white text-slate-600 hover:border-indigo-300 hover:text-indigo-700"
                                  }`}
                                >
                                  <Link2 className="h-3 w-3" />
                                  <span>{r.sgcContratoId || r.sgcRascunhoId ? "SGC" : "Vincular SGC"}</span>
                                </button>
                                <button
                                  type="button"
                                  title={r.ativo ? "Pausar recorrência" : "Ativar recorrência"}
                                  disabled={isPending}
                                  onClick={() => handleAlternarAtivo(r.id, !r.ativo)}
                                  className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                                >
                                  {r.ativo ? (
                                    <PauseCircle className="h-3.5 w-3.5 text-amber-600" />
                                  ) : (
                                    <PlayCircle className="h-3.5 w-3.5 text-emerald-600" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  title="Editar recorrência"
                                  disabled={isPending}
                                  onClick={() => abrirModalEditar(r)}
                                  className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-50 hover:text-[#003366]"
                                >
                                  <Edit3 className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  title="Remover recorrência"
                                  disabled={isPending}
                                  onClick={() => handleExcluir(r)}
                                  className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-red-50 hover:text-red-600"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>
                          );
                        })}

                        <div className="flex flex-wrap items-center gap-2 pt-0.5">
                          {ocultos > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                setExpandidas((prev) => ({ ...prev, [cat.id]: true }))
                              }
                              className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-200"
                            >
                              <ChevronDown className="h-3.5 w-3.5" />
                              Mostrar mais {ocultos} objeto(s)
                            </button>
                          )}
                          {aberta && recs.length > 3 && (
                            <button
                              type="button"
                              onClick={() =>
                                setExpandidas((prev) => ({ ...prev, [cat.id]: false }))
                              }
                              className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-200"
                            >
                              <ChevronUp className="h-3.5 w-3.5" />
                              Recolher lista
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => abrirModalNovo(cat.id)}
                            className="inline-flex items-center gap-1 rounded-lg border border-dashed border-[#003366]/40 px-2.5 py-1 text-[11px] font-semibold text-[#003366] hover:bg-[#003366]/5"
                          >
                            <Plus className="h-3 w-3" />
                            Vincular demandante / objeto
                          </button>
                        </div>
                      </div>
                    </td>
                  </tr>
                );
              })}

              {categoriasFiltradas.length === 0 && (
                <tr>
                  <td colSpan={3} className="px-4 py-8 text-center text-slate-500">
                    Nenhuma categoria encontrada com os filtros selecionados.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* ABA 2: POR UNIDADE DEMANDANTE (PRÉVIA PCA 2028+) */}
      {aba === "UNIDADES" && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {porUnidadeResumo.map((grp) => {
            const ativos = grp.itens.filter((i) => i.ativo);
            const somaAtivos = ativos.reduce(
              (s, i) => s + (i.valorReferencia ?? 0),
              0,
            );
            return (
              <div
                key={grp.unidadeId}
                className="rounded-2xl border border-slate-100 bg-white p-4 shadow-xs space-y-3"
              >
                <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-2.5">
                  <div>
                    <h2 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                      <Building2 className="h-4 w-4 text-[#003366]" />
                      {grp.unidadeNome}
                    </h2>
                    <p className="text-[11px] text-slate-500">
                      Receberá <strong>{ativos.length} rascunho(s)</strong> ativo(s) ao
                      abrir o PCA {anoMinimoGeracao}+
                      {grp.itens.length > ativos.length
                        ? ` · ${grp.itens.length - ativos.length} pausado(s)`
                        : ""}
                    </p>
                  </div>
                  <div className="text-right">
                    <div className="text-xs font-bold text-[#003366]">
                      {brl(somaAtivos)}
                    </div>
                    <div className="text-[10px] text-slate-400">valor ref. ativos</div>
                  </div>
                </div>

                <ul className="divide-y divide-slate-100 text-xs">
                  {grp.itens.map((r) => (
                    <li
                      key={r.id}
                      className={`flex items-center justify-between gap-2 py-2 ${
                        !r.ativo ? "opacity-60" : ""
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium text-slate-900">
                          {r.titulo}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                          <span>{r.categoriaNome}</span>
                          {r.modoReplicacao === "COPIAR_ITENS_DFD" && (
                            <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">
                              Lista de itens
                            </span>
                          )}
                          {!r.ativo && (
                            <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                              Pausado
                            </span>
                          )}
                          {(r.sgcContratoId || r.sgcRascunhoId) && (
                            <span
                              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                r.sgcOrigemVinculo === "RASCUNHO"
                                  ? "bg-amber-100 text-amber-800"
                                  : "bg-emerald-100 text-emerald-800"
                              }`}
                            >
                              <Link2 className="h-2.5 w-2.5" />
                              {r.sgcOrigemVinculo === "RASCUNHO" ? "SGC Rascunho" : "SGC"}{" "}
                              {r.sgcNumeroContrato || ""}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {r.valorReferencia != null && (
                          <span className="text-[11px] font-semibold text-slate-700">
                            {brl(r.sgcValorAnualizado && r.sgcValorAnualizado > 0 ? r.sgcValorAnualizado : r.valorReferencia)}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => abrirModalSgc(r)}
                          className="rounded-lg border border-indigo-200 bg-indigo-50/70 p-1 text-indigo-700 hover:bg-indigo-100"
                          title="Vincular / gerenciar contrato SGC"
                        >
                          <Link2 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => abrirModalEditar(r)}
                          className="rounded-lg border border-slate-200 p-1 text-slate-600 hover:text-[#003366]"
                          title="Editar"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}

          {porUnidadeResumo.length === 0 && (
            <div className="col-span-full rounded-2xl border border-slate-100 bg-white p-8 text-center text-xs text-slate-500">
              Nenhuma demanda recorrente cadastrada para os filtros informados.
            </div>
          )}
        </div>
      )}

      {/* MODAL VÍNCULO BIDIRECIONAL PCA ↔ SGC */}
      {modalSgcRecorrente && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="flex max-h-[88vh] w-full max-w-3xl flex-col rounded-2xl bg-white p-5 shadow-xl">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900">
                  <Link2 className="h-4 w-4 text-indigo-700" />
                  Vincular Demanda Recorrente ao SGC (Ida e Volta)
                </h2>
                <p className="mt-0.5 text-xs text-slate-600">
                  <strong>{modalSgcRecorrente.titulo}</strong> · {modalSgcRecorrente.unidadeNome} ({modalSgcRecorrente.categoriaNome})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalSgcRecorrente(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {(modalSgcRecorrente.sgcContratoId || modalSgcRecorrente.sgcRascunhoId) && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2.5 text-xs text-indigo-950">
                <div>
                  <span className="font-bold">Vínculo atual: </span>
                  {modalSgcRecorrente.sgcOrigemVinculo === "RASCUNHO" ? "Rascunho SGC" : "Contrato SGC"}{" "}
                  <strong>{modalSgcRecorrente.sgcNumeroContrato || "S/N"}</strong>
                  {modalSgcRecorrente.sgcFornecedorNome ? ` — ${modalSgcRecorrente.sgcFornecedorNome}` : ""}
                  {modalSgcRecorrente.sgcVigenciaFim
                    ? ` · Vigência até ${formatarDataPtBr(modalSgcRecorrente.sgcVigenciaFim)}`
                    : ""}
                </div>
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => handleVincularSgc(modalSgcRecorrente.id, null)}
                  className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
                >
                  <Link2Off className="h-3.5 w-3.5" />
                  Desvincular
                </button>
              </div>
            )}

            {!sgcConectado ? (
              <div className="my-6 rounded-xl border border-amber-200 bg-amber-50 p-4 text-center text-xs text-amber-900">
                Não foi possível carregar a lista de contratos do SGC neste momento. Tente recarregar a página em instantes.
              </div>
            ) : (
              <>
                <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                    <input
                      type="text"
                      value={buscaSgc}
                      onChange={(e) => setBuscaSgc(e.target.value)}
                      placeholder="Buscar no SGC por nº contrato, fornecedor, CNPJ, SEI ou objeto..."
                      className="w-full rounded-xl border border-slate-200 py-2 pl-9 pr-3 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <div className="inline-flex rounded-xl bg-slate-100 p-1 text-xs">
                    {(["TODOS", "CONTRATO", "RASCUNHO"] as const).map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setFiltroOrigemSgc(t)}
                        className={`rounded-lg px-2.5 py-1 font-semibold transition ${
                          filtroOrigemSgc === t
                            ? "bg-white text-[#003366] shadow-xs"
                            : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        {t === "TODOS"
                          ? `Todos (${sgcOpcoes.length})`
                          : t === "CONTRATO"
                            ? `Ativos (${sgcOpcoes.filter((o) => o.origem === "CONTRATO").length})`
                            : `Rascunhos (${sgcOpcoes.filter((o) => o.origem === "RASCUNHO").length})`}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="mt-3 flex-1 space-y-2 overflow-y-auto pr-1">
                  {sgcOpcoesFiltradas.map((op) => {
                    const jaSelecionado =
                      (op.origem === "CONTRATO" && modalSgcRecorrente.sgcContratoId === op.id) ||
                      (op.origem === "RASCUNHO" && modalSgcRecorrente.sgcRascunhoId === op.id);
                    const vinculadoOutra =
                      Boolean(op.pcaRecorrenteId) && op.pcaRecorrenteId !== modalSgcRecorrente.id;

                    return (
                      <div
                        key={`${op.origem}-${op.id}`}
                        className={`flex flex-col justify-between gap-2 rounded-xl border p-3 text-xs sm:flex-row sm:items-center ${
                          jaSelecionado
                            ? "border-indigo-400 bg-indigo-50/70"
                            : "border-slate-200 bg-white hover:border-slate-300"
                        }`}
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                                op.origem === "RASCUNHO"
                                  ? "bg-amber-100 text-amber-800"
                                  : "bg-emerald-100 text-emerald-800"
                              }`}
                            >
                              {op.origem === "RASCUNHO" ? "Rascunho SGC" : "Ativo SGC"}
                            </span>
                            <span className="font-bold text-slate-900">
                              {op.numeroContrato}
                            </span>
                            {op.processoSeiMae && (
                              <span className="font-mono text-[11px] text-slate-500">
                                SEI {op.processoSeiMae}
                              </span>
                            )}
                            {vinculadoOutra && (
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                                Vinculado a: {op.pcaRecorrenteTitulo || "outra recorrência"}
                              </span>
                            )}
                          </div>
                          <div className="font-semibold text-slate-800 truncate">
                            {op.fornecedorNome}
                            {op.fornecedorCnpj ? ` (${op.fornecedorCnpj})` : ""}
                          </div>
                          {op.objeto && (
                            <p className="line-clamp-2 text-[11px] text-slate-600">{op.objeto}</p>
                          )}
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
                            {op.vigenciaFim && (
                              <span>
                                Vigência: {formatarDataPtBr(op.vigenciaInicio)} a{" "}
                                <strong>{formatarDataPtBr(op.vigenciaFim)}</strong>
                              </span>
                            )}
                            <span className="font-semibold text-slate-700">
                              {op.valorGlobal === 0
                                ? "Sem ônus (Cessão)"
                                : `Anual: ${brl(op.valorAnualizado)} · Total: ${brl(op.valorGlobal)}`}
                            </span>
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={isPending || jaSelecionado}
                          onClick={() =>
                            handleVincularSgc(modalSgcRecorrente.id, {
                              alvoTipo: op.origem,
                              alvoId: op.id,
                            })
                          }
                          className={`shrink-0 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
                            jaSelecionado
                              ? "bg-emerald-600 text-white opacity-90"
                              : "bg-[#003366] text-white hover:bg-[#002855] disabled:opacity-50"
                          }`}
                        >
                          {jaSelecionado ? "Vinculado" : isPending ? "Salvando..." : "Vincular"}
                        </button>
                      </div>
                    );
                  })}

                  {sgcOpcoesFiltradas.length === 0 && (
                    <div className="rounded-xl border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500">
                      Nenhum contrato ou rascunho encontrado no SGC para essa busca.
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* MODAL CRIAR / EDITAR DEMANDA RECORRENTE */}
      {modalAberto && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-5 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="text-base font-semibold text-slate-900">
                {editId
                  ? "Editar Demanda Recorrente"
                  : "Vincular Demanda Recorrente (PCA 2028+)"}
              </h2>
              <button
                type="button"
                onClick={() => setModalAberto(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSalvarModal} className="mt-4 space-y-4 text-xs">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-semibold text-slate-700">
                    Categoria *
                  </label>
                  <select
                    required
                    value={formCategoriaId}
                    onChange={(e) => {
                      const cid = e.target.value;
                      setFormCategoriaId(cid);
                      const c = catPorId.get(cid);
                      if (c && !editId) {
                        if (!formTitulo) setFormTitulo(c.nome);
                        if (
                          !formUnidadeId &&
                          c.restricaoModo === "SOMENTE" &&
                          c.unidadesRestritasIds.length === 1
                        ) {
                          setFormUnidadeId(c.unidadesRestritasIds[0]);
                        }
                      }
                    }}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-slate-900 focus:border-[#003366] focus:outline-none"
                  >
                    <option value="">Selecione a categoria...</option>
                    {categorias.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.nome} {c.setorTecnicoNome ? `(${c.setorTecnicoNome})` : ""}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block font-semibold text-slate-700">
                    Unidade Demandante (receberá o rascunho) *
                  </label>
                  <select
                    required
                    value={formUnidadeId}
                    onChange={(e) => setFormUnidadeId(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-slate-900 focus:border-[#003366] focus:outline-none"
                  >
                    <option value="">Selecione a unidade demandante...</option>
                    {unidades.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.nome}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {conflitoNoModal && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-900">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                    <div className="space-y-1.5">
                      <p className="font-semibold">
                        Atenção: conflito com a visibilidade atual desta categoria
                      </p>
                      <p className="text-[11px]">
                        A unidade escolhida não está liberada na regra de visibilidade de{" "}
                        <strong>{catSelecionadaModal?.nome}</strong>. Se não for liberada, a
                        unidade poderá ter restrição ao editar ou adicionar itens neste
                        rascunho.
                      </p>
                      <label className="inline-flex items-center gap-2 font-semibold">
                        <input
                          type="checkbox"
                          checked={formLiberarVisib}
                          onChange={(e) => setFormLiberarVisib(e.target.checked)}
                          className="rounded border-amber-400"
                        />
                        Liberar automaticamente esta unidade na visibilidade da categoria ao
                        salvar
                      </label>
                    </div>
                  </div>
                </div>
              )}

              {/* Seletor opcional de DFD base do último PCA */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                <label className="mb-1 block font-semibold text-slate-700">
                  DFD base de referência (opcional — preenche título, valor e permite copiar
                  lista de itens)
                </label>
                <select
                  value={formOrigemDfdId}
                  onChange={(e) => aplicarDfdOrigemNoModal(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-slate-900 focus:border-[#003366] focus:outline-none"
                >
                  <option value="">
                    Nenhum (cadastro manual — objeto/valor configurado abaixo)
                  </option>
                  {dfdsDaCategoriaModal.map((d) => (
                    <option key={d.id} value={d.id}>
                      PCA {d.ano} · {d.unidadeNome} · #{String(d.numero).padStart(4, "0")} —{" "}
                      {d.descricaoSumaria} ({brl(d.valorTotal)} · {d.qtdItens} item/ns)
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block font-semibold text-slate-700">
                  Título / Objeto do Rascunho *
                </label>
                <input
                  type="text"
                  required
                  value={formTitulo}
                  onChange={(e) => setFormTitulo(e.target.value)}
                  placeholder="Ex.: Locação de imóvel para Residência Universitária Masculina - Mossoró"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-slate-900 focus:border-[#003366] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block font-semibold text-slate-700">
                    Natureza da Demanda
                  </label>
                  <select
                    value={formTipoDemanda}
                    onChange={(e) => setFormTipoDemanda(e.target.value as TipoDemanda)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-slate-900"
                  >
                    <option value="RENOVACAO">Renovação Contratual</option>
                    <option value="NOVA">Nova Contratação</option>
                    <option value="FLUXO_CONTINUO">Fluxo Contínuo</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1 block font-semibold text-slate-700">
                    Modo de Replicação
                  </label>
                  <select
                    value={formModoReplicacao}
                    onChange={(e) =>
                      setFormModoReplicacao(e.target.value as ModoReplicacaoRecorrente)
                    }
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-slate-900"
                  >
                    <option value="OBJETO_VALOR">Objeto único / Valor ref.</option>
                    <option value="COPIAR_ITENS_DFD">
                      Copiar lista de itens do DFD base
                    </option>
                  </select>
                </div>

                <div>
                  <label className="mb-1 block font-semibold text-slate-700">
                    Valor de Referência (R$)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={formValorRef}
                    onChange={(e) => setFormValorRef(e.target.value)}
                    placeholder="0.00"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-semibold text-slate-700">
                    Enquadramento Padrão
                  </label>
                  <select
                    value={formEnquadramento}
                    onChange={(e) => setFormEnquadramento(e.target.value as Enquadramento)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-slate-900"
                  >
                    <option value="GERAL">Cota Geral (Fonte 500)</option>
                    <option value="OP">Orçamento Participativo (OP)</option>
                    <option value="CONVENIO">Convênio</option>
                    <option value="RECURSOS_EXTRA">Recursos Extra</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1 block font-semibold text-slate-700">
                    Observação interna (PROAD)
                  </label>
                  <input
                    type="text"
                    value={formObservacoes}
                    onChange={(e) => setFormObservacoes(e.target.value)}
                    placeholder="Ex.: Conciliado DAS -> PRAE"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-slate-900"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block font-semibold text-slate-700">
                  Justificativa base (opcional — pré-preenchida no rascunho para a unidade
                  revisar)
                </label>
                <textarea
                  rows={3}
                  value={formJustificativa}
                  onChange={(e) => setFormJustificativa(e.target.value)}
                  placeholder="Se vazio, herda do DFD base ou gera texto padrão orientativo."
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-slate-900 focus:border-[#003366] focus:outline-none"
                />
              </div>

              <label className="inline-flex items-center gap-2 font-semibold text-slate-800">
                <input
                  type="checkbox"
                  checked={formAtivo}
                  onChange={(e) => setFormAtivo(e.target.checked)}
                  className="rounded border-slate-300"
                />
                Ativo (gerar automaticamente em rascunho ao abrir novos PCAs a partir de{" "}
                {anoMinimoGeracao})
              </label>

              <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
                <button
                  type="button"
                  onClick={() => setModalAberto(false)}
                  className="rounded-xl border border-slate-200 px-4 py-2 font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isPending}
                  className="rounded-xl bg-[#003366] px-4 py-2 font-semibold text-white hover:bg-[#002855] disabled:opacity-50"
                >
                  {isPending ? "Salvando..." : "Salvar Demanda Recorrente"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
