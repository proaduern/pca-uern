"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { exigirAdmin, exigirSetorTecnico } from "@/lib/auth";
import {
  calcularDivergenciaValorPcaSgc,
  calcularNovaVigenciaPosProrrogacao,
  calcularPercentualExecucaoPca,
  validarElegibilidadeRenovacaoSgc,
} from "@/lib/renovacao-contratual";
import { extrairCodigosPncpDistintos } from "@/lib/agrupar-itens-consolidacao";

function getSgcConfig() {
  const sgcBaseUrl =
    process.env.SGC_API_URL || "https://sgc-uern.vercel.app";
  const serviceKey =
    process.env.PROAD_SERVICE_KEY ||
    "proad_interop_internal_service_key_2026_uern";
  return { sgcBaseUrl: sgcBaseUrl.replace(/\/$/, ""), serviceKey };
}

export interface ResultadoRenovacaoAction {
  ok?: boolean;
  erro?: string;
  mensagem?: string;
  alertaValor?: string | null;
}

/**
 * Confirma (ou nega) a renovação contratual de uma Consolidação Técnica no Setor Técnico.
 *
 * TRAVAS APLICADAS:
 * - D1 (Rígida): se `seraProrrogado === true`, EXIGE `sgcContratoId` válido e ATIVO no SGC.
 * - T1 (SSoT): Nº Contrato, Fornecedor, Vigência Atual e Valor são obtidos diretamente do SGC.
 * - T3 (Lei 14.133/21): bloqueia contrato inativo/encerrado ou prorrogação > 10 anos (120 meses).
 * - T4 (Unicidade): bloqueia vincular o mesmo contrato do SGC a duas consolidações do mesmo PCA.
 * - T5 (Bidirecional): registra vínculo recíproco no SGC e já traz o snapshot real de execução.
 */
