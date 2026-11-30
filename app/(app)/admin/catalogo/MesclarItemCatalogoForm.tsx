"use client";

import { useMemo, useState, useTransition } from "react";
import { mesclarItemCatalogoAction } from "@/lib/actions/admin";
import { brl } from "@/lib/formato";

export interface ItemCatalogoResumoMescla {
  id: string;
  categoriaId: string;
  categoriaNome: string;
  item: string;
  valor: number;
  tipoBem: "CONSUMO" | "PERMANENTE";
  usoDfdCount: number;
}

export default function MesclarItemCatalogoForm({
  itemOrigem,
  todosItens,
}: {
  itemOrigem: ItemCatalogoResumoMescla;
  todosItens: ItemCatalogoResumoMescla[];
}) {
  const [aberto, setAberto] = useState(false);
  const [apenasMesmaCategoria, setApenasMesmaCategoria] = useState(true);
  const [buscaDestino, setBuscaDestino] = useState("");
  const [destinoId, setDestinoId] = useState("");
  const [atualizarValoresDfd, setAtualizarValoresDfd] = useState(false);
  const [justificativa, setJustificativa] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const candidatos = useMemo(() => {
    const q = buscaDestino.trim().toLowerCase();
    return todosItens.filter((c) => {
      if (c.id === itemOrigem.id) return false;
      if (apenasMesmaCategoria && c.categoriaId !== itemOrigem.categoriaId) return false;
      if (q && !c.item.toLowerCase().includes(q) && !c.categoriaNome.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [todosItens, itemOrigem.id, itemOrigem.categoriaId, apenasMesmaCategoria, buscaDestino]);

  if (!aberto) {
    return (
      <button
        type="button"
        onClick={() => {
          setErro(null);
          setDestinoId("");
          setBuscaDestino("");
          setAberto(true);
        }}
        className="text-xs font-semibold text-[#003366] underline hover:text-[#002244]"
      >
        Mesclar
      </button>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]"
      onClick={() => !isPending && setAberto(false)}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              Mesclar Item de Catálogo
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Transfere todos os itens lançados em DFDs para outro item padronizado do catálogo e
              remove esta duplicata sem perder nenhum lançamento.
            </p>
          </div>
          <button
            type="button"
            disabled={isPending}
            onClick={() => setAberto(false)}
            className="rounded-lg border border-slate-200 px-2 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-100"
          >
            ✕
          </button>
        </div>

        <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs space-y-1">
          <p className="font-semibold text-amber-900">Item de origem (será unificado e removido):</p>
          <p className="text-slate-900 font-medium">{itemOrigem.item}</p>
          <p className="text-slate-600">
            Categoria: <strong>{itemOrigem.categoriaNome}</strong> • Valor:{" "}
            <strong>{brl(itemOrigem.valor)}</strong> • Tipo:{" "}
            <strong>{itemOrigem.tipoBem === "CONSUMO" ? "Consumo" : "Permanente"}</strong> • Em uso
            em: <strong>{itemOrigem.usoDfdCount} lançamento(s) de DFD</strong>
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!destinoId) {
              setErro("Selecione o item de destino para concluir a mesclagem.");
              return;
            }
            setErro(null);
            const fd = new FormData();
            fd.set("destinoId", destinoId);
            if (atualizarValoresDfd) fd.set("atualizarValoresDfd", "on");
            if (justificativa.trim()) fd.set("justificativa", justificativa.trim());

            startTransition(async () => {
              const res = await mesclarItemCatalogoAction(itemOrigem.id, fd);
              if (res.erro) {
                setErro(res.erro);
                return;
              }
              setAberto(false);
            });
          }}
          className="space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-xs font-semibold text-slate-700">
              Escolher Item Padronizado de Destino ({candidatos.length} opções)
            </label>
            <label className="flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={apenasMesmaCategoria}
                onChange={(e) => {
                  setApenasMesmaCategoria(e.target.checked);
                  setDestinoId("");
                }}
              />
              <span>Apenas da categoria {itemOrigem.categoriaNome}</span>
            </label>
          </div>

          <input
            type="search"
            value={buscaDestino}
            onChange={(e) => setBuscaDestino(e.target.value)}
            placeholder="Pesquisar item de destino pelo nome..."
            className="w-full rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
          />

          <select
            name="destinoId"
            required
            value={destinoId}
            onChange={(e) => setDestinoId(e.target.value)}
            size={6}
            className="w-full rounded-xl border border-slate-300 p-2 text-xs"
          >
            {candidatos.map((c) => (
              <option key={c.id} value={c.id} className="py-1">
                {!apenasMesmaCategoria ? `[${c.categoriaNome}] ` : ""}[
                {c.tipoBem === "CONSUMO" ? "Consumo" : "Permanente"}] {c.item.slice(0, 85)} —{" "}
                {brl(c.valor)} ({c.usoDfdCount} DFD)
              </option>
            ))}
          </select>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Observação para o DFD Primário e Linha do Tempo (opcional)
            </label>
            <input
              type="text"
              value={justificativa}
              onChange={(e) => setJustificativa(e.target.value)}
              placeholder="Ex.: Unificação de item duplicado / padronização para bem permanente"
              className="w-full rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
            />
          </div>

          <label className="flex items-start gap-2 rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={atualizarValoresDfd}
              onChange={(e) => setAtualizarValoresDfd(e.target.checked)}
              className="mt-0.5"
            />
            <span>
              Recalcular também o valor unitário e total nos DFDs pelo preço do item de destino{" "}
              <span className="text-slate-500">
                (desmarcado = preserva os valores financeiros e cotas atuais dos DFDs)
              </span>
            </span>
          </label>

          <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-2.5 text-[11px] text-slate-700">
            <strong>Rastreabilidade garantida:</strong> O nome original demandado pela unidade
            ficará consignado no card do item dentro do DFD primário, no PDF e na Linha do Tempo
            do item para ciência do solicitante e da administração.
          </div>

          {erro && <p className="text-xs font-medium text-red-600">{erro}</p>}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              disabled={isPending}
              onClick={() => setAberto(false)}
              className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isPending || !destinoId}
              className="rounded-xl bg-[#003366] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#002244] disabled:opacity-60"
            >
              {isPending ? "Mesclando..." : "Confirmar Mesclagem"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
