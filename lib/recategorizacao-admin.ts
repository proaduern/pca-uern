import type { Prisma } from "@prisma/client";
import { agruparItensConsolidacao } from "./agrupar-itens-consolidacao";

export const PREFIXO_OBSERVACAO_VALOR_ETP = "[Valor ETP padronizado na mesclagem:";

export function extrairNotaValorEtpPadronizado(observacoes?: string | null): boolean {
  return Boolean(observacoes && observacoes.includes(PREFIXO_OBSERVACAO_VALOR_ETP));
}

function atualizarObservacaoValorEtp(
  obsExistente: string | null | undefined,
  novaNota: string | null,
): string | null {
  const linhas = (obsExistente ?? "")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith(PREFIXO_OBSERVACAO_VALOR_ETP));
  if (novaNota) {
    linhas.push(novaNota);
  }
  return linhas.length > 0 ? linhas.join("\n") : null;
}

export interface OpcoesRecompilacaoEtp {
  /** Inicializa ItemEtp mesmo se ainda não existir (usado quando um valor padrão p/ ETP é fixado antes de abrir o ETP). */
  inicializarSeVazio?: boolean;
  /** Mapeia nomes antigos (normalizados em lowercase) para o novo nome final, herdando especificação/CATMAT se o destino estiver vazio. */
  aliasesOrigemParaDestino?: Map<string, string>;
  /** Define (ou remove com null) o valor unitário padrão de referência para fins de ETP por nome normalizado em lowercase. */
  overrideValorUnitEtp?: Map<string, { valorUnit: number; notaObservacao: string } | null>;
}

/**
 * Recompila a tabela ItemEtp de uma consolidação preservando quaisquer especificações
 * técnicas detalhadas, unidade de medida, CATMAT/CATSER, observações e eventuais valores
 * unitários padronizados para ETP já definidos pelo Setor Técnico.
 */