export async function confirmarRenovacaoContratualAction(params: {
  consolidacaoId: string;
  seraProrrogado: boolean;
  sgcContratoId?: string | null;
  prazoMeses?: number | null;
  justificativa?: string | null;
}): Promise<ResultadoRenovacaoAction> {
  const sessao = await exigirSetorTecnico();

  const cons = await prisma.consolidacaoTecnica.findUnique({
    where: { id: params.consolidacaoId },
    include: {
      categoria: { select: { id: true, nome: true, consolidarPorObjeto: true, codigoPcaPadrao: true } },
      setorTecnico: { select: { id: true, nome: true } },
      itensDfd: {
        where: { excluidoTecnicamente: false },
        select: { valorTotal: true, codigoPncpReferencia: true },
      },
      itensTecnicos: {
        where: { excluidoTecnicamente: false },
        select: { valorTotal: true },
      },
      estudoTecnicoPreliminar: { select: { status: true } },
      _count: { select: { statusLicitacao: true, processosExecucao: true } },
    },
  });

  if (!cons) return { erro: "Demanda/consolidação não encontrada." };

  if (sessao.tipo === "SETOR_TECNICO" && cons.setorTecnicoId !== sessao.id) {
    return { erro: "Você não tem permissão para atuar em demandas de outro setor técnico." };
  }

  if (
    cons.estudoTecnicoPreliminar?.status === "FINALIZADO" ||
    cons._count.statusLicitacao > 0 ||
    cons._count.processosExecucao > 0
  ) {
    return {
      erro: "Esta demanda já possui ETP finalizado ou avançou para Licitação/Execução e não pode ser convertida em renovação contratual.",
    };
  }

  const valorPlanejadoPca =
    cons.itensDfd.reduce((s, i) => s + Number(i.valorTotal || 0), 0) +
    cons.itensTecnicos.reduce((s, i) => s + Number(i.valorTotal || 0), 0);

  const codigosPncp = extrairCodigosPncpDistintos({
    codigosPncp: cons.codigosPncp,
    codigoPca: cons.codigoPca,
    itensCodigos: cons.itensDfd.map((i) => i.codigoPncpReferencia),
    fallbackCategoria: cons.categoria.consolidarPorObjeto ? null : cons.categoria.codigoPcaPadrao,
  });

  // CASO 1: NÃO SERÁ PRORROGADO -> Segue fluxo normal de nova contratação/licitação
  if (!params.seraProrrogado) {
    const motivo = (params.justificativa ?? "").trim();
    if (motivo.length < 10) {
      return {
        erro: "Informe a justificativa técnica explicando por que o contrato não será prorrogado (mínimo 10 caracteres).",
      };
    }

    // Se havia vínculo prévio no SGC, desvincula no SGC de forma segura
    if (cons.sgcContratoId) {
      const { sgcBaseUrl, serviceKey } = getSgcConfig();
      await fetch(
        `${sgcBaseUrl}/api/integracao/pca/vincular-renovacao?contratoId=${encodeURIComponent(cons.sgcContratoId)}&consolidacaoId=${encodeURIComponent(cons.id)}`,
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${serviceKey}` },
          cache: "no-store",
        },
      ).catch(() => null);
    }

    await prisma.consolidacaoTecnica.update({
      where: { id: cons.id },
      data: {
        renovacaoStatus: "NAO_PRORROGARA_NOVA_LICITACAO",
        renovacaoPrazoMeses: null,
        renovacaoNovaVigenciaFim: null,
        renovacaoJustificativa: motivo,
        renovacaoConfirmadaEm: new Date(),
        renovacaoConfirmadaPorNome: sessao.nome,
        sgcContratoId: null,
        sgcNumeroContrato: null,
        sgcFornecedorNome: null,
        sgcFornecedorCnpj: null,
        sgcProcessoSei: null,
        sgcStatusContrato: null,
        sgcVigenciaInicio: null,
        sgcVigenciaFim: null,
        sgcValorAnualizado: null,
        sgcAnosVigenciaAcumulados: null,
      },
    });

    revalidatePath("/etp-riscos");
    revalidatePath("/admin/pca");
    revalidatePath("/admin/encaminhamento");
    revalidatePath("/admin/contratos-sgc");

    return {
      ok: true,
      mensagem:
        "Registrado que o contrato não será prorrogado. Os botões de DFD Consolidado, ETP, Mapa de Riscos e IMR foram liberados para nova contratação.",
    };
  }

  // CASO 2: SERÁ PRORROGADO -> TRAVA RÍGIDA D1 + T1 + T3 + T4 + T5
  const sgcContratoId = (params.sgcContratoId ?? "").trim();
  if (!sgcContratoId) {
    return {
      erro: "Trava Rígida (D1): selecione obrigatoriamente o contrato vigente cadastrado no SGC antes de confirmar a renovação contratual.",
    };
  }

  const prazoMeses = Number(params.prazoMeses ?? 0);
  if (!Number.isInteger(prazoMeses) || prazoMeses < 1 || prazoMeses > 60) {
    return {
      erro: "Informe o prazo de prorrogação em meses (entre 1 e 60 meses).",
    };
  }

  // TRAVA T4 (lado PCA): verifica se outro processo do mesmo ano já está vinculado a este contrato
  const conflitoPca = await prisma.consolidacaoTecnica.findFirst({
    where: {
      pcaAno: cons.pcaAno,
      sgcContratoId,
      id: { not: cons.id },
    },
    select: {
      id: true,
      tituloObjeto: true,
      categoria: { select: { nome: true } },
    },
  });

  if (conflitoPca) {
    return {
      erro: `Trava de Unicidade (T4): este contrato do SGC já está vinculado à demanda "${conflitoPca.tituloObjeto || conflitoPca.categoria.nome}" no PCA ${cons.pcaAno}. Desvincule a outra demanda antes de reutilizar este contrato.`,
    };
  }

  // Consulta e grava o vínculo recíproco no SGC (obtendo os dados oficiais SSoT + execução real!)
  const { sgcBaseUrl, serviceKey } = getSgcConfig();
  let sgcResJson: any = null;
  try {
    const resSgc = await fetch(`${sgcBaseUrl}/api/integracao/pca/vincular-renovacao`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${serviceKey}`,
      },
      body: JSON.stringify({
        contratoId: sgcContratoId,
        consolidacaoId: cons.id,
        pcaAno: cons.pcaAno,
        codigoPncp: codigosPncp[0] ?? null,
        valorPlanejadoPca: Math.round(valorPlanejadoPca * 100) / 100,
        intencaoProrrogacaoMeses: prazoMeses,
      }),
      cache: "no-store",
    });

    sgcResJson = await resSgc.json().catch(() => ({}));
    if (!resSgc.ok) {
      return {
        erro:
          sgcResJson?.error ||
          `Não foi possível validar/vincular o contrato no SGC (HTTP ${resSgc.status}).`,
      };
    }
  } catch (err: any) {
    return {
      erro: `Não foi possível comunicar com o SGC para validar o contrato (${err?.message || "erro de conexão"}). A confirmação exige validação em tempo real com o SGC.`,
    };
  }

  const snap = sgcResJson.snapshot;
  if (!snap) {
    return { erro: "Resposta inesperada do SGC ao validar o contrato." };
  }

  // TRAVA T3 (status ATIVO + limite decenal de 10 anos / 120 meses)
  const elegibilidade = validarElegibilidadeRenovacaoSgc({
    statusContrato: snap.statusContrato,
    anosVigenciaAcumulados: Number(snap.anosVigenciaAcumulados ?? 1),
    prazoMeses,
  });
  if (!elegibilidade.valido) {
    // Desfaz vínculo recém-criado no SGC pois falhou na validação legal
    await fetch(
      `${sgcBaseUrl}/api/integracao/pca/vincular-renovacao?contratoId=${encodeURIComponent(sgcContratoId)}&consolidacaoId=${encodeURIComponent(cons.id)}`,
      {
        method: "DELETE",
        headers: { Authorization: `Bearer ${serviceKey}` },
        cache: "no-store",
      },
    ).catch(() => null);
    return { erro: elegibilidade.erro };
  }

  // Alerta de divergência de valor (>15%) — exige justificativa se divergir muito
  const divValor = calcularDivergenciaValorPcaSgc(
    valorPlanejadoPca,
    Number(snap.valorAnualizado ?? 0),
  );
  if (divValor.alertaDivergencia && (params.justificativa ?? "").trim().length < 5) {
    await fetch(
      `${sgcBaseUrl}/api/integracao/pca/vincular-renovacao?contratoId=${encodeURIComponent(sgcContratoId)}&consolidacaoId=${encodeURIComponent(cons.id)}`,
      {
        method: "DELETE",
        headers: { Authorization: `Bearer ${serviceKey}` },
        cache: "no-store",
      },
    ).catch(() => null);
    return {
      erro: `O valor planejado no PCA diverge em ${divValor.divergenciaPercentual}% do valor anualizado no SGC. Informe uma breve observação/justificativa (ex.: previsão de repactuação CCT ou acréscimo de postos) para confirmar.`,
    };
  }

  const novaVigenciaFim = calcularNovaVigenciaPosProrrogacao(snap.vigenciaFim, prazoMeses);
  const calcExec = calcularPercentualExecucaoPca(
    Number(snap.valorAtestado ?? 0),
    valorPlanejadoPca,
  );

  // Se havia outro contrato vinculado anteriormente nesta mesma consolidação, desvincula o antigo no SGC
  if (cons.sgcContratoId && cons.sgcContratoId !== sgcContratoId) {
    await fetch(
      `${sgcBaseUrl}/api/integracao/pca/vincular-renovacao?contratoId=${encodeURIComponent(cons.sgcContratoId)}&consolidacaoId=${encodeURIComponent(cons.id)}`,
      {
        method: "DELETE",
        headers: { Authorization: `Bearer ${serviceKey}` },
        cache: "no-store",
      },
    ).catch(() => null);
  }

  await prisma.consolidacaoTecnica.update({
    where: { id: cons.id },
    data: {
      renovacaoStatus: "CONFIRMADA_PRORROGACAO",
      renovacaoPrazoMeses: prazoMeses,
      renovacaoNovaVigenciaFim: novaVigenciaFim,
      renovacaoJustificativa: (params.justificativa ?? "").trim() || null,
      renovacaoConfirmadaEm: new Date(),
      renovacaoConfirmadaPorNome: sessao.nome,
      // Espelho SSoT travado vindo do SGC
      sgcContratoId: snap.contratoId,
      sgcNumeroContrato: snap.numeroContrato,
      sgcFornecedorNome: snap.fornecedorNome,
      sgcFornecedorCnpj: snap.fornecedorCnpj,
      sgcProcessoSei: snap.processoSeiMae,
      sgcStatusContrato: snap.statusContrato,
      sgcVigenciaInicio: new Date(snap.vigenciaInicio),
      sgcVigenciaFim: new Date(snap.vigenciaFim),
      sgcValorAnualizado: Number(snap.valorAnualizado ?? 0),
      sgcAnosVigenciaAcumulados: Number(snap.anosVigenciaAcumulados ?? 1),
      sgcUltimaSincronizacaoEm: new Date(),
      // Execução real já carregada na hora
      execucaoValorEmpenhado: Number(snap.valorEmpenhado ?? 0),
      execucaoValorEmAteste: Number(snap.valorEmAteste ?? 0),
      execucaoValorAtestado: Number(snap.valorAtestado ?? 0),
      execucaoValorPago: Number(snap.valorPago ?? 0),
      execucaoQtdMedicoes: Number(snap.qtdMedicoesAtestadas ?? 0),
      execucaoQtdEntregas: Number(snap.qtdEntregasConcluidas ?? 0),
      execucaoPercentual: calcExec.percentualReal,
      execucaoUltimaNf: snap.ultimaNotaFiscal ?? null,
      execucaoAtualizadaEm: new Date(),
    },
  });

  revalidatePath("/etp-riscos");
  revalidatePath("/admin/pca");
  revalidatePath("/admin/encaminhamento");
  revalidatePath("/admin/contratos-sgc");

  return {
    ok: true,
    mensagem: `Renovação contratual confirmada e vinculada ao ${snap.numeroContrato} no SGC (+${prazoMeses} meses). Demanda resolvida para fins do PCA ${cons.pcaAno}, dispensando DFD Consolidado, ETP, Riscos e IMR.`,
    alertaValor: divValor.alertaDivergencia
      ? `Divergência de ${divValor.divergenciaPercentual}% entre PCA e SGC registrada com justificativa.`
      : null,
  };
}

