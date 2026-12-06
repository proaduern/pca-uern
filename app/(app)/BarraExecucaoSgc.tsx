"use client";

import { brl } from "@/lib/formato";
import { calcularPercentualExecucaoPca } from "@/lib/renovacao-contratual";

export interface DadosExecucaoBarra {
  valorPlanejado: number;
  valorAtestado: number;
  valorEmAteste?: number;
  valorPago?: number;
  qtdMedicoes?: number;
  qtdEntregas?: number;
  sgcNumeroContrato?: string | null;
  sgcStatusContrato?: string | null;
  ultimaNf?: string | null;
}

export default function BarraExecucaoSgc({
  dados,
  compacto = false,
}: {
  dados: DadosExecucaoBarra;
  compacto?: boolean;
}) {
  const calc = calcularPercentualExecucaoPca(
    dados.valorAtestado,
    dados.valorPlanejado,
  );

  const corBarra =
    calc.faixa === "EXCEDIDA"
      ? "bg-red-500"
      : calc.faixa === "PLENA"
        ? "bg-emerald-500"
        : calc.faixa === "AVANCADA"
          ? "bg-indigo-500"
          : calc.faixa === "INICIAL"
            ? "bg-sky-500"
            : "bg-slate-300";

  const corTexto =
    calc.faixa === "EXCEDIDA"
      ? "text-red-700 font-bold"
      : calc.faixa === "PLENA"
        ? "text-emerald-700 font-semibold"
        : calc.faixa === "AVANCADA"
          ? "text-indigo-700 font-semibold"
          : calc.faixa === "INICIAL"
            ? "text-sky-700 font-semibold"
            : "text-slate-500";

  const temExecucaoOuContrato =
    Boolean(dados.sgcNumeroContrato) ||
    dados.valorAtestado > 0 ||
    (dados.valorEmAteste ?? 0) > 0;

  if (compacto && !temExecucaoOuContrato) {
    return (
      <div className="min-w-[115px] space-y-1">
        <div className="flex items-center justify-between text-[10px] text-slate-400">
          <span>0%</span>
          <span>SGC: —</span>
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
          <div className="h-full w-0 rounded-full bg-slate-300" />
        </div>
      </div>
    );
  }

  return (
    <div
      className={compacto ? "min-w-[140px] space-y-1" : "space-y-1.5"}
      title={`Planejado PCA: ${brl(dados.valorPlanejado)} | Atestado SGC: ${brl(dados.valorAtestado)} | Pago: ${brl(dados.valorPago ?? 0)} | Em conferência/ateste: ${brl(dados.valorEmAteste ?? 0)}${dados.ultimaNf ? ` | Última NF: ${dados.ultimaNf}` : ""}`}
    >
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <span className={corTexto}>
          {calc.percentualReal.toLocaleString("pt-BR", {
            minimumFractionDigits: 1,
            maximumFractionDigits: 1,
          })}
          % executado
          {calc.acimaDoPlanejado && " (acima do PCA!)"}
        </span>
        {!compacto && (
          <span className="text-[11px] text-slate-600">
            <strong>{brl(dados.valorAtestado)}</strong> / {brl(dados.valorPlanejado)}
          </span>
        )}
      </div>

      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100 ring-1 ring-inset ring-slate-200/70">
        <div
          className={`h-full rounded-full transition-all duration-300 ${corBarra}`}
          style={{ width: `${Math.max(calc.percentualBarra > 0 ? 3 : 0, calc.percentualBarra)}%` }}
        />
      </div>

      {compacto ? (
        <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] text-slate-500">
          <span>{brl(dados.valorAtestado)}</span>
          {dados.sgcNumeroContrato && (
            <span className="truncate font-mono text-[10px] text-sky-800">
              {dados.sgcNumeroContrato}
            </span>
          )}
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
          {(dados.qtdMedicoes ?? 0) > 0 && (
            <span>
              <strong>{dados.qtdMedicoes}</strong> medição(ões) atestada(s)
            </span>
          )}
          {(dados.qtdEntregas ?? 0) > 0 && (
            <span>
              <strong>{dados.qtdEntregas}</strong> entrega(s) concluída(s)
            </span>
          )}
          {(dados.valorPago ?? 0) > 0 && (
            <span className="text-emerald-700">
              Pago: <strong>{brl(dados.valorPago ?? 0)}</strong>
            </span>
          )}
          {(dados.valorEmAteste ?? 0) > 0 && (
            <span className="text-amber-700">
              Em ateste: <strong>{brl(dados.valorEmAteste ?? 0)}</strong>
            </span>
          )}
          {dados.ultimaNf && <span>Última NF: {dados.ultimaNf}</span>}
        </div>
      )}
    </div>
  );
}
