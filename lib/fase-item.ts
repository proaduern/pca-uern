/**
 * Resolve a fase atual de um item de DFD, percorrendo todo o pipeline
 * institucional: consolidação técnica -> licitação -> execução -> (material)
 * entrega -> confirmação do demandante. Equivalente a
 * resolverFaseItemPipeline/resolverFaseViaEntrega/construirTimelineItem do
 * sistema original.
 *
 * `resolverFaseItemDfd` é a visão do DEMANDANTE: aplica antes os atalhos de
 * Troca de Item (OP) e Atendimento por Estoque (Fase 5) — um item trocado ou
 * atendido por estoque não segue mais o pipeline normal para quem pediu.
 * `resolverFaseItemPipelineDfd` é a fase REAL (ignora esses atalhos), usada
 * só no acompanhamento da PROAD dos itens em "estoque geral", que conta como
 * execução do PCA mesmo sem destinatário específico.
 */
import { prisma } from "./prisma";
import { statusLicitacaoLabel } from "./licitacao";
import { calcularAtrasoExecucao, statusExecucaoLabel } from "./execucao";
import { confirmacaoEfetiva, statusEntregaLabel, type StatusConfirmacaoEntrega, type StatusEntregaValor } from "./entrega";
import { brl, formatarDataHora } from "./formato";

export interface FaseItem {
  label: string;
  badge: "ok" | "warn" | "danger" | "neutral";
  executado: boolean;
  entregaId?: string;
  aguardaConfirmacao?: boolean;
  prazoConfirmacao?: string;
  viaEstoque?: boolean;
  viaTrocaOP?: boolean;
  trocaConcluida?: boolean;
}

export async function resolverFaseItemDfd(itemId: string): Promise<FaseItem> {
  const item = await prisma.itemDfd.findUniqueOrThrow({
    where: { id: itemId },
    include: {
      categoria: true,
      trocaOP: true,
      atendimentoEstoque: { include: { entrega: { include: { statusEntrega: { orderBy: { createdAt: "desc" }, take: 1 }, confirmacoes: { orderBy: { createdAt: "desc" }, take: 1 } } } } },
      entrega: { include: { statusEntrega: { orderBy: { createdAt: "desc" }, take: 1 }, confirmacoes: { orderBy: { createdAt: "desc" }, take: 1 } } },
    },
  });

  // Item B (novo, criado por uma troca autorizada): já nasce com entrega
  // própria (autorizada de imediato) — nunca passa pelo pipeline normal.
  if (item.viaTrocaOP) {
    if (item.entrega) {
      return { ...resolverFaseViaEntrega(item.entrega), viaEstoque: true, viaTrocaOP: true };
    }
    return { label: "Troca de Item — Aguardando Providências", badge: "neutral", executado: false };
  }

  // Item A (original): uma vez trocado, deixa de contar para o demandante —
  // quem passa a valer é o item B, que aparece como sua própria linha.
  if (item.trocaOP && item.trocaOP.status === "APROVADO") {
    return { label: "Trocado por Outro Item (Troca de Item OP)", badge: "neutral", executado: false, trocaConcluida: true };
  }

  if (item.atendimentoEstoque?.status === "APROVADO" && item.atendimentoEstoque.entrega) {
    return { ...resolverFaseViaEntrega(item.atendimentoEstoque.entrega), viaEstoque: true };
  }

  return resolverFaseItemPipelineDfd(itemId);
}