/**
 * Reverte uma renovação previamente confirmada para Nova Contratação / Licitação
 * (ex.: empresa desistiu da prorrogação ou contrato foi rescindido no SGC).
 */
export async function reverterRenovacaoParaLicitacaoAction(
  consolidacaoId: string,
  justificativa: string,
): Promise<ResultadoRenovacaoAction> {
  return confirmarRenovacaoContratualAction({
    consolidacaoId,
    seraProrrogado: false,
    justificativa,
  });
}

/**
 * Reconciliação sob demanda (Pull): consulta o SGC e atualiza em lote vigências,
 * status (detectando encerramentos/rescisões) e percentuais de execução no PCA.
 */
export async function reconciliarExecucaoSgcAction(
  ano: number,
): Promise<ResultadoRenovacaoAction & { atualizadas?: number; alertasEncerrados?: number }> {
  await exigirAdmin();

  const consolidacoes = await prisma.consolidacaoTecnica.findMany({
    where: { pcaAno: ano },
    include: {
      itensDfd: { where: { excluidoTecnicamente: false }, select: { valorTotal: true } },
      itensTecnicos: { where: { excluidoTecnicamente: false }, select: { valorTotal: true } },
    },
  });

  const contratoIds = [
    ...new Set(
      consolidacoes
        .map((c) => c.sgcContratoId)
        .filter((x): x is string => Boolean(x)),
    ),
  ];

  const { sgcBaseUrl, serviceKey } = getSgcConfig();
  const url = `${sgcBaseUrl}/api/integracao/pca/resumo-execucao?ano=${ano}${
    contratoIds.length > 0 ? `&contratoIds=${encodeURIComponent(contratoIds.join(","))}` : ""
  }`;

  let snapshots: any[] = [];
  try {
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${serviceKey}` },
      cache: "no-store",
    });
    if (!res.ok) {
      return { erro: `Falha ao consultar resumo de execução no SGC (HTTP ${res.status}).` };
    }
    const json = await res.json();
    snapshots = json.snapshots || [];
  } catch (err: any) {
    return {
      erro: `Não foi possível conectar ao SGC para reconciliação (${err?.message || "erro de rede"}).`,
    };
  }

  // Agrupa snapshots por consolidacaoId (uma licitação pode gerar múltiplos contratos/atas no SGC!)
  const porConsolidacao = new Map<string, any[]>();
  const consPorContratoId = new Map<string, string>();
  for (const c of consolidacoes) {
    if (c.sgcContratoId) consPorContratoId.set(c.sgcContratoId, c.id);
  }

  for (const snap of snapshots) {
    const cid = snap.origemPcaConsolidacaoId || consPorContratoId.get(snap.contratoId);
    if (!cid) continue;
    const arr = porConsolidacao.get(cid) ?? [];
    arr.push(snap);
    porConsolidacao.set(cid, arr);
  }

  const consMap = new Map(consolidacoes.map((c) => [c.id, c]));
  let atualizadas = 0;
  let alertasEncerrados = 0;

  for (const [cid, snaps] of porConsolidacao.entries()) {
    const cons = consMap.get(cid);
    if (!cons) continue;

    const valorPlanejado =
      cons.itensDfd.reduce((s, i) => s + Number(i.valorTotal || 0), 0) +
      cons.itensTecnicos.reduce((s, i) => s + Number(i.valorTotal || 0), 0);

    const principal = snaps[0];
    const valorEmpenhado = snaps.reduce((s, x) => s + Number(x.valorEmpenhado || 0), 0);
    const valorEmAteste = snaps.reduce((s, x) => s + Number(x.valorEmAteste || 0), 0);
    const valorAtestado = snaps.reduce((s, x) => s + Number(x.valorAtestado || 0), 0);
    const valorPago = snaps.reduce((s, x) => s + Number(x.valorPago || 0), 0);
    const qtdMedicoes = snaps.reduce((s, x) => s + Number(x.qtdMedicoesAtestadas || 0), 0);
    const qtdEntregas = snaps.reduce((s, x) => s + Number(x.qtdEntregasConcluidas || 0), 0);
    const ultimaNf = snaps.find((x) => x.ultimaNotaFiscal)?.ultimaNotaFiscal ?? null;

    const calc = calcularPercentualExecucaoPca(valorAtestado, valorPlanejado);

    if (
      cons.renovacaoStatus === "CONFIRMADA_PRORROGACAO" &&
      principal.statusContrato &&
      principal.statusContrato !== "ATIVO"
    ) {
      alertasEncerrados++;
    }

    await prisma.consolidacaoTecnica.update({
      where: { id: cons.id },
      data: {
        sgcContratoId: principal.contratoId,
        sgcNumeroContrato: principal.numeroContrato,
        sgcFornecedorNome: principal.fornecedorNome,
        sgcFornecedorCnpj: principal.fornecedorCnpj,
        sgcProcessoSei: principal.processoSeiMae,
        sgcStatusContrato: principal.statusContrato,
        sgcVigenciaInicio: principal.vigenciaInicio ? new Date(principal.vigenciaInicio) : null,
        sgcVigenciaFim: principal.vigenciaFim ? new Date(principal.vigenciaFim) : null,
        sgcValorAnualizado: Number(principal.valorAnualizado ?? 0),
        sgcAnosVigenciaAcumulados: Number(principal.anosVigenciaAcumulados ?? 1),
        sgcUltimaSincronizacaoEm: new Date(),
        execucaoValorEmpenhado: valorEmpenhado,
        execucaoValorEmAteste: valorEmAteste,
        execucaoValorAtestado: valorAtestado,
        execucaoValorPago: valorPago,
        execucaoQtdMedicoes: qtdMedicoes,
        execucaoQtdEntregas: qtdEntregas,
        execucaoPercentual: calc.percentualReal,
        execucaoUltimaNf: ultimaNf,
        execucaoAtualizadaEm: new Date(),
      },
    });
    atualizadas++;
  }

  revalidatePath("/admin/pca");
  revalidatePath("/admin/encaminhamento");
  revalidatePath("/etp-riscos");
  revalidatePath("/admin/contratos-sgc");

  return {
    ok: true,
    atualizadas,
    alertasEncerrados,
    mensagem:
      atualizadas > 0
        ? `Sincronização concluída: ${atualizadas} demanda(s) do PCA ${ano} atualizada(s) com o SGC${
            alertasEncerrados > 0
              ? ` (${alertasEncerrados} alerta(s) de contrato encerrado/rescindido!)`
              : ""
          }.`
        : `Sincronização concluída: nenhum contrato do SGC vinculado ao PCA ${ano} ainda.`,
  };
}
