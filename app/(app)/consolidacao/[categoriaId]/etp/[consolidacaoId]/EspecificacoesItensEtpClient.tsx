"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { formatarQuantidade } from "@/lib/agrupar-itens-consolidacao";
import { salvarEspecificacaoTecnicaItemEtpAction } from "@/lib/actions/consolidacao";
import { BookOpen, CheckCircle2, Save } from "lucide-react";

export interface ItemEtpEspecificacaoRow {
  id: string;
  ordem: number;
  item: string;
  especificacaoCompleta: string | null;
  descricaoCatalogoAtual: string | null;
  existeNoCatalogo: boolean;
  quantidade: number;
  unidadesDemandantes: string | null;
}

function CardEspecificacaoItem({
  consolidacaoId,
  row,
  indice,
  podeEditar,
}: {
  consolidacaoId: string;
  row: ItemEtpEspecificacaoRow;
  indice: number;
  podeEditar: boolean;
}) {
  const router = useRouter();
  const valorInicial =
    row.especificacaoCompleta &&
    row.especificacaoCompleta.trim() !== row.item.trim()
      ? row.especificacaoCompleta
      : (row.descricaoCatalogoAtual ?? "");

  const veioDoCatalogo =
    Boolean(row.descricaoCatalogoAtual) &&
    (!row.especificacaoCompleta ||
      row.especificacaoCompleta.trim() === row.item.trim() ||
      row.especificacaoCompleta.trim() === row.descricaoCatalogoAtual?.trim());

  const [texto, setTexto] = useState(valorInicial);
  const [retroalimentarCatalogo, setRetroalimentarCatalogo] = useState(row.existeNoCatalogo);
  const [isPending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const temEspecificacao = texto.trim().length > 0;

  function salvar() {
    setErro(null);
    setFeedback(null);
    startTransition(async () => {
      try {
        const res = await salvarEspecificacaoTecnicaItemEtpAction({
          consolidacaoId,
          itemEtpId: row.id,
          especificacaoCompleta: texto,
          retroalimentarCatalogo: row.existeNoCatalogo && retroalimentarCatalogo,
        });
        setFeedback(
          res?.catalogoAtualizado
            ? "Especificação salva no ETP/TR e retroalimentada automaticamente no Catálogo Institucional!"
            : "Especificação técnica salva no ETP/TR!",
        );
        router.refresh();
      } catch (e) {
        setErro(e instanceof Error ? e.message : "Erro ao salvar especificação.");
      }
    });
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 space-y-2.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded bg-[#003366] px-1.5 py-0.5 text-[10px] font-bold text-white">
              Item {indice + 1}
            </span>
            <h3 className="text-xs font-bold text-slate-900">{row.item}</h3>
          </div>
          <p className="mt-0.5 text-[11px] text-slate-500">
            Qtd. compilada: <strong>{formatarQuantidade(row.quantidade)}</strong>
            {row.unidadesDemandantes ? ` • Demandantes: ${row.unidadesDemandantes}` : ""}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {veioDoCatalogo && temEspecificacao && (
            <span className="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-blue-800">
              <BookOpen className="h-3 w-3" />
              Puxado do Catálogo
            </span>
          )}
          {temEspecificacao ? (
            <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
              Especificação preenchida
            </span>
          ) : (
            <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
              Sem especificação detalhada
            </span>
          )}
        </div>
      </div>

      <div>
        <label className="mb-1 block text-[11px] font-semibold text-slate-700">
          Descrição / Especificação Técnica Detalhada (constará no ETP e no Termo de Referência)
        </label>
        <textarea
          rows={3}
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          disabled={!podeEditar || isPending}
          placeholder="Descreva aqui as especificações técnicas completas do item (dimensões, material, desempenho, normas técnicas, garantia, acessórios inclusos...). Se já constar no Catálogo, você pode apenas refinar o texto."
          className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-800 focus:border-[#003366] focus:outline-none disabled:bg-slate-100"
        />
      </div>

      {podeEditar && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {row.existeNoCatalogo ? (
            <label className="flex items-center gap-2 text-[11px] text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={retroalimentarCatalogo}
                onChange={(e) => setRetroalimentarCatalogo(e.target.checked)}
                disabled={isPending}
              />
              <span>
                <strong>Retroalimentar também no Catálogo Institucional</strong> (ficará disponível
                automaticamente no catálogo e sob clique nos DFDs)
              </span>
            </label>
          ) : (
            <span className="text-[11px] text-slate-400">
              Item de descrição livre (não vinculado a item fixo do catálogo — salvo apenas neste
              ETP/TR).
            </span>
          )}

          <button
            type="button"
            disabled={isPending}
            onClick={salvar}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#003366] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#002244] disabled:opacity-60"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{isPending ? "Salvando..." : "Salvar Especificação"}</span>
          </button>
        </div>
      )}

      {feedback && (
        <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700">
          <CheckCircle2 className="h-3.5 w-3.5" />
          <span>{feedback}</span>
        </p>
      )}
      {erro && <p className="text-[11px] font-semibold text-red-700">{erro}</p>}
    </div>
  );
}

export default function EspecificacoesItensEtpClient({
  consolidacaoId,
  itens,
  podeEditar,
}: {
  consolidacaoId: string;
  itens: ItemEtpEspecificacaoRow[];
  podeEditar: boolean;
}) {
  const [expandido, setExpandido] = useState(true);

  if (itens.length === 0) return null;

  const preenchidos = itens.filter((r) => {
    const t =
      r.especificacaoCompleta && r.especificacaoCompleta.trim() !== r.item.trim()
        ? r.especificacaoCompleta
        : r.descricaoCatalogoAtual;
    return Boolean(t?.trim());
  }).length;

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900">
            Especificações Técnicas Detalhadas por Item ({preenchidos}/{itens.length} preenchido(s))
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Cada item consolidado possui seu próprio card de especificação técnica. Quando já
            cadastrada no Catálogo, a descrição aparece pré-carregada para uso ou refinamento; caso
            contrário, preencha abaixo para compor o ETP/TR e retroalimentar o Catálogo
            automaticamente.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setExpandido((v) => !v)}
          className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
        >
          {expandido ? "Recolher cards" : `Expandir ${itens.length} item(ns)`}
        </button>
      </div>

      {expandido && (
        <div className="space-y-3">
          {itens.map((row, idx) => (
            <CardEspecificacaoItem
              key={row.id}
              consolidacaoId={consolidacaoId}
              row={row}
              indice={idx}
              podeEditar={podeEditar}
            />
          ))}
        </div>
      )}
    </div>
  );
}