function resolverFaseViaEntrega(entrega: {
  id: string;
  statusEntrega: { status: StatusEntregaValor }[];
  confirmacoes: { status: StatusConfirmacaoEntrega; dataLimite: Date }[];
}): FaseItem {
  const stEnt = entrega.statusEntrega[0] ?? null;
  if (!stEnt || stEnt.status !== "ENTREGUE") {
    return { label: `Entrega de Bens: ${statusEntregaLabel(stEnt?.status ?? null)}`, badge: "warn", executado: false, entregaId: entrega.id };
  }
  const confirmacao = entrega.confirmacoes[0] ?? null;
  if (!confirmacao) {
    return { label: "Entregue", badge: "ok", executado: true, entregaId: entrega.id };
  }
  const efetiva = confirmacaoEfetiva(confirmacao.status, confirmacao.dataLimite);
  const base = { entregaId: entrega.id };
  if (efetiva === "PENDENTE") {
    return {
      ...base,
      label: "Entregue — Aguardando sua Confirmação",
      badge: "warn",
      executado: false,
      aguardaConfirmacao: true,
      prazoConfirmacao: confirmacao.dataLimite.toISOString(),
    };
  }
  if (efetiva === "CONFIRMADO") {
    return { ...base, label: "Concluído — Entrega Confirmada por Você", badge: "ok", executado: true };
  }
  if (efetiva === "AUTO_CONFIRMADO") {
    return { ...base, label: "Concluído — Aceite Automático (prazo de 10 dias expirado)", badge: "ok", executado: true };
  }
  if (efetiva === "CONTESTACAO_PENDENTE_ENTREGA") {
    return { ...base, label: "Contestação em Análise pela Unidade de Entrega de Bens", badge: "warn", executado: false };
  }
  if (efetiva === "CONTESTACAO_PENDENTE_ADMIN") {
    return { ...base, label: "Contestação em Análise pela Administração", badge: "warn", executado: false };
  }
  if (efetiva === "CONTESTACAO_REJEITADA") {
    return { ...base, label: "Concluído — Entrega Confirmada (contestação não acolhida)", badge: "ok", executado: true };
  }
  return { ...base, label: "Entregue", badge: "ok", executado: true };
}

