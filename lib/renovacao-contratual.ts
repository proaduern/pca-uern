export type StatusRenovacaoContratual =
  | "PENDENTE_CONFIRMACAO"
  | "CONFIRMADA_PRORROGACAO"
  | "NAO_PRORROGARA_NOVA_LICITACAO";

export type ModalidadeConsolidacao = "RENOVACAO" | "NOVA" | "DIVERSOS";

export const LIMITE_DECENAL_MESES = 120; // Lei 14.133/2021, art. 107 (10 anos)
export const LIMIAR_DIVERGENCIA_VALOR_PERCENTUAL = 15; // ±15%

export function resolverModalidadeConsolidacao(
  tiposDemanda: Array<string | null | undefined>,
): ModalidadeConsolidacao {
  const distintos = new Set(tiposDemanda.filter(Boolean));
  if (distintos.size === 0) return "NOVA";
  if (distintos.size === 1) {
    const unico = [...distintos][0];
    return unico === "RENOVACAO" ? "RENOVACAO" : "NOVA";
  }
  if (distintos.has("RENOVACAO")) return "DIVERSOS";
  return "NOVA";
}

export function calcularNovaVigenciaPosProrrogacao(
  vigenciaFim: Date | string,
  prazoMeses: number,
): Date {
  const base = typeof vigenciaFim === "string" ? new Date(vigenciaFim) : new Date(vigenciaFim.getTime());
  if (Number.isNaN(base.getTime())) {
    throw new Error("Data de término da vigência atual inválida.");
  }
  const ano = base.getUTCFullYear();
  const mes = base.getUTCMonth();
  const dia = base.getUTCDate();

  const totalMeses = mes + prazoMeses;
  const novoAno = ano + Math.floor(totalMeses / 12);
  const novoMes = ((totalMeses % 12) + 12) % 12;

  // Último dia do mês destino (evita pular de 31/jan + 1m para 03/mar)
  const ultimoDiaMesDestino = new Date(Date.UTC(novoAno, novoMes + 1, 0)).getUTCDate();
  const novoDia = Math.min(dia, ultimoDiaMesDestino);

  return new Date(Date.UTC(novoAno, novoMes, novoDia));
}

export function validarElegibilidadeRenovacaoSgc(params: {
  statusContrato: string;
  anosVigenciaAcumulados: number;
  prazoMeses: number;
}): { valido: true } | { valido: false; erro: string } {
  if (params.statusContrato !== "ATIVO") {
    return {
      valido: false,
      erro: `Trava SGC (T3): este contrato está com status "${params.statusContrato}" no SGC e não pode ser confirmado como renovação contratual. Se necessário, reverta para Nova Contratação/Licitação.`,
    };
  }

  if (!Number.isInteger(params.prazoMeses) || params.prazoMeses < 1 || params.prazoMeses > 60) {
    return {
      valido: false,
      erro: "Informe um prazo de prorrogação válido entre 1 e 60 meses.",
    };
  }

  const mesesAtuaisEstimados = Math.max(0, Math.round(params.anosVigenciaAcumulados * 12));
  const totalMesesAposProrrogacao = mesesAtuaisEstimados + params.prazoMeses;
  if (totalMesesAposProrrogacao > LIMITE_DECENAL_MESES) {
    return {
      valido: false,
      erro: `Trava Lei 14.133/2021 (T3): o contrato já acumula ${params.anosVigenciaAcumulados} ano(s) de vigência no SGC. Prorrogar por mais ${params.prazoMeses} meses ultrapassaria o limite decenal (10 anos / 120 meses). Registre como "Não será prorrogado" para iniciar nova licitação.`,
    };
  }

  return { valido: true };
}

export function calcularDivergenciaValorPcaSgc(
  valorPlanejadoPca: number,
  valorAnualizadoSgc: number | null | undefined,
): {
  divergenciaPercentual: number;
  alertaDivergencia: boolean;
} {
  if (!valorAnualizadoSgc || valorAnualizadoSgc <= 0 || valorPlanejadoPca <= 0) {
    return { divergenciaPercentual: 0, alertaDivergencia: false };
  }
  const diff = Math.abs(valorPlanejadoPca - valorAnualizadoSgc);
  const pct = Math.round((diff / valorAnualizadoSgc) * 1000) / 10;
  return {
    divergenciaPercentual: pct,
    alertaDivergencia: pct > LIMIAR_DIVERGENCIA_VALOR_PERCENTUAL,
  };
}

export interface CalculoPercentualExecucao {
  percentualReal: number;
  percentualBarra: number;
  acimaDoPlanejado: boolean;
  faixa: "ZERO" | "INICIAL" | "AVANCADA" | "PLENA" | "EXCEDIDA";
}

export function calcularPercentualExecucaoPca(
  valorExecutadoAtestado: number,
  valorPlanejadoPca: number,
): CalculoPercentualExecucao {
  if (valorPlanejadoPca <= 0 || valorExecutadoAtestado <= 0) {
    return {
      percentualReal: 0,
      percentualBarra: 0,
      acimaDoPlanejado: false,
      faixa: "ZERO",
    };
  }
  const percentualReal = Math.round((valorExecutadoAtestado / valorPlanejadoPca) * 10000) / 100;
  const percentualBarra = Math.min(100, Math.max(0, percentualReal));
  const acimaDoPlanejado = percentualReal > 100;

  let faixa: CalculoPercentualExecucao["faixa"] = "INICIAL";
  if (acimaDoPlanejado) faixa = "EXCEDIDA";
  else if (percentualReal >= 90) faixa = "PLENA";
  else if (percentualReal >= 50) faixa = "AVANCADA";

  return {
    percentualReal,
    percentualBarra,
    acimaDoPlanejado,
    faixa,
  };
}

export function renovacaoEstaResolvida(consolidacao: {
  renovacaoStatus?: string | null;
  sgcStatusContrato?: string | null;
}): boolean {
  return (
    consolidacao.renovacaoStatus === "CONFIRMADA_PRORROGACAO" &&
    (!consolidacao.sgcStatusContrato || consolidacao.sgcStatusContrato === "ATIVO")
  );
}

export function contratoRenovadoFoiEncerradoNoSgc(consolidacao: {
  renovacaoStatus?: string | null;
  sgcStatusContrato?: string | null;
}): boolean {
  return (
    consolidacao.renovacaoStatus === "CONFIRMADA_PRORROGACAO" &&
    Boolean(consolidacao.sgcStatusContrato) &&
    consolidacao.sgcStatusContrato !== "ATIVO"
  );
}