export async function recompilarItensEtpPreservandoEspecificacoesTx(
  tx: Prisma.TransactionClient,
  consolidacaoId: string,
  opcoes?: OpcoesRecompilacaoEtp,
) {
  const existentes = await tx.itemEtp.findMany({
    where: { consolidacaoTecnicaId: consolidacaoId },
  });

  // Se ainda não havia ItemEtp inicializado e não foi solicitado inicializar, não cria antes da hora
  if (existentes.length === 0 && !opcoes?.inicializarSeVazio) return;

  const mapaPreservado = new Map<
    string,
    {
      especificacaoCompleta: string | null;
      unidadeMedida: string;
      divisivel: boolean;
      catmatOuCatser: string | null;
      observacoes: string | null;
      valorUnitarioPadronizado: number | null;
    }
  >();

  for (const it of existentes) {
    const normOrig = it.item.trim().toLowerCase().replace(/\s+/g, " ");
    const normAlvo = opcoes?.aliasesOrigemParaDestino?.get(normOrig) ?? normOrig;
    const temValorPadronizado = extrairNotaValorEtpPadronizado(it.observacoes);
    const registro = {
      especificacaoCompleta: it.especificacaoCompleta,
      unidadeMedida: it.unidadeMedida,
      divisivel: it.divisivel,
      catmatOuCatser: it.catmatOuCatser,
      observacoes: it.observacoes,
      valorUnitarioPadronizado: temValorPadronizado ? Number(it.valorUnitarioEstimado) : null,
    };

    const jaExiste = mapaPreservado.get(normAlvo);
    if (!jaExiste) {
      mapaPreservado.set(normAlvo, registro);
    } else {
      // Se for o nome exato do destino, prioriza seus metadados; preenche lacunas com os itens absorvidos
      const ePrincipal = normOrig === normAlvo;
      mapaPreservado.set(normAlvo, {
        especificacaoCompleta: ePrincipal
          ? (registro.especificacaoCompleta ?? jaExiste.especificacaoCompleta)
          : (jaExiste.especificacaoCompleta ?? registro.especificacaoCompleta),
        unidadeMedida: ePrincipal ? registro.unidadeMedida : jaExiste.unidadeMedida,
        divisivel: ePrincipal ? registro.divisivel : jaExiste.divisivel,
        catmatOuCatser: ePrincipal
          ? (registro.catmatOuCatser ?? jaExiste.catmatOuCatser)
          : (jaExiste.catmatOuCatser ?? registro.catmatOuCatser),
        observacoes: ePrincipal
          ? (registro.observacoes ?? jaExiste.observacoes)
          : (jaExiste.observacoes ?? registro.observacoes),
        valorUnitarioPadronizado: ePrincipal
          ? (registro.valorUnitarioPadronizado ?? jaExiste.valorUnitarioPadronizado)
          : (jaExiste.valorUnitarioPadronizado ?? registro.valorUnitarioPadronizado),
      });
    }
  }

  const consolidacao = await tx.consolidacaoTecnica.findUnique({
    where: { id: consolidacaoId },
    include: {
      categoria: true,
      itensDfd: {
        where: { excluidoTecnicamente: false },
        include: {
          dfd: { include: { unidade: true } },
          categoria: true,
        },
      },
      itensTecnicos: { where: { excluidoTecnicamente: false } },
    },
  });

  if (existentes.length > 0) {
    await tx.itemEtp.deleteMany({ where: { consolidacaoTecnicaId: consolidacaoId } });
  }
  if (!consolidacao) return;

  const agrupados = agruparItensConsolidacao([
    ...consolidacao.itensDfd.map((it) => ({
      nome: (it.itemCatalogoNome ?? it.itemNomeLivre ?? it.categoria.nome).trim(),
      quantidade: it.quantidade != null ? Number(it.quantidade) : 1,
      valorUnit: it.valorUnit != null ? Number(it.valorUnit) : null,
      valorTotal: Number(it.valorTotal),
      unidadeNome: it.dfd?.unidade?.nome ?? "Demandante",
      categoriaNome: it.categoria.nome,
      tipoBem: it.tipoBem ?? null,
    })),
    ...consolidacao.itensTecnicos.map((it) => ({
      nome: it.item.trim(),
      quantidade: Number(it.quantidade),
      valorUnit: Number(it.valorUnit),
      valorTotal: Number(it.valorTotal),
      unidadeNome: "Setor Técnico",
      categoriaNome: consolidacao.categoria.nome,
      tipoBem: it.tipoBem,
    })),
  ]);

  if (agrupados.length === 0) return;

  const itensCatalogoComDesc = await tx.itemCatalogo.findMany({
    where: { ativo: true, descricaoTecnica: { not: null } },
    select: { categoriaId: true, item: true, descricaoTecnica: true },
  });
  const mapaDescCatalogo = new Map<string, string>();
  for (const ic of itensCatalogoComDesc) {
    if (!ic.descricaoTecnica?.trim()) continue;
    const norm = ic.item.trim().toLowerCase().replace(/\s+/g, " ");
    mapaDescCatalogo.set(`${ic.categoriaId}::${norm}`, ic.descricaoTecnica.trim());
    if (!mapaDescCatalogo.has(norm)) {
      mapaDescCatalogo.set(norm, ic.descricaoTecnica.trim());
    }
  }

  let ordem = 0;
  const novosItensEtp = agrupados.map((val) => {
    const norm = val.nome.trim().toLowerCase().replace(/\s+/g, " ");
    const prev = mapaPreservado.get(norm);
    const specCatalogo =
      mapaDescCatalogo.get(`${consolidacao.categoriaId}::${norm}`) ??
      mapaDescCatalogo.get(norm) ??
      null;

    let valorUnitFinal = val.valorUnit ?? 0;
    let valorTotalFinal = val.valorTotal;
    let observacoesFinal = prev?.observacoes ?? null;

    if (opcoes?.overrideValorUnitEtp?.has(norm)) {
      const ov = opcoes.overrideValorUnitEtp.get(norm);
      if (ov === null || ov === undefined) {
        // Voltou para média ponderada natural dos DFDs: remove eventual nota anterior de valor padronizado
        observacoesFinal = atualizarObservacaoValorEtp(observacoesFinal, null);
      } else {
        valorUnitFinal = Number(ov.valorUnit.toFixed(2));
        valorTotalFinal = Number((valorUnitFinal * val.quantidade).toFixed(2));
        observacoesFinal = atualizarObservacaoValorEtp(observacoesFinal, ov.notaObservacao);
      }
    } else if (prev?.valorUnitarioPadronizado != null) {
      valorUnitFinal = Number(prev.valorUnitarioPadronizado.toFixed(2));
      valorTotalFinal = Number((valorUnitFinal * val.quantidade).toFixed(2));
    }

    return {
      consolidacaoTecnicaId: consolidacaoId,
      ordem: ordem++,
      item: val.nome,
      especificacaoCompleta: prev?.especificacaoCompleta ?? specCatalogo,
      quantidade: val.quantidade,
      unidadeMedida: prev?.unidadeMedida ?? "UN",
      valorUnitarioEstimado: valorUnitFinal,
      valorTotalEstimado: valorTotalFinal,
      divisivel: prev?.divisivel ?? consolidacao.categoria.tipo === "MATERIAL",
      tipoBem: val.tipoBem,
      unidadesDemandantes: val.demandantesTexto,
      catmatOuCatser: prev?.catmatOuCatser ?? null,
      observacoes: observacoesFinal,
    };
  });

  if (novosItensEtp.length > 0) {
    await tx.itemEtp.createMany({ data: novosItensEtp });
  }
}