export async function resolverFaseItemPipelineDfd(itemId: string): Promise<FaseItem> {
  const item = await prisma.itemDfd.findUniqueOrThrow({
    where: { id: itemId },
    include: {
      categoria: true,
      consolidacaoTecnica: { include: { statusLicitacao: { orderBy: { createdAt: "desc" }, take: 1 } } },
    },
  });

  if (item.excluidoTecnicamente) {
    return {
      label: "Retirado pelo Setor Técnico (justificado)",
      badge: "neutral",
      executado: false,
    };
  }

  if (item.categoria.fluxoContinuo) {
    return { label: "Concluído — Fluxo Contínuo", badge: "ok", executado: true };
  }

  if (!item.consolidacaoTecnicaId || !item.consolidacaoTecnica) {
    return { label: "Aguardando Consolidação pelo Setor Técnico", badge: "neutral", executado: false };
  }
  const stLic = item.consolidacaoTecnica.statusLicitacao[0];
  if (!stLic) {
    return { label: "Consolidado — Aguardando Início da Licitação", badge: "neutral", executado: false };
  }

  if (!item.resultadoHomologacao) {
    return {
      label: `Em Licitação: ${statusLicitacaoLabel(stLic.status)}`,
      badge: "warn",
      executado: false,
    };
  }
  if (item.resultadoHomologacao === "FRACASSADO") {
    return { label: "Licitação: Item Fracassado", badge: "danger", executado: false };
  }
  if (item.resultadoHomologacao === "DESERTO") {
    return { label: "Licitação: Item Deserto", badge: "danger", executado: false };
  }

  // resultadoHomologacao === "SUCESSO" -> segue para execução
  if (item.sgcStatusExecucao === "RECEBIDO_DEFINITIVO" || item.sgcStatusExecucao === "PAGO") {
    return { label: "Concluído — Recebido em Definitivo e Atestado no SGC", badge: "ok", executado: true };
  }
  if (item.sgcStatusExecucao === "RECEBIDO_PROVISORIO") {
    return { label: "SGC: Recebimento Provisório e Conferência pelo Fiscal Técnico / Almoxarifado", badge: "warn", executado: false };
  }
  if (item.sgcStatusExecucao === "EM_EXECUCAO") {
    const docLabel = item.sgcTipoOrdem === "ORDEM_COMPRA" ? "Ordem de Compra" : "Ordem de Serviço";
    const numDoc = item.sgcNumeroOrdem ? ` (${item.sgcNumeroOrdem})` : "";
    if (item.sgcDataEnvioFornecedor) {
      const prazoTexto = item.sgcPrazoDiasEntrega ? ` — Prazo: ${item.sgcPrazoDiasEntrega} dias` : "";
      return { label: `SGC: ${docLabel}${numDoc} Remetida ao Fornecedor${prazoTexto}`, badge: "warn", executado: false };
    }
    return { label: `SGC: ${docLabel}${numDoc} Emitida — Em Execução pelo Fornecedor`, badge: "warn", executado: false };
  }
  if (item.sgcStatusExecucao === "ORDEM_EMITIDA") {
    const docLabel = item.sgcTipoOrdem === "ORDEM_COMPRA" ? "Ordem de Compra" : "Ordem de Serviço";
    const numDoc = item.sgcNumeroOrdem ? ` (${item.sgcNumeroOrdem})` : "";
    return { label: `SGC: ${docLabel}${numDoc} Emitida pela Administração — Aguardando Envio pelo Fiscal Técnico`, badge: "warn", executado: false };
  }

  const proc = item.processoExecucaoId
    ? await prisma.processoExecucao.findUnique({
        where: { id: item.processoExecucaoId },
        include: { statusExecucao: { orderBy: { createdAt: "desc" }, take: 1 } },
      })
    : null;
  if (!proc) {
    if (item.sgcAtaId) {
      return {
        label: `Ata de Registro de Preços Vigente no SGC (${item.sgcNumeroAta || "ARP"})`,
        badge: "ok",
        executado: false,
      };
    }
    if (item.sgcContratoId) {
      return {
        label: item.sgcNumeroContrato
          ? `Contrato nº ${item.sgcNumeroContrato} Ativo no SGC`
          : "Homologado no PCA — Em Formalização no Setor de Contratos (SGC)",
        badge: "neutral",
        executado: false,
      };
    }
    return {
      label: "Homologado com Êxito — Aguardando Abertura de Processo de Execução",
      badge: "warn",
      executado: false,
    };
  }

  const stExec = proc.statusExecucao[0] ?? null;
  if (stExec?.status === "REJEITADA_FORNECEDOR") {
    return { label: "Execução: Rejeitada pelo Fornecedor", badge: "danger", executado: false };
  }
  if (!stExec || stExec.status !== "RECEBIDA_DEFINITIVO") {
    const atraso = calcularAtrasoExecucao(stExec?.status ?? null, stExec?.dataEnvio ?? null, stExec?.prazoDias ?? null);
    return {
      label: `Execução: ${statusExecucaoLabel(stExec?.status ?? null)}${atraso ? " — Em atraso pelo fornecedor" : ""}`,
      badge: atraso ? "danger" : "warn",
      executado: false,
    };
  }

  // recebida_definitivo
  if (item.tipo === "SERVICO") {
    return { label: "Concluído — Serviço Recebido em Definitivo", badge: "ok", executado: true };
  }

  // material: verifica entrega de bens
  const entrega = await prisma.entrega.findUnique({
    where: { itemDfdId: item.id },
    include: {
      statusEntrega: { orderBy: { createdAt: "desc" }, take: 1 },
      confirmacoes: { orderBy: { createdAt: "desc" }, take: 1 },
    },
  });
  if (!entrega) {
    return { label: "Recebido pela Execução — Aguardando Autorização da PROAD", badge: "warn", executado: false };
  }
  return resolverFaseViaEntrega(entrega);
}

export interface EventoTimeline {
  data: string;
  titulo: string;
  desc: string;
}

