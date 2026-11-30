"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import DesfazerAprovacaoBotao from "./admin/demandas/DesfazerAprovacaoBotao";
import BotaoExcluir from "./admin/BotaoExcluir";
import { adminExcluirDfdAction } from "@/lib/actions/dfd";

export interface HistoricoDfdLinha {
  id: string;
  descricaoSumaria: string;
  unidadeNome: string;
  status: string;
  motivoReprovacao: string | null;
  updatedAtIso: string;
}

type OrdenacaoHistorico = "RECENTES" | "DESCRICAO_ASC" | "UNIDADE_ASC" | "STATUS_ASC";

export default function HistoricoAprovacaoTabela({
  historico,
}: {
  historico: HistoricoDfdLinha[];
}) {
  const [busca, setBusca] = useState("");
  const [ordenacao, setOrdenacao] = useState<OrdenacaoHistorico>("RECENTES");

  const filtrados = useMemo(() => {
    const q = busca.trim().toLowerCase();
    const lista = historico.filter((d) => {
      if (!q) return true;
      return (
        d.descricaoSumaria.toLowerCase().includes(q) ||
        d.unidadeNome.toLowerCase().includes(q) ||
        d.status.toLowerCase().includes(q) ||
        (d.motivoReprovacao ?? "").toLowerCase().includes(q)
      );
    });

    return [...lista].sort((a, b) => {
      switch (ordenacao) {
        case "DESCRICAO_ASC":
          return a.descricaoSumaria.localeCompare(b.descricaoSumaria, "pt-BR");
        case "UNIDADE_ASC":
          return a.unidadeNome.localeCompare(b.unidadeNome, "pt-BR");
        case "STATUS_ASC":
          return a.status.localeCompare(b.status, "pt-BR");
        case "RECENTES":
        default:
          return b.updatedAtIso.localeCompare(a.updatedAtIso);
      }
    });
  }, [historico, busca, ordenacao]);

  return (
    <div className="rounded-2xl border border-slate-100 bg-white shadow-sm p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-slate-900">
          Histórico recente ({filtrados.length})
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder="Filtrar histórico por descrição ou unidade..."
            className="w-60 rounded-xl border border-slate-300 px-3 py-1 text-xs"
          />
          <select
            value={ordenacao}
            onChange={(e) => setOrdenacao(e.target.value as OrdenacaoHistorico)}
            className="rounded-xl border border-slate-300 px-2.5 py-1 text-xs"
          >
            <option value="RECENTES">Ordenar: Mais recentes</option>
            <option value="DESCRICAO_ASC">Ordenar: Descrição (A → Z)</option>
            <option value="UNIDADE_ASC">Ordenar: Unidade (A → Z)</option>
            <option value="STATUS_ASC">Ordenar: Status</option>
          </select>
        </div>
      </div>

      <table className="w-full text-sm">
        <thead className="text-left text-slate-500">
          <tr>
            <th
              onClick={() => setOrdenacao("DESCRICAO_ASC")}
              className="cursor-pointer py-1 font-medium hover:text-slate-900"
            >
              Descrição ↕
            </th>
            <th
              onClick={() => setOrdenacao("UNIDADE_ASC")}
              className="cursor-pointer py-1 font-medium hover:text-slate-900"
            >
              Unidade ↕
            </th>
            <th
              onClick={() => setOrdenacao("STATUS_ASC")}
              className="cursor-pointer py-1 font-medium hover:text-slate-900"
            >
              Status ↕
            </th>
            <th className="py-1 font-medium text-right">Ações</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {filtrados.map((d) => (
            <tr key={d.id}>
              <td className="py-2 text-slate-900">{d.descricaoSumaria}</td>
              <td className="py-2 text-slate-600">{d.unidadeNome}</td>
              <td className="py-2 text-slate-600">
                {d.status === "APROVADO"
                  ? "Aprovado"
                  : `Reprovado — ${d.motivoReprovacao || "Sem motivo registrado"}`}
              </td>
              <td className="py-2 text-right">
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <Link
                    href={`/dfd/${d.id}`}
                    className="text-xs font-medium text-[#003366] underline hover:text-[#002244]"
                  >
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
          {filtrados.length === 0 && (
            <tr>
              <td colSpan={4} className="py-4 text-center text-slate-400 text-xs">
                Nenhum registro encontrado no histórico.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
