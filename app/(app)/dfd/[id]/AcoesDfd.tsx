"use client";

import { useState, useTransition } from "react";
import {
  confirmarRevisaoDfdRecorrenteAction,
  enviarParaAprovacaoAction,
  enviarParaUnidadeAction,
  excluirDfdAction,
  reabrirParaSetorAction,
} from "@/lib/actions/dfd";

export default function AcoesDfd({
  dfdId,
  podeEditar,
  totalItens,
  papel,
  mensagemBloqueio,
  podeReabrirParaSetor,
  podeEnviar = true,
  podeExcluir = true,
  geradoAutomaticamente = false,
  revisadoAposGeracao = true,
}: {
  dfdId: string;
  podeEditar: boolean;
  totalItens: number;
  papel: "UNIDADE" | "SETOR_INTERNO";
  mensagemBloqueio?: string;
  podeReabrirParaSetor?: boolean;
  podeEnviar?: boolean;
  podeExcluir?: boolean;
  geradoAutomaticamente?: boolean;
  revisadoAposGeracao?: boolean;
}) {
  const [isPending, startTransition] = useTransition();
  const [erro, setErro] = useState<string | null>(null);

  if (!podeEditar && !podeReabrirParaSetor) {
    if (!mensagemBloqueio) return null;
    return (
      <div className="rounded-2xl border border-amber-100 bg-amber-50 p-4 text-sm text-amber-800">
        {mensagemBloqueio}
      </div>
    );
  }

  const rodar = (fn: () => Promise<{ erro?: string } | void>) => {
    setErro(null);
    startTransition(async () => {
      const resultado = await fn();
      if (resultado?.erro) setErro(resultado.erro);
    });
  };

  const pendenteRevisaoRecorrente =
    podeEditar && geradoAutomaticamente && !revisadoAposGeracao;

  return (
    <div className="space-y-3 rounded-2xl border border-slate-100 bg-white shadow-sm p-4">
      {mensagemBloqueio && (
        <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">{mensagemBloqueio}</p>
      )}
      {pendenteRevisaoRecorrente && (
        <div className="flex flex-col gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-3 text-xs text-amber-950 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="font-semibold">
              Conferência obrigatória pendente (Demanda Recorrente)
            </p>
            <p className="mt-0.5 text-amber-900">
              Antes de enviar, revise os dados gerais, quantidades e valores estimados.
              Salvar qualquer alteração ou clicar ao lado libera o envio.
            </p>
          </div>
          <button
            type="button"
            disabled={isPending}
            onClick={() => rodar(() => confirmarRevisaoDfdRecorrenteAction(dfdId))}
            className="shrink-0 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
          >
            {isPending ? "Confirmando..." : "Confirmar conferência dos dados"}
          </button>
        </div>
      )}
      <div className="flex flex-wrap gap-3">
        {podeEditar && papel === "UNIDADE" && podeEnviar && (
          <button
            disabled={isPending || totalItens === 0 || pendenteRevisaoRecorrente}
            title={
              pendenteRevisaoRecorrente
                ? "Confirme a conferência dos dados recorrentes antes de enviar."
                : undefined
            }
            onClick={() => rodar(() => enviarParaAprovacaoAction(dfdId))}
            className="rounded-xl bg-[#003366] px-3 py-2 text-sm font-medium text-white hover:bg-[#002244] disabled:cursor-not-allowed disabled:opacity-50"
          >
            Enviar para aprovação da PROAD
          </button>
        )}
        {podeEditar && papel === "SETOR_INTERNO" && (
          <button
            disabled={isPending || totalItens === 0 || pendenteRevisaoRecorrente}
            onClick={() => rodar(() => enviarParaUnidadeAction(dfdId))}
            className="rounded-xl bg-[#003366] px-3 py-2 text-sm font-medium text-white hover:bg-[#002244] disabled:cursor-not-allowed disabled:opacity-50"
          >
            Enviar para revisão da Unidade
          </button>
        )}
        {podeReabrirParaSetor && (
          <button
            disabled={isPending}
            onClick={() => rodar(() => reabrirParaSetorAction(dfdId))}
            className="rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          >
            Reabrir para o setor editar
          </button>
        )}
        {podeEditar && podeExcluir && (
          <button
            disabled={isPending}
            onClick={() => {
              if (!confirm("Excluir este DFD?")) return;
              rodar(() => excluirDfdAction(dfdId));
            }}
            className="rounded-md border border-red-300 px-3 py-2 text-sm text-red-700 hover:bg-red-50 disabled:opacity-60"
          >
            Excluir
          </button>
        )}
      </div>
      {erro && <p className="text-sm text-red-600">{erro}</p>}
    </div>
  );
}