export interface ResultadoMovimentacaoCategoria {
  movido: boolean;
  categoriaOrigemId: string;
  categoriaOrigemNome: string;
  categoriaDestinoId: string;
  categoriaDestinoNome: string;
  consolidacaoOrigemId: string | null;
  consolidacaoDestinoId: string | null;
  destinoRevertidoParaReencaminhamento: boolean;
  destinoJaAvancadoVirouComplementar: boolean;
}

/**
 * Move um ItemDfd para outra categoria preservando 100% os atos já realizados pelo
 * Setor Técnico (duplicidades validadas, exclusões justificadas, revisões de DFD,
 * especificações técnicas e timeline) e sincronizando automaticamente a consolidação
 * de origem e a consolidação de destino (trazendo ambas para PENDENTE_ENCAMINHAMENTO
 * quando ainda abertas, para reencaminhamento seguro pela PROAD).
 */
export async function sincronizarMovimentacaoCategoriaItemTx(
  tx: Prisma.TransactionClient,
  params: {
    itemDfdId: string;
    novaCategoriaId: string;
    justificativa: string;
    autorNome: string;
    novoItemCatalogoNome?: string | null;
    limparNomeLivre?: boolean;
    novoTipoBem?: "CONSUMO" | "PERMANENTE" | null;
  },
): Promise<ResultadoMovimentacaoCategoria> {
  const it = await tx.itemDfd.findUnique({
    where: { id: params.itemDfdId },
    include: {
      dfd: { select: { id: true, ano: true, status: true } },
      categoria: { select: { id: true, nome: true } },
      consolidacaoTecnica: {
        include: {
          estudoTecnicoPreliminar: { select: { status: true } },
          _count: { select: { statusLicitacao: true, processosExecucao: true } },
        },
      },
    },
  });

  if (!it) throw new Error("Item do DFD não encontrado.");

  const novaCategoria = await tx.categoria.findUnique({
    where: { id: params.novaCategoriaId },
    include: { setorTecnico: { select: { id: true, nome: true } } },
  });
  if (!novaCategoria || !novaCategoria.ativa) {
    throw new Error("Categoria de destino não encontrada ou inativa.");
  }

  if (it.categoriaId === novaCategoria.id) {
    return {
      movido: false,
      categoriaOrigemId: it.categoriaId,
      categoriaOrigemNome: it.categoria.nome,
      categoriaDestinoId: novaCategoria.id,
      categoriaDestinoNome: novaCategoria.nome,
      consolidacaoOrigemId: it.consolidacaoTecnicaId,
      consolidacaoDestinoId: it.consolidacaoTecnicaId,
      destinoRevertidoParaReencaminhamento: false,
      destinoJaAvancadoVirouComplementar: false,
    };
  }

  const consOrigem = it.consolidacaoTecnica;
  if (
    consOrigem &&
    (consOrigem.estudoTecnicoPreliminar?.status === "FINALIZADO" ||
      consOrigem._count.statusLicitacao > 0 ||
      consOrigem._count.processosExecucao > 0)
  ) {
    throw new Error(
      `Não é possível mover este item: a consolidação de origem ("${it.categoria.nome}") já possui ETP finalizado ou avançou para Licitação/Execução.`,
    );
  }

  const nomeItem = it.itemCatalogoNome ?? it.itemNomeLivre ?? "(sem nome)";
  let novaConsolidacaoId: string | null = null;
  let codigoPncpDestino: string | null | undefined = undefined;
  let destinoRevertidoParaReencaminhamento = false;
  let destinoJaAvancadoVirouComplementar = false;

  const destinoEhAgrupado =
    novaCategoria.tipo === "MATERIAL" || !novaCategoria.consolidarPorObjeto;

  if (consOrigem) {
    const pcaAno = consOrigem.pcaAno;

    // Procura consolidação existente na categoria de destino (se categoria agrupa itens)
    const consolidacoesDestino = !novaCategoria.consolidarPorObjeto
      ? await tx.consolidacaoTecnica.findMany({
          where: {
            pcaAno,
            categoriaId: novaCategoria.id,
          },
          include: {
            estudoTecnicoPreliminar: { select: { status: true } },
            _count: { select: { statusLicitacao: true, processosExecucao: true } },
          },
          orderBy: { createdAt: "asc" },
        })
      : [];

    const consDestinoAberta = consolidacoesDestino.find(
      (c) =>
        c.estudoTecnicoPreliminar?.status !== "FINALIZADO" &&
        c._count.statusLicitacao === 0 &&
        c._count.processosExecucao === 0,
    );

    if (consDestinoAberta) {
      novaConsolidacaoId = consDestinoAberta.id;
      destinoRevertidoParaReencaminhamento = true;
      if (destinoEhAgrupado) {
        codigoPncpDestino =
          consDestinoAberta.codigoPca?.trim() ||
          novaCategoria.codigoPcaPadrao?.trim() ||
          null;
      }
    } else if (consolidacoesDestino.length > 0) {
      // Destino já tem ETP finalizado / licitação em andamento — nunca corrompe o processo em curso!
      novaConsolidacaoId = null;
      destinoJaAvancadoVirouComplementar = true;
      if (destinoEhAgrupado) {
        codigoPncpDestino = novaCategoria.codigoPcaPadrao?.trim() || null;
      }
    } else {
      // Ainda não existe consolidação na categoria destino — vai para Pendentes de Encaminhamento
      novaConsolidacaoId = null;
      if (destinoEhAgrupado) {
        codigoPncpDestino = novaCategoria.codigoPcaPadrao?.trim() || null;
      }
    }
  } else if (destinoEhAgrupado) {
    codigoPncpDestino = novaCategoria.codigoPcaPadrao?.trim() || null;
  }

  await tx.itemDfd.update({
    where: { id: it.id },
    data: {
      categoriaId: novaCategoria.id,
      consolidacaoTecnicaId: novaConsolidacaoId,
      ...(codigoPncpDestino !== undefined
        ? { codigoPncpReferencia: codigoPncpDestino }
        : {}),
      ...(params.novoItemCatalogoNome !== undefined
        ? { itemCatalogoNome: params.novoItemCatalogoNome }
        : {}),
      ...(params.limparNomeLivre ? { itemNomeLivre: null } : {}),
      ...(params.novoTipoBem !== undefined ? { tipoBem: params.novoTipoBem } : {}),
    },
  });

  // Registra entrada imutável na timeline do item
  await tx.historicoAjusteItem.create({
    data: {
      consolidacaoTecnicaId: novaConsolidacaoId ?? consOrigem?.id ?? null,
      itemDfdId: it.id,
      tipoAcao: "RECATEGORIZACAO_ADMIN",
      descricaoAnterior: `${nomeItem} (Categoria: ${it.categoria.nome})`,
      descricaoNova: `${params.novoItemCatalogoNome ?? nomeItem} (Categoria: ${novaCategoria.nome})`,
      quantidadeAnterior: it.quantidade != null ? Number(it.quantidade) : 1,
      quantidadeNova: it.quantidade != null ? Number(it.quantidade) : 1,
      valorUnitAnterior: it.valorUnit != null ? Number(it.valorUnit) : null,
      valorUnitNovo: it.valorUnit != null ? Number(it.valorUnit) : null,
      justificativa: params.justificativa.trim(),
      autorNome: params.autorNome,
      autorPerfil: "ADMIN",
    },
  });

  // Atualiza consolidação de origem (preservando atos técnicos e trazendo para PENDENTE_ENCAMINHAMENTO)
  if (consOrigem) {
    await recompilarItensEtpPreservandoEspecificacoesTx(tx, consOrigem.id);
    if (consOrigem.statusEncaminhamento !== "PENDENTE_ENCAMINHAMENTO") {
      await tx.consolidacaoTecnica.update({
        where: { id: consOrigem.id },
        data: {
          statusEncaminhamento: "PENDENTE_ENCAMINHAMENTO",
          encaminhadoEm: null,
          motivoPendenciaEncaminhamento: `Atualizada por recategorização de item ("${nomeItem}" movido para ${novaCategoria.nome}) — pronta para reencaminhamento (atos técnicos preservados).`,
        },
      });
    } else {
      await tx.consolidacaoTecnica.update({
        where: { id: consOrigem.id },
        data: {
          motivoPendenciaEncaminhamento: `Atualizada por recategorização de item ("${nomeItem}" movido para ${novaCategoria.nome}) — pronta para reencaminhamento (atos técnicos preservados).`,
        },
      });
    }
  }

  // Atualiza consolidação de destino (reverte automaticamente para PENDENTE_ENCAMINHAMENTO preservando atos técnicos!)
  if (novaConsolidacaoId) {
    await recompilarItensEtpPreservandoEspecificacoesTx(tx, novaConsolidacaoId);
    await tx.consolidacaoTecnica.update({
      where: { id: novaConsolidacaoId },
      data: {
        statusEncaminhamento: "PENDENTE_ENCAMINHAMENTO",
        encaminhadoEm: null,
        motivoPendenciaEncaminhamento: `Atualizada automaticamente: recebeu item "${nomeItem}" movido de "${it.categoria.nome}" — pronta para reencaminhamento (atos técnicos preservados).`,
      },
    });
  }

  return {
    movido: true,
    categoriaOrigemId: it.categoriaId,
    categoriaOrigemNome: it.categoria.nome,
    categoriaDestinoId: novaCategoria.id,
    categoriaDestinoNome: novaCategoria.nome,
    consolidacaoOrigemId: consOrigem?.id ?? null,
    consolidacaoDestinoId: novaConsolidacaoId,
    destinoRevertidoParaReencaminhamento,
    destinoJaAvancadoVirouComplementar,
  };
}