/** Reconstrói a timeline cronológica completa de um item, percorrendo todas as etapas já registradas. */
export async function construirTimelineItemDfd(itemId: string): Promise<EventoTimeline[]> {
  const entregaInclude = { statusEntrega: { orderBy: { createdAt: "asc" as const } }, confirmacoes: { orderBy: { createdAt: "asc" as const } } };
  const item = await prisma.itemDfd.findUniqueOrThrow({
    where: { id: itemId },
    include: {
      dfd: true,
      substituicaoPor: { select: { nome: true } },
      exclusaoTecnicaPor: { select: { nome: true } },
      historicoAjustes: { orderBy: { createdAt: "asc" } },
      consolidacaoTecnica: {
        include: { statusLicitacao: { orderBy: { createdAt: "asc" } }, estudoTecnicoPreliminar: true },
      },
      processoExecucao: { include: { statusExecucao: { orderBy: { createdAt: "asc" } } } },
      entrega: { include: entregaInclude },
      atendimentoEstoque: { include: { entrega: { include: entregaInclude } } },
    },
  });

  const eventos: EventoTimeline[] = [];
  eventos.push({ data: item.dfd.createdAt.toISOString(), titulo: "DFD Criado pela Unidade", desc: item.dfd.descricaoSumaria });
  if (item.dfd.enviadoParaAprovacaoEm) {
    eventos.push({
      data: item.dfd.enviadoParaAprovacaoEm.toISOString(),
      titulo: "DFD Enviado para Análise e Aprovação da PROAD",
      desc: "",
    });
  }
  if (item.itemSubstituidoNome && item.historicoAjustes.length === 0) {
    const dataSub = (item.substituicaoEm ?? item.dfd.updatedAt ?? item.dfd.createdAt).toISOString();
    const autorSub = item.substituicaoPor?.nome
      ? `Setor Técnico (${item.substituicaoPor.nome})`
      : "PROAD (Padronização / Mesclagem do Catálogo)";
    const itemAtualNome = item.itemCatalogoNome ?? item.itemNomeLivre ?? "(item atual)";
    const tipoMudou =
      item.itemSubstituidoTipoBem && item.tipoBem && item.itemSubstituidoTipoBem !== item.tipoBem
        ? ` | Classificação ajustada: ${item.itemSubstituidoTipoBem === "CONSUMO" ? "Consumo" : "Permanente"} → ${item.tipoBem === "CONSUMO" ? "Consumo" : "Permanente"}`
        : "";
    const valorMudou =
      item.itemSubstituidoValorUnit != null &&
      item.valorUnit != null &&
      Math.abs(Number(item.itemSubstituidoValorUnit) - Number(item.valorUnit)) > 0.005
        ? ` | Valor unit. original: ${brl(item.itemSubstituidoValorUnit)} → ${brl(item.valorUnit)}`
        : "";
    const motivoStr = item.substituicaoJustificativa
      ? ` | Motivo: ${item.substituicaoJustificativa}`
      : "";
    eventos.push({
      data: dataSub,
      titulo: item.substituicaoPor?.nome
        ? `Item Substituído pelo ${autorSub}`
        : "Item Mesclado / Padronizado no Catálogo pela PROAD",
      desc: `Originalmente demandado como: "${item.itemSubstituidoNome}" → Vinculado ao item do catálogo: "${itemAtualNome}"${tipoMudou}${valorMudou}${motivoStr}`,
    });
  }

  for (const h of item.historicoAjustes) {
    eventos.push(formatarEventoAjusteItem(h));
  }
  if (item.dfd.aprovadoEm) {
    eventos.push({ data: item.dfd.aprovadoEm.toISOString(), titulo: "DFD Aprovado pela PROAD", desc: "" });
  }

  if (item.atendimentoEstoque) {
    eventos.push({
      data: item.atendimentoEstoque.solicitadoEm.toISOString(),
      titulo: "Unidade de Patrimônio propôs atendimento imediato por estoque",
      desc: "",
    });
    if (item.atendimentoEstoque.status === "APROVADO" && item.atendimentoEstoque.analisadoEm) {
      eventos.push({
        data: item.atendimentoEstoque.analisadoEm.toISOString(),
        titulo: "PROAD autorizou o atendimento por estoque",
        desc: "O item original consolidado segue seu próprio fluxo, agora como estoque geral.",
      });
    }
  }

  const cons = item.consolidacaoTecnica;
  if (cons) {
    eventos.push({
      data: cons.createdAt.toISOString(),
      titulo: "Consolidado pelo Setor Técnico",
      desc: `Processo SEI ${cons.processoSEI}`,
    });
    if (cons.estudoTecnicoPreliminar?.finalizadoEm) {
      eventos.push({
        data: cons.estudoTecnicoPreliminar.finalizadoEm.toISOString(),
        titulo: "Estudo Técnico Preliminar finalizado pelo Setor Técnico",
        desc: "",
      });
    }
    for (const h of cons.statusLicitacao) {
      eventos.push({ data: h.createdAt.toISOString(), titulo: `Licitação: ${statusLicitacaoLabel(h.status)}`, desc: "" });
    }
    if (item.resultadoHomologacao) {
      const ultimoStatus = cons.statusLicitacao[cons.statusLicitacao.length - 1];
      const resultadoLabel =
        item.resultadoHomologacao === "SUCESSO" ? "Sucesso" : item.resultadoHomologacao === "FRACASSADO" ? "Fracassado" : "Deserto";
      eventos.push({
        data: (ultimoStatus?.createdAt ?? cons.createdAt).toISOString(),
        titulo: `Resultado do Item: ${resultadoLabel}`,
        desc: item.resultadoHomologacao === "SUCESSO" && item.valorAdjudicado != null ? `Valor adjudicado: ${brl(item.valorAdjudicado)}` : "",
      });
    }

    // Eventos sistêmicos de integração e execução no SGC
    if (item.sgcAtaId) {
      eventos.push({
        data: (cons?.createdAt ?? item.dfd.createdAt).toISOString(),
        titulo: `Ata de Registro de Preços no SGC: ${item.sgcNumeroAta || "Vigente"}`,
        desc: `Fornecedor: ${item.sgcFornecedorNome || "Homologado"} | Gestão ativa no Módulo de Atas`,
      });
    } else if (item.sgcContratoId) {
      eventos.push({
        data: (cons?.createdAt ?? item.dfd.createdAt).toISOString(),
        titulo: `Contratação no SGC: ${item.sgcNumeroContrato ? `Contrato nº ${item.sgcNumeroContrato}` : "Em Formalização"}`,
        desc: `Fornecedor: ${item.sgcFornecedorNome || "Homologado"} | Status: ${item.sgcStatusExecucao || "Ativo"}`,
      });
    }

    if (item.sgcNumeroOrdem || item.sgcStatusExecucao === "ORDEM_EMITIDA" || item.sgcStatusExecucao === "EM_EXECUCAO") {
      const docLabel = item.sgcTipoOrdem === "ORDEM_COMPRA" ? "Ordem de Compra" : "Ordem de Serviço";
      const numDoc = item.sgcNumeroOrdem ? ` nº ${item.sgcNumeroOrdem}` : "";
      eventos.push({
        data: (item.sgcDataEnvioFornecedor || item.sgcDataRecebimentoProv || cons?.createdAt || item.dfd.createdAt).toISOString(),
        titulo: `${docLabel}${numDoc} Emitida pela Administração (SGC)`,
        desc: `Instrução realizada no SGC pelo Fiscal Administrativo / Gestor. ${item.sgcTipoOrdem === "ORDEM_COMPRA" ? "Itens discriminados com prazo e endereço de entrega, encaminhada ao Fiscal Técnico." : "Ordem de serviço formalizada e encaminhada para execução."}`,
      });

      if (item.sgcDataEnvioFornecedor) {
        const dtLimiteStr = item.sgcDataLimiteEntrega 
          ? ` (Data limite: ${new Date(item.sgcDataLimiteEntrega).toLocaleDateString("pt-BR")})` 
          : "";
        const seiStr = item.sgcComprovanteEnvioSei ? ` (SEI nº ${item.sgcComprovanteEnvioSei})` : "";
        eventos.push({
          data: item.sgcDataEnvioFornecedor.toISOString(),
          titulo: `Demanda Remetida ao Fornecedor pelo Fiscal Técnico`,
          desc: `Ordem remetida formalmente ao fornecedor ${item.sgcFornecedorNome || ""}${seiStr}. Prazo de entrega contratual: ${item.sgcPrazoDiasEntrega || 30} dias corridos${dtLimiteStr}. Contagem de prazo em andamento.`,
        });
      }
    }

    if (item.sgcDataRecebimentoProv) {
      eventos.push({
        data: item.sgcDataRecebimentoProv.toISOString(),
        titulo: "Recebimento Provisório no SGC (Fiscal Técnico / Almoxarifado)",
        desc: `Conferência física e ateste provisório registrado para a Nota Fiscal nº ${item.sgcNumeroNotaFiscal || "S/N"}.`,
      });
    }

    if (item.sgcDataRecebimentoDef || item.sgcDataAtesto) {
      const dt = item.sgcDataRecebimentoDef || item.sgcDataAtesto!;
      eventos.push({
        data: dt.toISOString(),
        titulo: "Recebimento Definitivo / Atesto Final no SGC (Gestor)",
        desc: "Despesa conferida, bens recebidos/tombados em definitivo e aprovados para liquidação/pagamento.",
      });
    }
  }

  const proc = item.processoExecucao;
  if (proc) {
    for (const h of proc.statusExecucao) {
      eventos.push({
        data: h.createdAt.toISOString(),
        titulo: `Execução: ${statusExecucaoLabel(h.status)}`,
        desc: h.prazoDias ? `Prazo contratual: ${h.prazoDias} dias` : "",
      });
    }
  }

  const ent = item.entrega ?? item.atendimentoEstoque?.entrega ?? null;
  if (ent) {
    for (const h of ent.statusEntrega) {
      eventos.push({ data: h.createdAt.toISOString(), titulo: `Entrega de Bens: ${statusEntregaLabel(h.status as StatusEntregaValor)}`, desc: "" });
    }
    for (const c of ent.confirmacoes) {
      if (c.confirmadoEm) {
        eventos.push({ data: c.confirmadoEm.toISOString(), titulo: "Você confirmou o recebimento", desc: "" });
      }
      if (c.contestacaoSolicitadoEm) {
        eventos.push({ data: c.contestacaoSolicitadoEm.toISOString(), titulo: "Você contestou a entrega", desc: c.contestacaoMotivo ?? "" });
      }
      if (c.contestacaoAnaliseEntregaEm) {
        eventos.push({
          data: c.contestacaoAnaliseEntregaEm.toISOString(),
          titulo: `Unidade de Entrega de Bens: ${c.contestacaoAnaliseEntregaOk ? "aprovou a contestação" : "indeferiu a contestação"}`,
          desc: c.contestacaoAnaliseEntregaComentario ?? "",
        });
      }
      if (c.contestacaoAnaliseAdminEm) {
        eventos.push({
          data: c.contestacaoAnaliseAdminEm.toISOString(),
          titulo: `Administração: ${c.contestacaoAnaliseAdminOk ? "ratificou a contestação" : "não ratificou a contestação"}`,
          desc: "",
        });
      }
    }
  }

  return eventos.sort((a, b) => a.data.localeCompare(b.data)).map((e) => ({ ...e, data: formatarDataHora(new Date(e.data)) }));
}

