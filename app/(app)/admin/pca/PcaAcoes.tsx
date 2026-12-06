"use client";

import { useState, useTransition } from "react";
import {
  aprovarTodosDfdsPendentesPcaAction,
  ativarPcaAction,
  criarOuAtualizarPcaAction,
  desativarPcaAction,
  toggleAberturaExtraAction,
  toggleConcluidoAction,
} from "@/lib/actions/admin";
import {
  publicarPcaEEncaminharParaEtpAction,
  publicarPcaViaApiPncpAction,
} from "@/lib/actions/minutas-juridico";
import { sincronizarRecorrentesNoPcaAction } from "@/lib/actions/recorrentes";
import { reconciliarExecucaoSgcAction } from "@/lib/actions/renovacao-contratual";

interface PcaResumo {
  ano: number;
  ativo: boolean;
  aberturaExtraGeral: boolean;
  concluido: boolean;
  cotaGeral?: number;
  cotaOP?: number;
  dataAberturaIso?: string;
  dataFechamentoIso?: string;
  dfdsAguardandoAprovacao?: number;
  recorrentesAtivosTotal?: number;
  recorrentesGeradosNoAno?: number;
}

export default function PcaAcoes({ pca }: { pca: PcaResumo }) {
  const [isPending, startTransition] = useTransition();
  const [erro, setErro] = useState<string | null>(null);
  const [sucesso, setSucesso] = useState<string | null>(null);
  const [editandoPca, setEditandoPca] = useState(false);

  function executar(fn: () => Promise<unknown>, msgSucesso?: string, aoConcluir?: () => void) {
    setErro(null);
    setSucesso(null);
    startTransition(async () => {
      try {
        const res = (await fn()) as { erro?: string; mensagem?: string } | undefined;
        if (res && typeof res === "object" && "erro" in res && res.erro) {
          setErro(res.erro);
          return;
        }
        if (res && typeof res === "object" && "mensagem" in res && res.mensagem) {
          setSucesso(res.mensagem);
        } else if (msgSucesso) {
          setSucesso(msgSucesso);
        }
        if (aoConcluir) aoConcluir();
      } catch (e) {
        setErro(e instanceof Error ? e.message : "Erro inesperado.");
      }
    });
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3 text-xs">
        {!pca.ativo ? (
          <button
            disabled={isPending}
            onClick={() => executar(() => ativarPcaAction(pca.ano))}
            className="rounded-lg bg-[#003366] px-2.5 py-1.5 font-medium text-white hover:bg-[#002244] disabled:opacity-60"
          >
            Ativar este PCA
          </button>
        ) : (
          <button
            disabled={isPending}
            onClick={() => executar(() => desativarPcaAction(pca.ano))}
            className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-slate-700 hover:bg-slate-100 disabled:opacity-60"
          >
            Desativar (tira da lista de seleção)
          </button>
        )}
        <button
          type="button"
          onClick={() => setEditandoPca((v) => !v)}
          className="rounded-lg border border-[#003366]/30 bg-slate-50 px-2.5 py-1.5 font-medium text-[#003366] hover:bg-slate-100"
        >
          {editandoPca ? "Fechar edição" : "Editar Cotas / Datas deste PCA"}
        </button>
        {(pca.dfdsAguardandoAprovacao ?? 0) > 0 && (
          <button
            type="button"
            disabled={isPending}
            onClick={() =>
              executar(
                () => aprovarTodosDfdsPendentesPcaAction(pca.ano),
                `Todos os ${pca.dfdsAguardandoAprovacao} DFDs pendentes do PCA ${pca.ano} foram aprovados com sucesso!`,
              )
            }
            className="rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
          >
            {isPending
              ? "Aprovando DFDs..."
              : `Aprovar todos os ${pca.dfdsAguardandoAprovacao} DFDs aguardando aprovação`}
          </button>
        )}
        <button
          type="button"
          disabled={isPending}
          onClick={() => executar(() => reconciliarExecucaoSgcAction(pca.ano))}
          className="rounded-lg border border-indigo-300 bg-indigo-50 px-2.5 py-1.5 font-semibold text-indigo-900 hover:bg-indigo-100 disabled:opacity-60"
          title="Consulta o SGC e atualiza vigências, status de contratos e percentuais de execução no PCA."
        >
          {isPending ? "Sincronizando SGC..." : "Sincronizar Execução (SGC)"}
        </button>
        {pca.ano >= 2028 && !pca.concluido && (pca.recorrentesAtivosTotal ?? 0) > 0 && (
          <button
            type="button"
            disabled={isPending}
            onClick={() =>
              executar(() => sincronizarRecorrentesNoPcaAction(pca.ano))
            }
            className="rounded-lg border border-sky-300 bg-sky-50 px-2.5 py-1.5 font-semibold text-sky-900 hover:bg-sky-100 disabled:opacity-60"
            title="Gera apenas os rascunhos recorrentes ativos que ainda não foram criados neste PCA (sem duplicar os existentes)."
          >
            {isPending
              ? "Sincronizando..."
              : `Sincronizar recorrentes (${pca.recorrentesGeradosNoAno ?? 0}/${pca.recorrentesAtivosTotal})`}
          </button>
        )}
        <label className="flex items-center gap-1">
          <input
            type="checkbox"
            defaultChecked={pca.aberturaExtraGeral}
            disabled={isPending}
            onChange={(e) => executar(() => toggleAberturaExtraAction(pca.ano, e.target.checked))}
          />
          Abertura extra geral (ignora janela de datas para todas as unidades)
        </label>
      </div>

      {editandoPca && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            executar(
              () => criarOuAtualizarPcaAction(fd),
              `Parâmetros do PCA ${pca.ano} atualizados com sucesso!`,
              () => setEditandoPca(false),
            );
          }}
          className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs sm:grid-cols-5"
        >
          <input type="hidden" name="ano" value={pca.ano} />
          <div>
            <label className="mb-1 block font-medium text-slate-700">Cota Geral (R$)</label>
            <input
              name="cotaGeral"
              type="number"
              step="0.01"
              required
              defaultValue={pca.cotaGeral ?? 0}
              className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
            />
          </div>
          <div>
            <label className="mb-1 block font-medium text-slate-700">Cota OP (R$)</label>
            <input
              name="cotaOP"
              type="number"
              step="0.01"
              required
              defaultValue={pca.cotaOP ?? 0}
              className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
            />
          </div>
          <div>
            <label className="mb-1 block font-medium text-slate-700">Data de abertura</label>
            <input
              name="dataAbertura"
              type="date"
              required
              defaultValue={pca.dataAberturaIso ?? ""}
              className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
            />
          </div>
          <div>
            <label className="mb-1 block font-medium text-slate-700">Data de fechamento</label>
            <input
              name="dataFechamento"
              type="date"
              required
              defaultValue={pca.dataFechamentoIso ?? ""}
              className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
            />
          </div>
          <div className="flex items-end gap-2">
            <button
              type="submit"
              disabled={isPending}
              className="rounded-lg bg-[#003366] px-3 py-1.5 font-semibold text-white hover:bg-[#002244] disabled:opacity-60"
            >
              {isPending ? "Salvando..." : "Salvar alterações"}
            </button>
            <button
              type="button"
              onClick={() => setEditandoPca(false)}
              className="text-xs text-slate-500 underline"
            >
              Cancelar
            </button>
          </div>
        </form>
      )}

      {/* Painel de Conclusão / Reabertura Oficial do PCA */}
      {pca.concluido ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border-2 border-emerald-300 bg-emerald-50/80 p-3.5 text-xs">
          <div className="flex-1 min-w-[16rem]">
            <p className="font-bold text-emerald-950">
              ✓ PCA {pca.ano} Concluído e Fechado para Novos Lançamentos
            </p>
            <p className="mt-0.5 text-[11px] text-emerald-900">
              O PCA {pca.ano} está oficialmente fechado. O botão <strong>Concluir PCA</strong> permanece desativado enquanto o exercício estiver concluído. Caso precise ajustar algum item, valor ou ID PNCP, clique em <strong>Revisar / Reabrir PCA</strong>.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled
              className="rounded-lg border border-slate-300 bg-slate-200 px-3 py-1.5 font-bold text-slate-500 cursor-not-allowed"
            >
              ✓ PCA Concluído
            </button>
            <button
              type="button"
              disabled={isPending}
              onClick={() => {
                if (
                  !window.confirm(
                    `Deseja reabrir o PCA ${pca.ano} para revisão? Novos lançamentos e ajustes voltarão a ser permitidos até que você conclua o PCA novamente.`,
                  )
                ) {
                  return;
                }
                executar(
                  () => toggleConcluidoAction(pca.ano, false),
                  `PCA ${pca.ano} reaberto para revisão com sucesso. Após concluir os ajustes, clique em "Concluir PCA" novamente.`,
                );
              }}
              className="rounded-lg border border-amber-500 bg-amber-50 px-3 py-1.5 font-bold text-amber-950 hover:bg-amber-100 disabled:opacity-60"
            >
              {isPending ? "Reabrindo..." : "Revisar / Reabrir PCA"}
            </button>
          </div>
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            executar(
              () => publicarPcaEEncaminharParaEtpAction(fd),
              `PCA ${pca.ano} concluído e fechado com sucesso! Agora utilize o menu "Encaminhamento aos Setores" para distribuir as demandas compiladas aos Setores Técnicos.`,
            );
          }}
          className="flex flex-wrap items-end justify-between gap-3 rounded-xl border border-indigo-200 bg-indigo-50/70 p-3.5 text-xs"
        >
          <input type="hidden" name="ano" value={pca.ano} />
          <div className="flex-1 min-w-[16rem]">
            <p className="font-semibold text-indigo-950">
              Conclusão Oficial do PCA {pca.ano} (Em Revisão / Aberto)
            </p>
            <p className="mt-0.5 text-[11px] text-indigo-800">
              Valida que todos os DFDs primários foram analisados e que todas as linhas compiladas possuem ID do PNCP (ex.: 925543-XX/{pca.ano}), concluindo e fechando o PCA. O encaminhamento aos Setores Técnicos é feito separadamente no menu <strong>Encaminhamento aos Setores</strong>.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={isPending}
              className="rounded-lg bg-[#353C7C] px-3.5 py-1.5 font-bold text-white hover:bg-[#1F294D] disabled:opacity-60"
            >
              {isPending ? "Validando IDs PNCP e concluindo..." : "Concluir PCA"}
            </button>
            <button
              type="button"
              disabled={isPending}
              onClick={() =>
                executar(
                  () => publicarPcaViaApiPncpAction(pca.ano),
                  `PCA ${pca.ano} publicado via API do PNCP e concluído! Prossiga no menu "Encaminhamento aos Setores".`,
                )
              }
              title="Requer credenciais de integrador do PNCP configuradas pela STI/UERN"
              className="rounded-lg border border-amber-400 bg-amber-50 px-3 py-1.5 font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-60"
            >
              Publicar PCA no PNCP (API Direta)
            </button>
          </div>
        </form>
      )}

      {erro && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">
          ⚠️ {erro}
        </div>
      )}
      {sucesso && <p className="text-xs font-medium text-emerald-700">{sucesso}</p>}
    </div>
  );
}