function formatarEventoAjusteItem(h: {
  tipoAcao: string;
  descricaoAnterior: string | null;
  descricaoNova: string | null;
  quantidadeAnterior: unknown;
  quantidadeNova: unknown;
  valorUnitAnterior: unknown;
  valorUnitNovo: unknown;
  justificativa: string;
  autorNome: string;
  createdAt: Date;
}): EventoTimeline {
  const titulos: Record<string, string> = {
    PADRONIZACAO_CATALOGO: `Padronização pelo Catálogo — ${h.autorNome}`,
    EDICAO_DESCRICAO: `Ajuste de Especificação — ${h.autorNome}`,
    UNIFICACAO_ITEM: `Unificação de Item para Padronização — ${h.autorNome}`,
    AJUSTE_QUANTIDADE: `Ajuste Técnico de Quantidade — ${h.autorNome}`,
    EXCLUSAO_TECNICA: `Item Retirado da Demanda — ${h.autorNome}`,
    RESTAURACAO_TECNICA: `Item Restaurado na Demanda — ${h.autorNome}`,
    VALIDACAO_NAO_DUPLICIDADE: `Conferência Técnica (Não é Duplicata) — ${h.autorNome}`,
    RECATEGORIZACAO_ADMIN: `Recategorização Administrativa (PROAD) — ${h.autorNome}`,
  };
  const partes: string[] = [];
  if (h.descricaoAnterior && h.descricaoNova && h.descricaoAnterior !== h.descricaoNova) {
    partes.push(`Descrição: "${h.descricaoAnterior}" → "${h.descricaoNova}"`);
  } else if (h.tipoAcao === "EXCLUSAO_TECNICA" && h.descricaoAnterior) {
    partes.push(`Item retirado: "${h.descricaoAnterior}"`);
  } else if (h.tipoAcao === "RESTAURACAO_TECNICA" && h.descricaoNova) {
    partes.push(`Item restaurado: "${h.descricaoNova}"`);
  }
  if (
    h.quantidadeAnterior != null &&
    h.quantidadeNova != null &&
    Number(h.quantidadeAnterior) !== Number(h.quantidadeNova)
  ) {
    partes.push(`Qtd.: ${Number(h.quantidadeAnterior)} → ${Number(h.quantidadeNova)}`);
  }
  if (
    h.valorUnitAnterior != null &&
    h.valorUnitNovo != null &&
    Math.abs(Number(h.valorUnitAnterior) - Number(h.valorUnitNovo)) > 0.005
  ) {
    partes.push(
      h.tipoAcao === "UNIFICACAO_ITEM"
        ? `Valor unit. padrão ETP: ${brl(Number(h.valorUnitNovo))} (DFD original preservado em ${brl(Number(h.valorUnitAnterior))})`
        : `Valor unit. ref.: ${brl(Number(h.valorUnitAnterior))} → ${brl(Number(h.valorUnitNovo))}`,
    );
  }
  partes.push(`Justificativa: ${h.justificativa}`);

  return {
    data: h.createdAt.toISOString(),
    titulo: titulos[h.tipoAcao] ?? `Ajuste Técnico — ${h.autorNome}`,
    desc: partes.join(" | "),
  };
}

export async function construirTimelineItemTecnico(itemTecnicoId: string): Promise<EventoTimeline[]> {
  const it = await prisma.itemTecnico.findUniqueOrThrow({
    where: { id: itemTecnicoId },
    include: {
      criadoPor: { select: { nome: true } },
      historicoAjustes: { orderBy: { createdAt: "asc" } },
      consolidacaoTecnica: { select: { processoSEI: true, createdAt: true } },
    },
  });

  const eventos: EventoTimeline[] = [
    {
      data: it.createdAt.toISOString(),
      titulo: `Item Técnico incluído por ${it.criadoPor.nome}`,
      desc: `${it.item} (Qtd.: ${Number(it.quantidade)}) — ${it.correlacao}`,
    },
  ];
  for (const h of it.historicoAjustes) {
    eventos.push(formatarEventoAjusteItem(h));
  }
  if (it.consolidacaoTecnica) {
    eventos.push({
      data: it.consolidacaoTecnica.createdAt.toISOString(),
      titulo: "Vinculado à Consolidação Técnica",
      desc: `Processo SEI ${it.consolidacaoTecnica.processoSEI}`,
    });
  }
  return eventos
    .sort((a, b) => a.data.localeCompare(b.data))
    .map((e) => ({ ...e, data: formatarDataHora(new Date(e.data)) }));
}
