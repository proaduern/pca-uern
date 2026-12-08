"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { exigirSetorTecnico } from "@/lib/auth";
import { resolverPcaEmAtuacao } from "@/lib/pca-contexto";
import { validarDataConclusao } from "@/lib/consolidacao";
import { extrairCodigosPncpDistintos } from "@/lib/agrupar-itens-consolidacao";
import { brl } from "@/lib/formato";
import {
  PREFIXO_OBSERVACAO_VALOR_ETP,
  recompilarItensEtpPreservandoEspecificacoesTx,
  sincronizarMovimentacaoCategoriaItemTx,
} from "@/lib/recategorizacao-admin";

async function obterCategoriaDoSetorOuErro(
  categoriaId: string,
  setorTecnicoId: string,
  isAdmin = false,
) {
  const categoria = await prisma.categoria.findUnique({ where: { id: categoriaId } });
  if (!categoria) {
    throw new Error("Categoria não encontrada.");
  }
  if (!isAdmin && categoria.setorTecnicoId !== setorTecnicoId) {
    const [temConsolidacao, temEncaminhadas] = await Promise.all([
      prisma.consolidacaoTecnica.count({
        where: {
          categoriaId,
          setorTecnicoId,
          statusEncaminhamento: "ENCAMINHADO_SETOR_TECNICO",
        },
      }),
      prisma.dfd.count({
        where: {
          setorTecnicoDestinoId: setorTecnicoId,
          statusEncaminhamento: "ENCAMINHADO_SETOR_TECNICO",
          itens: { some: { categoriaId } },
        },
      }),
    ]);
    if (temConsolidacao === 0 && temEncaminhadas === 0) {
      throw new Error("Esta categoria não está atribuída ao seu setor técnico.");
    }
  }
  return categoria;
}

export async function adicionarItemTecnicoAction(categoriaId: string, formData: FormData) {
  const sessao = await exigirSetorTecnico();
  const categoria = await obterCategoriaDoSetorOuErro(categoriaId, sessao.id, sessao.tipo === "ADMIN");

  const item = String(formData.get("item") ?? "").trim();
  const valorUnit = Number(formData.get("valorUnit") ?? 0);
  const quantidade = Number(formData.get("quantidade") ?? 0);
  const tipoBem = String(formData.get("tipoBem") ?? "") as "CONSUMO" | "PERMANENTE";
  const correlacao = String(formData.get("correlacao") ?? "").trim();

  if (!item || !(valorUnit > 0) || !(quantidade > 0) || !correlacao) {
    throw new Error("Preencha todos os campos.");
  }
  if (!["CONSUMO", "PERMANENTE"].includes(tipoBem)) {
    throw new Error("Selecione o tipo de bem.");
  }

  const setorIdEfetivo =
    sessao.tipo === "SETOR_TECNICO"
      ? sessao.id
      : categoria.setorTecnicoId ?? (await prisma.setorTecnico.findFirstOrThrow()).id;

  await prisma.itemTecnico.create({
    data: {
      categoriaId,
      item,
      valorUnit,
      quantidade,
      valorTotal: valorUnit * quantidade,
      tipoBem,
      correlacao,
      criadoPorId: setorIdEfetivo,
    },
  });

  revalidatePath(`/consolidacao/${categoriaId}`);
}

export async function substituirItemAction(
  origem: "dfd" | "tecnico",
  itemId: string,
  novoItemCatalogoId: string,
  justificativa: string,
) {
  const sessao = await exigirSetorTecnico();
  const justificativaLimpa = justificativa.trim();
  if (!justificativaLimpa) throw new Error("Informe a justificativa da substituição.");

  if (origem === "dfd") {
    const it = await prisma.itemDfd.findUniqueOrThrow({ where: { id: itemId } });
    const cat = await obterCategoriaDoSetorOuErro(it.categoriaId, sessao.id, sessao.tipo === "ADMIN");
    if (it.consolidacaoTecnicaId) throw new Error("Este item já foi consolidado e não pode mais ser substituído.");

    const novoItemCatalogo = await prisma.itemCatalogo.findUniqueOrThrow({ where: { id: novoItemCatalogoId } });
    if (novoItemCatalogo.categoriaId !== it.categoriaId) {
      throw new Error("O item substituto precisa ser da mesma categoria.");
    }

    const setorIdEfetivo = sessao.tipo === "SETOR_TECNICO" ? sessao.id : cat.setorTecnicoId;

    await prisma.itemDfd.update({
      where: { id: itemId },
      data: {
        ...(it.itemSubstituidoNome
          ? {}
          : {
              itemSubstituidoNome: it.itemCatalogoNome ?? it.itemNomeLivre,
              itemSubstituidoValorUnit: it.valorUnit,
              itemSubstituidoTipoBem: it.tipoBem,
            }),
        itemCatalogoNome: novoItemCatalogo.item,
        itemNomeLivre: null,
        valorUnit: novoItemCatalogo.valor,
        tipoBem: novoItemCatalogo.tipoBem,
        valorTotal: Number(novoItemCatalogo.valor) * Number(it.quantidade ?? 1),
        substituicaoJustificativa: justificativaLimpa,
        substituicaoPorId: setorIdEfetivo,
        substituicaoEm: new Date(),
      },
    });
    revalidatePath(`/consolidacao/${it.categoriaId}`);
  } else {
    const it = await prisma.itemTecnico.findUniqueOrThrow({ where: { id: itemId } });
    await obterCategoriaDoSetorOuErro(it.categoriaId, sessao.id, sessao.tipo === "ADMIN");
    if (it.consolidacaoTecnicaId) throw new Error("Este item já foi consolidado e não pode mais ser substituído.");

    const novoItemCatalogo = await prisma.itemCatalogo.findUniqueOrThrow({ where: { id: novoItemCatalogoId } });
    if (novoItemCatalogo.categoriaId !== it.categoriaId) {
      throw new Error("O item substituto precisa ser da mesma categoria.");
    }

    await prisma.itemTecnico.update({
      where: { id: itemId },
      data: {
        ...(it.itemSubstituidoNome
          ? {}
          : {
              itemSubstituidoNome: it.item,
              itemSubstituidoValorUnit: it.valorUnit,
              itemSubstituidoTipoBem: it.tipoBem,
            }),
        item: novoItemCatalogo.item,
        valorUnit: novoItemCatalogo.valor,
        tipoBem: novoItemCatalogo.tipoBem,
        valorTotal: Number(novoItemCatalogo.valor) * Number(it.quantidade),
        substituicaoJustificativa: justificativaLimpa,
        substituicaoEm: new Date(),
      },
    });
    revalidatePath(`/consolidacao/${it.categoriaId}`);
  }
}

export async function salvarCodigoPcaCategoriaSetorAction(
  categoriaId: string,
  codigo: string,
) {
  const sessao = await exigirSetorTecnico();
  if (sessao.tipo !== "ADMIN") {
    throw new Error("Apenas a PROAD (Admin) pode editar o ID de Contratação no PNCP.");
  }
  const limpo = codigo.trim() || null;

  await prisma.categoria.update({
    where: { id: categoriaId },
    data: { codigoPcaPadrao: limpo },
  });

  if (limpo) {
    await prisma.consolidacaoTecnica.updateMany({
      where: { categoriaId, OR: [{ codigoPca: null }, { codigoPca: "" }] },
      data: { codigoPca: limpo, codigosPncp: [limpo] },
    });
  }

  revalidatePath(`/consolidacao/${categoriaId}`);
  revalidatePath("/admin/pca");
  revalidatePath("/admin/categorias");
}

export async function salvarCodigoPcaConsolidacaoSetorAction(
  consolidacaoId: string,
  codigo: string,
) {
  const sessao = await exigirSetorTecnico();
  if (sessao.tipo !== "ADMIN") {
    throw new Error("Apenas a PROAD (Admin) pode editar o ID de Contratação no PNCP.");
  }
  const cons = await prisma.consolidacaoTecnica.findUniqueOrThrow({
    where: { id: consolidacaoId },
  });
  const codigos = extrairCodigosPncpDistintos({ codigoPca: codigo });
  const limpo = codigos.length > 0 ? codigos.join(", ") : null;
  await prisma.consolidacaoTecnica.update({
    where: { id: consolidacaoId },
    data: { codigoPca: limpo, codigosPncp: codigos },
  });
  revalidatePath(`/consolidacao/${cons.categoriaId}`);
  revalidatePath("/admin/pca");
  revalidatePath("/admin/encaminhamento");
}

export async function consolidarCategoriaAction(categoriaId: string, formData: FormData) {
  const sessao = await exigirSetorTecnico();
  const categoria = await obterCategoriaDoSetorOuErro(categoriaId, sessao.id, sessao.tipo === "ADMIN");

  const itensDfdIds = formData.getAll("itemDfdId").map(String);
  const itensTecnicosIds = formData.getAll("itemTecnicoId").map(String);
  if (itensDfdIds.length === 0 && itensTecnicosIds.length === 0) {
    throw new Error("Selecione ao menos um item para consolidar.");
  }

  const processoSEI = String(formData.get("processoSEI") ?? "").trim();
  const codigoPcaForm = String(formData.get("codigoPca") ?? "").trim();
  const dataETP = String(formData.get("dataETP") ?? "");
  const prioridade = String(formData.get("prioridade") ?? "") as "ALTA" | "MEDIA" | "BAIXA";
  const tipoContratacao = String(formData.get("tipoContratacao") ?? "") as "NORMAL" | "ATA";
  const dataEsperadaConclusao = String(formData.get("dataEsperadaConclusao") ?? "");

  if (!processoSEI || !dataETP || !dataEsperadaConclusao) {
    throw new Error("Preencha processo SEI, data do ETP e data esperada de conclusão.");
  }
  if (!["ALTA", "MEDIA", "BAIXA"].includes(prioridade)) throw new Error("Selecione a prioridade.");
  if (!["NORMAL", "ATA"].includes(tipoContratacao)) throw new Error("Selecione o tipo de contratação.");

  const erroData = validarDataConclusao(dataETP, dataEsperadaConclusao);
  if (erroData) throw new Error(erroData);

  const contextoPca =
    sessao.tipo === "SETOR_TECNICO"
      ? await resolverPcaEmAtuacao(sessao)
      : await prisma.pca
          .findFirst({ where: { ativo: true }, orderBy: { ano: "desc" } })
          .then((pca) => (pca ? ({ status: "resolvido" as const, pca, totalAtivos: 1 }) : ({ status: "nenhum" as const })));
  if (contextoPca.status === "nenhum") throw new Error("Nenhum PCA ativo no momento.");
  if (contextoPca.status === "precisa_escolher") {
    throw new Error("Selecione em qual PCA você está atuando antes de continuar.");
  }
  const pcaAtivo = contextoPca.pca;

  const [itensDfd, itensTecnicos] = await Promise.all([
    itensDfdIds.length
      ? prisma.itemDfd.findMany({
          where: {
            id: { in: itensDfdIds },
            categoriaId,
            consolidacaoTecnicaId: null,
            dfd: { status: "APROVADO" },
          },
        })
      : Promise.resolve([]),
    itensTecnicosIds.length
      ? prisma.itemTecnico.findMany({
          where: { id: { in: itensTecnicosIds }, categoriaId, consolidacaoTecnicaId: null },
        })
      : Promise.resolve([]),
  ]);

  if (itensDfd.length !== itensDfdIds.length || itensTecnicos.length !== itensTecnicosIds.length) {
    throw new Error("Algum item selecionado não está mais disponível para consolidação. Atualize a página.");
  }

  const codigoPcaEfetivo =
    (sessao.tipo === "ADMIN" ? codigoPcaForm : "") ||
    itensDfd.find((i) => i.codigoPncpReferencia)?.codigoPncpReferencia?.trim() ||
    categoria.codigoPcaPadrao?.trim() ||
    null;

  if (!categoria.fluxoContinuo && !categoria.ignoraPCA && !codigoPcaEfetivo) {
    throw new Error(
      `Esta categoria ("${categoria.nome}") ainda não possui o ID do PNCP (ex.: 925543-XX/${pcaAtivo.ano}) lançado. Preencha o ID do PNCP antes de consolidar para emitir o DFD Consolidado, ETP, Mapa de Riscos e IMR.`,
    );
  }

  // Regra de bloqueio de avanço de fase do PCA: todas as categorias com demandas no PCA precisam ter ID PNCP lançado
  const todosItensPcaAno = await prisma.itemDfd.findMany({
    where: {
      dfd: { ano: pcaAtivo.ano, status: { in: ["APROVADO", "AGUARDANDO_APROVACAO"] } },
      categoria: { fluxoContinuo: false, ignoraPCA: false },
    },
    include: {
      categoria: true,
      consolidacaoTecnica: true,
    },
  });

  const categoriasSemPncp = new Set<string>();
  for (const it of todosItensPcaAno) {
    const cod =
      (it.categoriaId === categoriaId ? codigoPcaEfetivo : null) ||
      it.consolidacaoTecnica?.codigoPca?.trim() ||
      it.codigoPncpReferencia?.trim() ||
      it.categoria.codigoPcaPadrao?.trim() ||
      "";
    if (!cod) {
      categoriasSemPncp.add(it.categoria.nome);
    }
  }

  if (categoriasSemPncp.size > 0) {
    const lista = Array.from(categoriasSemPncp).sort();
    throw new Error(
      `O PCA ${pcaAtivo.ano} só pode seguir para as demais fases (Setores Técnicos, DFD Consolidado, ETP, Mapa de Riscos e IMR) depois que TODOS os IDs do PNCP estiverem devidamente lançados no sistema. Ainda faltam ${lista.length} categoria(s) sem ID do PNCP: ${lista.slice(0, 6).join(", ")}${lista.length > 6 ? ` e mais ${lista.length - 6}...` : "."}`,
    );
  }

  const setorIdConsolidacao =
    sessao.tipo === "SETOR_TECNICO"
      ? sessao.id
      : categoria.setorTecnicoId ?? (await prisma.setorTecnico.findFirstOrThrow()).id;

  await prisma.$transaction(async (tx) => {
    if (codigoPcaEfetivo && !categoria.consolidarPorObjeto) {
      await tx.categoria.update({
        where: { id: categoriaId },
        data: { codigoPcaPadrao: codigoPcaEfetivo },
      });
    }

    const consolidacaoAberta = categoria.consolidarPorObjeto
      ? null
      : await tx.consolidacaoTecnica.findFirst({
          where: { categoriaId, pcaAno: pcaAtivo.ano, codigoPca: null },
        });

    const consolidacao = consolidacaoAberta
      ? await tx.consolidacaoTecnica.update({
          where: { id: consolidacaoAberta.id },
          data: {
            processoSEI,
            dataETP: new Date(dataETP),
            prioridade,
            tipoContratacao,
            dataEsperadaConclusao: new Date(dataEsperadaConclusao),
            codigoPca: codigoPcaEfetivo,
          },
        })
      : await tx.consolidacaoTecnica.create({
          data: {
            categoriaId,
            setorTecnicoId: setorIdConsolidacao,
            pcaAno: pcaAtivo.ano,
            processoSEI,
            dataETP: new Date(dataETP),
            prioridade,
            tipoContratacao,
            dataEsperadaConclusao: new Date(dataEsperadaConclusao),
            codigoPca: codigoPcaEfetivo,
          },
        });

    if (itensDfd.length) {
      await tx.itemDfd.updateMany({
        where: { id: { in: itensDfd.map((i) => i.id) } },
        data: { consolidacaoTecnicaId: consolidacao.id },
      });
    }
    if (itensTecnicos.length) {
      await tx.itemTecnico.updateMany({
        where: { id: { in: itensTecnicos.map((i) => i.id) } },
        data: { consolidacaoTecnicaId: consolidacao.id },
      });
    }
  });

  revalidatePath(`/consolidacao/${categoriaId}`);
  revalidatePath("/admin/pca");
}

export async function editarParametrosConsolidacaoAction(
  consolidacaoId: string,
  formData: FormData,
) {
  const sessao = await exigirSetorTecnico();
  const consolidacao = await prisma.consolidacaoTecnica.findUnique({
    where: { id: consolidacaoId },
  });
  if (!consolidacao) {
    throw new Error("Consolidação não encontrada.");
  }
  if (sessao.tipo !== "ADMIN" && consolidacao.setorTecnicoId !== sessao.id) {
    throw new Error("Você não tem permissão para editar esta consolidação.");
  }

  const prioridade = String(formData.get("prioridade") ?? "") as "ALTA" | "MEDIA" | "BAIXA";
  const dataEsperadaConclusao = String(formData.get("dataEsperadaConclusao") ?? "");

  if (!["ALTA", "MEDIA", "BAIXA"].includes(prioridade)) {
    throw new Error("Selecione um nível de prioridade válido.");
  }
  if (!dataEsperadaConclusao) {
    throw new Error("Informe a data de entrega consolidada.");
  }

  await prisma.consolidacaoTecnica.update({
    where: { id: consolidacaoId },
    data: {
      prioridade,
      dataEsperadaConclusao: new Date(dataEsperadaConclusao),
    },
  });

  revalidatePath(`/consolidacao/${consolidacao.categoriaId}`);
}

/**
 * Devolução justificada de uma demanda/consolidação pelo Setor Técnico à PROAD
 * (ex.: encaminhada por engano ao setor). Retorna para a fila "Encaminhamento aos Setores".
 */
export async function devolverConsolidacaoProadAction(
  consolidacaoId: string,
  justificativa: string,
  setorSugeridoId?: string | null,
) {
  const sessao = await exigirSetorTecnico();
  const motivo = justificativa.trim();
  if (!motivo || motivo.length < 5) {
    throw new Error(
      "Informe uma justificativa (mínimo 5 caracteres) explicando por que a demanda não é de competência técnica do setor.",
    );
  }

  const cons = await prisma.consolidacaoTecnica.findUnique({
    where: { id: consolidacaoId },
    include: {
      setorTecnico: { select: { nome: true } },
      estudoTecnicoPreliminar: { select: { status: true } },
      _count: { select: { statusLicitacao: true, processosExecucao: true } },
    },
  });
  if (!cons) throw new Error("Demanda/consolidação não encontrada.");
  if (sessao.tipo !== "ADMIN" && cons.setorTecnicoId !== sessao.id) {
    throw new Error("Você não tem permissão para contestar esta demanda.");
  }
  if (
    cons.estudoTecnicoPreliminar?.status === "FINALIZADO" ||
    cons._count.statusLicitacao > 0 ||
    cons._count.processosExecucao > 0
  ) {
    throw new Error(
      "Não é possível solicitar redirecionamento: esta demanda já possui ETP finalizado ou avançou para Licitação/Execução.",
    );
  }

  let sugeridoIdLimpo: string | null = null;
  let sugeridoNome: string | null = null;
  if (setorSugeridoId && setorSugeridoId.trim()) {
    const setorSug = await prisma.setorTecnico.findUnique({
      where: { id: setorSugeridoId.trim() },
      select: { id: true, nome: true, ativo: true },
    });
    if (setorSug && setorSug.ativo && setorSug.id !== cons.setorTecnicoId) {
      sugeridoIdLimpo = setorSug.id;
      sugeridoNome = setorSug.nome;
    }
  }

  await prisma.consolidacaoTecnica.update({
    where: { id: consolidacaoId },
    data: {
      statusEncaminhamento: "DEVOLVIDO_PROAD",
      devolucaoJustificativa: motivo,
      devolvidoEm: new Date(),
      devolvidoPorSetorNome: cons.setorTecnico.nome,
      devolucaoSetorSugeridoId: sugeridoIdLimpo,
      devolucaoSetorSugeridoNome: sugeridoNome,
      devolucaoParecerProad: null,
    },
  });

  revalidatePath("/");
  revalidatePath("/etp-riscos");
  revalidatePath(`/consolidacao/${cons.categoriaId}`);
  revalidatePath("/admin/encaminhamento");
}

/**
 * Faculdade do Setor Técnico: Agrupar/juntar 2 ou mais demandas separadas do PCA em uma
 * única consolidação/licitação, preservando TODOS os IDs PNCP distintos envolvidos.
 */
export async function agruparConsolidacoesAction(
  consolidacaoIds: string[],
  novoTitulo?: string,
) {
  const sessao = await exigirSetorTecnico();
  const idsUnicos = [...new Set(consolidacaoIds.filter(Boolean))];
  if (idsUnicos.length < 2) {
    throw new Error("Selecione ao menos 2 demandas para agrupar em uma única licitação.");
  }

  const lista = await prisma.consolidacaoTecnica.findMany({
    where: { id: { in: idsUnicos } },
    include: {
      categoria: true,
      itensDfd: { include: { dfd: true } },
      itensTecnicos: true,
      estudoTecnicoPreliminar: { select: { id: true, status: true } },
      _count: { select: { statusLicitacao: true, processosExecucao: true } },
    },
    orderBy: { createdAt: "asc" },
  });

  if (lista.length !== idsUnicos.length) {
    throw new Error("Alguma demanda selecionada não foi encontrada.");
  }

  const pcaAnos = new Set(lista.map((c) => c.pcaAno));
  if (pcaAnos.size > 1) {
    throw new Error("Só é possível agrupar demandas do mesmo ano de PCA.");
  }

  for (const c of lista) {
    if (sessao.tipo !== "ADMIN" && c.setorTecnicoId !== sessao.id) {
      throw new Error("Você só pode agrupar demandas atribuídas ao seu próprio Setor Técnico.");
    }
    if (
      c.estudoTecnicoPreliminar?.status === "FINALIZADO" ||
      c._count.statusLicitacao > 0 ||
      c._count.processosExecucao > 0
    ) {
      throw new Error(
        `A demanda "${c.tituloObjeto || c.categoria.nome}" já possui ETP finalizado ou avançou para Licitação/Execução e não pode ser reagrupada.`,
      );
    }
  }

  const principal = lista[0];
  const secundarias = lista.slice(1);
  const secundariasIds = secundarias.map((c) => c.id);

  // Une todos os IDs PNCP distintos de todas as demandas agrupadas (sem perder nenhum!)
  const todosCodigosPncp = extrairCodigosPncpDistintos({
    codigosPncp: lista.flatMap((c) => c.codigosPncp ?? []),
    codigoPca: lista.map((c) => c.codigoPca).filter(Boolean).join(", "),
    itensCodigos: lista.flatMap((c) => c.itensDfd.map((i) => i.codigoPncpReferencia)),
    fallbackCategoria: null,
  });

  const tituloCombinado =
    novoTitulo?.trim() ||
    `${principal.tituloObjeto || principal.categoria.nome} (+ ${secundarias.length} demanda${secundarias.length > 1 ? "s" : ""} agrupada${secundarias.length > 1 ? "s" : ""})`;

  await prisma.$transaction(async (tx) => {
    await tx.itemDfd.updateMany({
      where: { consolidacaoTecnicaId: { in: secundariasIds } },
      data: { consolidacaoTecnicaId: principal.id },
    });
    await tx.itemTecnico.updateMany({
      where: { consolidacaoTecnicaId: { in: secundariasIds } },
      data: { consolidacaoTecnicaId: principal.id },
    });
    // Limpa ItemEtp pré-gerado para que seja recompilado com todos os itens agrupados
    await tx.itemEtp.deleteMany({
      where: { consolidacaoTecnicaId: { in: idsUnicos } },
    });
    await tx.consolidacaoTecnica.update({
      where: { id: principal.id },
      data: {
        tituloObjeto: tituloCombinado,
        codigosPncp: todosCodigosPncp,
        codigoPca: todosCodigosPncp.length > 0 ? todosCodigosPncp.join(", ") : principal.codigoPca,
      },
    });
    await tx.consolidacaoTecnica.deleteMany({
      where: { id: { in: secundariasIds } },
    });
  });

  revalidatePath("/");
  revalidatePath("/etp-riscos");
  revalidatePath("/admin/encaminhamento");
  revalidatePath("/admin/pca");
  for (const catId of new Set(lista.map((c) => c.categoriaId))) {
    revalidatePath(`/consolidacao/${catId}`);
  }
}

/**
 * Faculdade do Setor Técnico: Separar/desmembrar parte dos itens de uma consolidação
 * em uma nova demanda/processo distinto (preservando rastreabilidade dos IDs PNCP).
 */
export async function separarItensConsolidacaoAction(
  consolidacaoId: string,
  itemDfdIds: string[],
  itemTecnicoIds: string[],
  novoTitulo?: string,
) {
  const sessao = await exigirSetorTecnico();
  const dfdSet = new Set(itemDfdIds.filter(Boolean));
  const tecSet = new Set(itemTecnicoIds.filter(Boolean));
  if (dfdSet.size === 0 && tecSet.size === 0) {
    throw new Error("Selecione ao menos um item para separar em uma nova demanda.");
  }

  const cons = await prisma.consolidacaoTecnica.findUnique({
    where: { id: consolidacaoId },
    include: {
      categoria: true,
      itensDfd: true,
      itensTecnicos: true,
      estudoTecnicoPreliminar: { select: { status: true } },
      _count: { select: { statusLicitacao: true, processosExecucao: true } },
    },
  });
  if (!cons) throw new Error("Consolidação não encontrada.");
  if (sessao.tipo !== "ADMIN" && cons.setorTecnicoId !== sessao.id) {
    throw new Error("Você não tem permissão para desmembrar esta demanda.");
  }
  if (
    cons.estudoTecnicoPreliminar?.status === "FINALIZADO" ||
    cons._count.statusLicitacao > 0 ||
    cons._count.processosExecucao > 0
  ) {
    throw new Error(
      "Não é possível desmembrar: esta demanda já possui ETP finalizado ou avançou para Licitação/Execução.",
    );
  }

  const totalOrig = cons.itensDfd.length + cons.itensTecnicos.length;
  const moverDfd = cons.itensDfd.filter((i) => dfdSet.has(i.id));
  const moverTec = cons.itensTecnicos.filter((i) => tecSet.has(i.id));
  const totalMover = moverDfd.length + moverTec.length;

  if (totalMover === 0 || totalMover >= totalOrig) {
    throw new Error(
      "Para desmembrar, selecione ao menos 1 item e deixe pelo menos 1 item na demanda original.",
    );
  }

  const ficarDfd = cons.itensDfd.filter((i) => !dfdSet.has(i.id));
  const codigosMover = extrairCodigosPncpDistintos({
    itensCodigos: moverDfd.map((i) => i.codigoPncpReferencia),
    codigosPncp: moverDfd.some((i) => i.codigoPncpReferencia) ? [] : cons.codigosPncp,
    codigoPca: moverDfd.some((i) => i.codigoPncpReferencia) ? null : cons.codigoPca,
  });
  const codigosFicar = extrairCodigosPncpDistintos({
    itensCodigos: ficarDfd.map((i) => i.codigoPncpReferencia),
    codigosPncp: ficarDfd.some((i) => i.codigoPncpReferencia) ? [] : cons.codigosPncp,
    codigoPca: ficarDfd.some((i) => i.codigoPncpReferencia) ? null : cons.codigoPca,
  });

  const categoriaNova = moverDfd[0]?.categoriaId || moverTec[0]?.categoriaId || cons.categoriaId;
  const tituloNovo =
    novoTitulo?.trim() || `${cons.tituloObjeto || cons.categoria.nome} (Desmembramento)`;

  await prisma.$transaction(async (tx) => {
    const nova = await tx.consolidacaoTecnica.create({
      data: {
        categoriaId: categoriaNova,
        setorTecnicoId: cons.setorTecnicoId,
        pcaAno: cons.pcaAno,
        processoSEI: `${cons.processoSEI}-B`,
        dataETP: cons.dataETP,
        prioridade: cons.prioridade,
        tipoContratacao: cons.tipoContratacao,
        dataEsperadaConclusao: cons.dataEsperadaConclusao,
        codigoPca: codigosMover.length > 0 ? codigosMover.join(", ") : cons.codigoPca,
        codigosPncp: codigosMover,
        tituloObjeto: tituloNovo,
        statusEncaminhamento: cons.statusEncaminhamento,
        encaminhadoEm: cons.encaminhadoEm ?? new Date(),
      },
    });

    if (moverDfd.length > 0) {
      await tx.itemDfd.updateMany({
        where: { id: { in: moverDfd.map((i) => i.id) } },
        data: { consolidacaoTecnicaId: nova.id },
      });
    }
    if (moverTec.length > 0) {
      await tx.itemTecnico.updateMany({
        where: { id: { in: moverTec.map((i) => i.id) } },
        data: { consolidacaoTecnicaId: nova.id },
      });
    }

    await tx.consolidacaoTecnica.update({
      where: { id: cons.id },
      data: {
        codigosPncp: codigosFicar,
        codigoPca: codigosFicar.length > 0 ? codigosFicar.join(", ") : cons.codigoPca,
      },
    });

    await tx.itemEtp.deleteMany({
      where: { consolidacaoTecnicaId: cons.id },
    });
  });

  revalidatePath("/");
  revalidatePath("/etp-riscos");
  revalidatePath(`/consolidacao/${cons.categoriaId}`);
  revalidatePath(`/consolidacao/${categoriaNova}`);
  revalidatePath("/admin/encaminhamento");
}

/**
 * Habilita opcionalmente o IMR para consolidações de Bens/Materiais quando o Setor Técnico
 * clicar no botão discreto "Incluir IMR (opcional)".
 */
export async function habilitarImrOpcionalAction(consolidacaoId: string) {
  const sessao = await exigirSetorTecnico();
  const cons = await prisma.consolidacaoTecnica.findUnique({ where: { id: consolidacaoId } });
  if (!cons) throw new Error("Consolidação não encontrada.");
  if (sessao.tipo !== "ADMIN" && cons.setorTecnicoId !== sessao.id) {
    throw new Error("Sem permissão para alterar esta consolidação.");
  }

  await prisma.consolidacaoTecnica.update({
    where: { id: consolidacaoId },
    data: { imrHabilitadoManualmente: true },
  });

  revalidatePath("/");
  revalidatePath("/etp-riscos");
  revalidatePath(`/consolidacao/${cons.categoriaId}`);
  revalidatePath(`/consolidacao/${cons.categoriaId}/etp/${consolidacaoId}`);
}

/**
 * Salva as edições completas do DFD Consolidado (antes de gerar o PDF).
 * O ID PNCP permanece somente leitura para o Setor Técnico.
 */
export async function salvarDfdConsolidadoAction(
  consolidacaoId: string,
  formData: FormData,
) {
  const sessao = await exigirSetorTecnico();
  const cons = await prisma.consolidacaoTecnica.findUnique({ where: { id: consolidacaoId } });
  if (!cons) throw new Error("Consolidação não encontrada.");
  if (sessao.tipo !== "ADMIN" && cons.setorTecnicoId !== sessao.id) {
    throw new Error("Você não tem permissão para editar este DFD Consolidado.");
  }

  const str = (k: string) => String(formData.get(k) ?? "").trim();
  const processoSEI = str("processoSEI");
  const prioridade = str("prioridade") as "ALTA" | "MEDIA" | "BAIXA";
  const tipoContratacao = str("tipoContratacao") as "NORMAL" | "ATA";
  const dataETP = str("dataETP");
  const dataEsperadaConclusao = str("dataEsperadaConclusao");

  if (!processoSEI) throw new Error("Informe o número do Processo SEI.");
  if (!["ALTA", "MEDIA", "BAIXA"].includes(prioridade)) {
    throw new Error("Selecione um nível de prioridade válido.");
  }
  if (!["NORMAL", "ATA"].includes(tipoContratacao)) {
    throw new Error("Selecione o tipo de contratação.");
  }
  if (!dataETP || !dataEsperadaConclusao) {
    throw new Error("Informe as datas do ETP e de entrega consolidada.");
  }

  await prisma.consolidacaoTecnica.update({
    where: { id: consolidacaoId },
    data: {
      tituloObjeto: str("tituloObjeto") || cons.tituloObjeto,
      processoSEI,
      prioridade,
      tipoContratacao,
      dataETP: new Date(dataETP),
      dataEsperadaConclusao: new Date(dataEsperadaConclusao),
      dfdDescricaoSumaria: str("dfdDescricaoSumaria") || null,
      dfdTipificacao: str("dfdTipificacao") || null,
      dfdJustificativa: str("dfdJustificativa") || null,
      dfdPrioridadeJustificativa: str("dfdPrioridadeJustificativa") || null,
      dfdResponsavelNome: str("dfdResponsavelNome") || null,
      dfdResponsavelMatricula: str("dfdResponsavelMatricula") || null,
      dfdResponsavelEmail: str("dfdResponsavelEmail") || null,
      dfdResponsavelTelefone: str("dfdResponsavelTelefone") || null,
      dfdObservacoes: str("dfdObservacoes") || null,
      dfdEditadoEm: new Date(),
    },
  });

  revalidatePath(`/consolidacao/${cons.categoriaId}`);
  revalidatePath(`/consolidacao/${cons.categoriaId}/dfd/${consolidacaoId}`);
  revalidatePath("/");
  revalidatePath("/etp-riscos");
}

async function exigirPermissaoAjusteConsolidacao(consolidacaoId: string) {
  const sessao = await exigirSetorTecnico();
  const cons = await prisma.consolidacaoTecnica.findUnique({
    where: { id: consolidacaoId },
    include: {
      categoria: true,
      setorTecnico: true,
      estudoTecnicoPreliminar: { select: { id: true, status: true } },
    },
  });
  if (!cons) throw new Error("Consolidação não encontrada.");
  if (sessao.tipo !== "ADMIN" && cons.setorTecnicoId !== sessao.id) {
    throw new Error("Você não tem permissão para ajustar itens desta demanda.");
  }
  if (sessao.tipo !== "ADMIN" && cons.estudoTecnicoPreliminar?.status === "FINALIZADO") {
    throw new Error(
      "O ETP desta demanda já foi finalizado. Alterações na lista de itens agora exigem atuação da PROAD (Admin).",
    );
  }
  const autorNome =
    sessao.tipo === "ADMIN"
      ? `${sessao.nome || "PROAD"} (Admin)`
      : cons.setorTecnico.nome;
  const setorTecnicoId = sessao.tipo === "SETOR_TECNICO" ? sessao.id : cons.setorTecnicoId;
  return { sessao, cons, autorNome, setorTecnicoId };
}

function revalidarRotasConsolidacao(categoriaId: string, consolidacaoId: string) {
  revalidatePath("/");
  revalidatePath("/etp-riscos");
  revalidatePath(`/consolidacao/${categoriaId}`);
  revalidatePath(`/consolidacao/${categoriaId}/dfd/${consolidacaoId}`);
  revalidatePath(`/consolidacao/${categoriaId}/etp/${consolidacaoId}`);
  revalidatePath(`/planejamento/${consolidacaoId}`);
  revalidatePath("/admin/encaminhamento");
}

/**
 * Padroniza um item de uma consolidação puxando diretamente do Catálogo Institucional.
 * Atualiza automaticamente o valor unitário de referência para o valor do catálogo,
 * preserva o snapshot original e grava entrada imutável na timeline (HistoricoAjusteItem).
 */
export async function padronizarItemPeloCatalogoConsolidacaoAction(input: {
  consolidacaoId: string;
  origem: "dfd" | "tecnico";
  itemId: string;
  itemCatalogoId: string;
  justificativa: string;
}) {
  const { sessao, cons, autorNome, setorTecnicoId } = await exigirPermissaoAjusteConsolidacao(
    input.consolidacaoId,
  );
  const justificativaLimpa = input.justificativa.trim();
  if (justificativaLimpa.length < 5) {
    throw new Error("Informe uma justificativa técnica (mínimo 5 caracteres) para a padronização.");
  }

  const itemCat = await prisma.itemCatalogo.findUnique({
    where: { id: input.itemCatalogoId },
    include: { categoria: { select: { nome: true } } },
  });
  if (!itemCat || !itemCat.ativo) {
    throw new Error("Item do catálogo não encontrado ou inativo.");
  }

  await prisma.$transaction(async (tx) => {
    if (input.origem === "dfd") {
      const it = await tx.itemDfd.findUnique({ where: { id: input.itemId } });
      if (!it || it.consolidacaoTecnicaId !== cons.id) {
        throw new Error("Item de DFD não encontrado nesta demanda consolidada.");
      }
      const descAnterior = it.itemCatalogoNome ?? it.itemNomeLivre ?? "(sem nome)";
      const qtd = it.quantidade != null ? Number(it.quantidade) : 1;
      const vUnitAnterior = it.valorUnit != null ? Number(it.valorUnit) : null;
      const vUnitNovo = Number(itemCat.valor);
      const vTotalNovo = Number((vUnitNovo * qtd).toFixed(2));

      await tx.itemDfd.update({
        where: { id: it.id },
        data: {
          ...(it.itemSubstituidoNome
            ? {}
            : {
                itemSubstituidoNome: descAnterior,
                itemSubstituidoValorUnit: it.valorUnit,
                itemSubstituidoTipoBem: it.tipoBem,
              }),
          itemCatalogoNome: itemCat.item,
          itemNomeLivre: null,
          valorUnit: vUnitNovo,
          valorTotal: vTotalNovo,
          tipoBem: itemCat.tipoBem,
          substituicaoJustificativa: justificativaLimpa,
          substituicaoPorId: setorTecnicoId,
          substituicaoEm: new Date(),
        },
      });

      await tx.historicoAjusteItem.create({
        data: {
          consolidacaoTecnicaId: cons.id,
          itemDfdId: it.id,
          tipoAcao: "PADRONIZACAO_CATALOGO",
          descricaoAnterior: descAnterior,
          descricaoNova: `${itemCat.item} (Catálogo: ${itemCat.categoria.nome})`,
          quantidadeAnterior: qtd,
          quantidadeNova: qtd,
          valorUnitAnterior: vUnitAnterior,
          valorUnitNovo: vUnitNovo,
          justificativa: justificativaLimpa,
          autorNome,
          autorPerfil: sessao.tipo,
          setorTecnicoId,
        },
      });
    } else {
      const it = await tx.itemTecnico.findUnique({ where: { id: input.itemId } });
      if (!it || it.consolidacaoTecnicaId !== cons.id) {
        throw new Error("Item técnico não encontrado nesta demanda consolidada.");
      }
      const descAnterior = it.item;
      const qtd = Number(it.quantidade);
      const vUnitAnterior = Number(it.valorUnit);
      const vUnitNovo = Number(itemCat.valor);
      const vTotalNovo = Number((vUnitNovo * qtd).toFixed(2));

      await tx.itemTecnico.update({
        where: { id: it.id },
        data: {
          ...(it.itemSubstituidoNome
            ? {}
            : {
                itemSubstituidoNome: descAnterior,
                itemSubstituidoValorUnit: it.valorUnit,
                itemSubstituidoTipoBem: it.tipoBem,
              }),
          item: itemCat.item,
          valorUnit: vUnitNovo,
          valorTotal: vTotalNovo,
          tipoBem: itemCat.tipoBem,
          substituicaoJustificativa: justificativaLimpa,
          substituicaoEm: new Date(),
        },
      });

      await tx.historicoAjusteItem.create({
        data: {
          consolidacaoTecnicaId: cons.id,
          itemTecnicoId: it.id,
          tipoAcao: "PADRONIZACAO_CATALOGO",
          descricaoAnterior: descAnterior,
          descricaoNova: `${itemCat.item} (Catálogo: ${itemCat.categoria.nome})`,
          quantidadeAnterior: qtd,
          quantidadeNova: qtd,
          valorUnitAnterior: vUnitAnterior,
          valorUnitNovo: vUnitNovo,
          justificativa: justificativaLimpa,
          autorNome,
          autorPerfil: sessao.tipo,
          setorTecnicoId,
        },
      });
    }

    // Força recompilação automática dos itens agrupados do ETP/TR
    await recompilarItensEtpPreservandoEspecificacoesTx(tx, cons.id);
  });

  revalidarRotasConsolidacao(cons.categoriaId, cons.id);
}


/**
 * Permite ao Setor Técnico editar a descrição/especificação (inclusive unificando
 * com a descrição de outro item da demanda) e/ou ajustar a quantidade,
 * sempre com justificativa obrigatória registrada na timeline.
 */
export async function editarEspecificacaoItemConsolidacaoAction(input: {
  consolidacaoId: string;
  origem: "dfd" | "tecnico";
  itemId: string;
  novaDescricao: string;
  novaQuantidade?: number | null;
  tipoAcao?: "EDICAO_DESCRICAO" | "UNIFICACAO_ITEM" | "AJUSTE_QUANTIDADE";
  justificativa: string;
}) {
  const { sessao, cons, autorNome, setorTecnicoId } = await exigirPermissaoAjusteConsolidacao(
    input.consolidacaoId,
  );
  const novaDescricaoLimpa = input.novaDescricao.trim();
  const justificativaLimpa = input.justificativa.trim();
  if (novaDescricaoLimpa.length < 3) {
    throw new Error("Informe uma descrição válida para o item (mínimo 3 caracteres).");
  }
  if (justificativaLimpa.length < 5) {
    throw new Error("Informe a justificativa técnica da alteração (mínimo 5 caracteres).");
  }
  if (
    input.novaQuantidade != null &&
    (Number.isNaN(Number(input.novaQuantidade)) || Number(input.novaQuantidade) <= 0)
  ) {
    throw new Error("A quantidade deve ser maior que zero.");
  }

  await prisma.$transaction(async (tx) => {
    if (input.origem === "dfd") {
      const it = await tx.itemDfd.findUnique({ where: { id: input.itemId } });
      if (!it || it.consolidacaoTecnicaId !== cons.id) {
        throw new Error("Item de DFD não encontrado nesta demanda consolidada.");
      }
      const descAnterior = it.itemCatalogoNome ?? it.itemNomeLivre ?? "(sem nome)";
      const qtdAnterior = it.quantidade != null ? Number(it.quantidade) : 1;
      const qtdNova = input.novaQuantidade != null ? Number(input.novaQuantidade) : qtdAnterior;
      const vUnit = it.valorUnit != null ? Number(it.valorUnit) : null;
      const vTotalNovo =
        vUnit != null
          ? Number((vUnit * qtdNova).toFixed(2))
          : qtdAnterior > 0 && qtdNova !== qtdAnterior
            ? Number(((Number(it.valorTotal) / qtdAnterior) * qtdNova).toFixed(2))
            : Number(it.valorTotal);

      const tipoAcaoEfetivo =
        input.tipoAcao ??
        (descAnterior !== novaDescricaoLimpa ? "EDICAO_DESCRICAO" : "AJUSTE_QUANTIDADE");

      await tx.itemDfd.update({
        where: { id: it.id },
        data: {
          ...(it.itemSubstituidoNome
            ? {}
            : {
                itemSubstituidoNome: descAnterior,
                itemSubstituidoValorUnit: it.valorUnit,
                itemSubstituidoTipoBem: it.tipoBem,
              }),
          ...(it.itemCatalogoNome != null
            ? { itemCatalogoNome: novaDescricaoLimpa, itemNomeLivre: null }
            : { itemNomeLivre: novaDescricaoLimpa }),
          quantidade: qtdNova,
          valorTotal: vTotalNovo,
          substituicaoJustificativa: justificativaLimpa,
          substituicaoPorId: setorTecnicoId,
          substituicaoEm: new Date(),
        },
      });

      await tx.historicoAjusteItem.create({
        data: {
          consolidacaoTecnicaId: cons.id,
          itemDfdId: it.id,
          tipoAcao: tipoAcaoEfetivo,
          descricaoAnterior: descAnterior,
          descricaoNova: novaDescricaoLimpa,
          quantidadeAnterior: qtdAnterior,
          quantidadeNova: qtdNova,
          valorUnitAnterior: vUnit,
          valorUnitNovo: vUnit,
          justificativa: justificativaLimpa,
          autorNome,
          autorPerfil: sessao.tipo,
          setorTecnicoId,
        },
      });
    } else {
      const it = await tx.itemTecnico.findUnique({ where: { id: input.itemId } });
      if (!it || it.consolidacaoTecnicaId !== cons.id) {
        throw new Error("Item técnico não encontrado nesta demanda consolidada.");
      }
      const descAnterior = it.item;
      const qtdAnterior = Number(it.quantidade);
      const qtdNova = input.novaQuantidade != null ? Number(input.novaQuantidade) : qtdAnterior;
      const vUnit = Number(it.valorUnit);
      const vTotalNovo = Number((vUnit * qtdNova).toFixed(2));
      const tipoAcaoEfetivo =
        input.tipoAcao ??
        (descAnterior !== novaDescricaoLimpa ? "EDICAO_DESCRICAO" : "AJUSTE_QUANTIDADE");

      await tx.itemTecnico.update({
        where: { id: it.id },
        data: {
          ...(it.itemSubstituidoNome
            ? {}
            : {
                itemSubstituidoNome: descAnterior,
                itemSubstituidoValorUnit: it.valorUnit,
                itemSubstituidoTipoBem: it.tipoBem,
              }),
          item: novaDescricaoLimpa,
          quantidade: qtdNova,
          valorTotal: vTotalNovo,
          substituicaoJustificativa: justificativaLimpa,
          substituicaoEm: new Date(),
        },
      });

      await tx.historicoAjusteItem.create({
        data: {
          consolidacaoTecnicaId: cons.id,
          itemTecnicoId: it.id,
          tipoAcao: tipoAcaoEfetivo,
          descricaoAnterior: descAnterior,
          descricaoNova: novaDescricaoLimpa,
          quantidadeAnterior: qtdAnterior,
          quantidadeNova: qtdNova,
          valorUnitAnterior: vUnit,
          valorUnitNovo: vUnit,
          justificativa: justificativaLimpa,
          autorNome,
          autorPerfil: sessao.tipo,
          setorTecnicoId,
        },
      });
    }

    await recompilarItensEtpPreservandoEspecificacoesTx(tx, cons.id);
  });

  revalidarRotasConsolidacao(cons.categoriaId, cons.id);
}


export type ModoValorPadraoEtp = "MEDIA" | "ITEM" | "MANUAL";

/**
 * Mescla/unifica 2 ou mais itens (ItemDfd e/ou ItemTecnico) de uma mesma Consolidação
 * Técnica em uma única descrição padronizada, com justificativa única gravada na timeline
 * de cada item afetado.
 *
 * Regra financeira: preserva integralmente `valorUnit` e `valorTotal` de cada DFD original
 * (R$ 0,00 de impacto nas cotas das unidades). O valor unitário padrão escolhido pelo
 * Setor Técnico (média ponderada, valor de um item ou valor atribuído manualmente) é
 * registrado na timeline e aplicado exclusivamente para fins de ETP (ItemEtp).
 */
export async function mesclarItensConsolidacaoEmLoteAction(input: {
  consolidacaoId: string;
  itens: Array<{ origem: "dfd" | "tecnico"; id: string }>;
  descricaoFinal: string;
  modoValorEtp: ModoValorPadraoEtp;
  valorUnitarioEtp?: number | null;
  justificativa: string;
}) {
  const { sessao, cons, autorNome, setorTecnicoId } = await exigirPermissaoAjusteConsolidacao(
    input.consolidacaoId,
  );

  const descricaoFinalLimpa = input.descricaoFinal.trim();
  const justificativaLimpa = input.justificativa.trim();
  if (descricaoFinalLimpa.length < 3) {
    throw new Error("Informe uma descrição final válida para o item unificado (mínimo 3 caracteres).");
  }
  if (justificativaLimpa.length < 5) {
    throw new Error("Informe a justificativa técnica da mesclagem (mínimo 5 caracteres).");
  }

  const dfdIds = [...new Set(input.itens.filter((i) => i.origem === "dfd").map((i) => i.id))];
  const tecIds = [...new Set(input.itens.filter((i) => i.origem === "tecnico").map((i) => i.id))];
  if (dfdIds.length + tecIds.length < 2) {
    throw new Error("Selecione ao menos 2 itens para realizar a mesclagem.");
  }

  if (
    (input.modoValorEtp === "ITEM" || input.modoValorEtp === "MANUAL") &&
    (input.valorUnitarioEtp == null ||
      Number.isNaN(Number(input.valorUnitarioEtp)) ||
      Number(input.valorUnitarioEtp) <= 0)
  ) {
    throw new Error("Informe um valor unitário padrão válido (maior que zero) para fins de ETP.");
  }

  const agora = new Date();

  const resumo = await prisma.$transaction(
    async (tx) => {
      const [itensDfd, itensTec] = await Promise.all([
        dfdIds.length > 0
          ? tx.itemDfd.findMany({
              where: {
                id: { in: dfdIds },
                consolidacaoTecnicaId: cons.id,
                excluidoTecnicamente: false,
              },
            })
          : Promise.resolve([]),
        tecIds.length > 0
          ? tx.itemTecnico.findMany({
              where: {
                id: { in: tecIds },
                consolidacaoTecnicaId: cons.id,
                excluidoTecnicamente: false,
              },
            })
          : Promise.resolve([]),
      ]);

      if (itensDfd.length + itensTec.length < 2) {
        throw new Error(
          "Os itens selecionados não foram encontrados ativos nesta demanda. Atualize a página e tente novamente.",
        );
      }

      // Calcula média ponderada real sobre os itens selecionados (preservando DFDs)
      let somaQtd = 0;
      let somaTotal = 0;
      for (const it of itensDfd) {
        somaQtd += it.quantidade != null ? Number(it.quantidade) : 1;
        somaTotal += Number(it.valorTotal || 0);
      }
      for (const it of itensTec) {
        somaQtd += Number(it.quantidade);
        somaTotal += Number(it.valorTotal || 0);
      }
      const mediaPonderada = somaQtd > 0 ? Number((somaTotal / somaQtd).toFixed(2)) : 0;

      const valorEtpEfetivo =
        input.modoValorEtp === "MEDIA"
          ? mediaPonderada
          : Number(Number(input.valorUnitarioEtp).toFixed(2));

      const descCriterioValor =
        input.modoValorEtp === "MEDIA"
          ? `Média ponderada dos DFDs (${brl(valorEtpEfetivo)})`
          : input.modoValorEtp === "ITEM"
            ? `Valor de item selecionado (${brl(valorEtpEfetivo)})`
            : `Valor atribuído manualmente (${brl(valorEtpEfetivo)})`;

      const justificativaCompleta = `${justificativaLimpa} [Valor padrão p/ ETP: ${descCriterioValor}; valores originais dos DFDs preservados]`;

      const destNorm = descricaoFinalLimpa.toLowerCase().replace(/\s+/g, " ");
      const aliasesOrigemParaDestino = new Map<string, string>();
      const historicosCriar: Array<{
        consolidacaoTecnicaId: string;
        itemDfdId?: string;
        itemTecnicoId?: string;
        tipoAcao: string;
        descricaoAnterior: string;
        descricaoNova: string;
        quantidadeAnterior: number;
        quantidadeNova: number;
        valorUnitAnterior: number | null;
        valorUnitNovo: number;
        justificativa: string;
        autorNome: string;
        autorPerfil: string;
        setorTecnicoId: string;
        createdAt: Date;
      }> = [];

      // Atualiza ItemDfd preservando 100% valorUnit e valorTotal originais
      await Promise.all(
        itensDfd.map((it) => {
          const descAnterior = (it.itemCatalogoNome ?? it.itemNomeLivre ?? "(sem nome)").trim();
          aliasesOrigemParaDestino.set(descAnterior.toLowerCase().replace(/\s+/g, " "), destNorm);
          const qtd = it.quantidade != null ? Number(it.quantidade) : 1;
          const vUnitOrig = it.valorUnit != null ? Number(it.valorUnit) : null;

          historicosCriar.push({
            consolidacaoTecnicaId: cons.id,
            itemDfdId: it.id,
            tipoAcao: "UNIFICACAO_ITEM",
            descricaoAnterior: descAnterior,
            descricaoNova: descricaoFinalLimpa,
            quantidadeAnterior: qtd,
            quantidadeNova: qtd,
            valorUnitAnterior: vUnitOrig,
            valorUnitNovo: valorEtpEfetivo,
            justificativa: justificativaCompleta,
            autorNome,
            autorPerfil: sessao.tipo,
            setorTecnicoId,
            createdAt: agora,
          });

          return tx.itemDfd.update({
            where: { id: it.id },
            data: {
              ...(it.itemSubstituidoNome
                ? {}
                : {
                    itemSubstituidoNome: descAnterior,
                    itemSubstituidoValorUnit: it.valorUnit,
                    itemSubstituidoTipoBem: it.tipoBem,
                  }),
              ...(it.itemCatalogoNome != null
                ? { itemCatalogoNome: descricaoFinalLimpa, itemNomeLivre: null }
                : { itemNomeLivre: descricaoFinalLimpa }),
              substituicaoJustificativa: justificativaCompleta,
              substituicaoPorId: setorTecnicoId,
              substituicaoEm: agora,
            },
          });
        }),
      );

      // Atualiza ItemTecnico preservando 100% valorUnit e valorTotal originais
      await Promise.all(
        itensTec.map((it) => {
          const descAnterior = it.item.trim();
          aliasesOrigemParaDestino.set(descAnterior.toLowerCase().replace(/\s+/g, " "), destNorm);
          const qtd = Number(it.quantidade);
          const vUnitOrig = Number(it.valorUnit);

          historicosCriar.push({
            consolidacaoTecnicaId: cons.id,
            itemTecnicoId: it.id,
            tipoAcao: "UNIFICACAO_ITEM",
            descricaoAnterior: descAnterior,
            descricaoNova: descricaoFinalLimpa,
            quantidadeAnterior: qtd,
            quantidadeNova: qtd,
            valorUnitAnterior: vUnitOrig,
            valorUnitNovo: valorEtpEfetivo,
            justificativa: justificativaCompleta,
            autorNome,
            autorPerfil: sessao.tipo,
            setorTecnicoId,
            createdAt: agora,
          });

          return tx.itemTecnico.update({
            where: { id: it.id },
            data: {
              ...(it.itemSubstituidoNome
                ? {}
                : {
                    itemSubstituidoNome: descAnterior,
                    itemSubstituidoValorUnit: it.valorUnit,
                    itemSubstituidoTipoBem: it.tipoBem,
                  }),
              item: descricaoFinalLimpa,
              substituicaoJustificativa: justificativaCompleta,
              substituicaoEm: agora,
            },
          });
        }),
      );

      if (historicosCriar.length > 0) {
        await tx.historicoAjusteItem.createMany({ data: historicosCriar });
      }

      const overrideValorUnitEtp = new Map<
        string,
        { valorUnit: number; notaObservacao: string } | null
      >();
      if (input.modoValorEtp === "MEDIA") {
        overrideValorUnitEtp.set(destNorm, null);
      } else {
        const notaObservacao = `${PREFIXO_OBSERVACAO_VALOR_ETP} ${brl(valorEtpEfetivo)} — ${
          input.modoValorEtp === "ITEM" ? "valor de item selecionado" : "valor atribuído manualmente"
        }; DFDs originais preservados]`;
        overrideValorUnitEtp.set(destNorm, {
          valorUnit: valorEtpEfetivo,
          notaObservacao,
        });
      }

      await recompilarItensEtpPreservandoEspecificacoesTx(tx, cons.id, {
        inicializarSeVazio: input.modoValorEtp !== "MEDIA",
        aliasesOrigemParaDestino,
        overrideValorUnitEtp,
      });

      return {
        totalItensMesclados: itensDfd.length + itensTec.length,
        descricaoFinal: descricaoFinalLimpa,
        valorUnitarioEtp: valorEtpEfetivo,
      };
    },
    { maxWait: 15000, timeout: 30000 },
  );

  revalidarRotasConsolidacao(cons.categoriaId, cons.id);
  return resumo;
}

/**
 * Retira/exclui tecnicamente um item da consolidação (soft-delete),
 * exigindo justificativa obrigatória e registrando o evento na timeline.
 * O DFD original da unidade permanece preservado para auditoria.
 */
export async function excluirItemTecnicoConsolidacaoAction(input: {
  consolidacaoId: string;
  origem: "dfd" | "tecnico";
  itemId: string;
  justificativa: string;
}) {
  const { sessao, cons, autorNome, setorTecnicoId } = await exigirPermissaoAjusteConsolidacao(
    input.consolidacaoId,
  );
  const justificativaLimpa = input.justificativa.trim();
  if (justificativaLimpa.length < 8) {
    throw new Error(
      "A exclusão de um item exige justificativa técnica detalhada (mínimo 8 caracteres).",
    );
  }

  await prisma.$transaction(async (tx) => {
    if (input.origem === "dfd") {
      const it = await tx.itemDfd.findUnique({ where: { id: input.itemId } });
      if (!it || it.consolidacaoTecnicaId !== cons.id) {
        throw new Error("Item de DFD não encontrado nesta demanda consolidada.");
      }
      if (it.excluidoTecnicamente) {
        throw new Error("Este item já foi retirado tecnicamente.");
      }
      const desc = it.itemCatalogoNome ?? it.itemNomeLivre ?? "(sem nome)";
      await tx.itemDfd.update({
        where: { id: it.id },
        data: {
          excluidoTecnicamente: true,
          exclusaoTecnicaJustificativa: justificativaLimpa,
          exclusaoTecnicaEm: new Date(),
          exclusaoTecnicaPorId: setorTecnicoId,
        },
      });
      await tx.historicoAjusteItem.create({
        data: {
          consolidacaoTecnicaId: cons.id,
          itemDfdId: it.id,
          tipoAcao: "EXCLUSAO_TECNICA",
          descricaoAnterior: desc,
          quantidadeAnterior: it.quantidade != null ? Number(it.quantidade) : 1,
          valorUnitAnterior: it.valorUnit != null ? Number(it.valorUnit) : null,
          justificativa: justificativaLimpa,
          autorNome,
          autorPerfil: sessao.tipo,
          setorTecnicoId,
        },
      });
    } else {
      const it = await tx.itemTecnico.findUnique({ where: { id: input.itemId } });
      if (!it || it.consolidacaoTecnicaId !== cons.id) {
        throw new Error("Item técnico não encontrado nesta demanda consolidada.");
      }
      if (it.excluidoTecnicamente) {
        throw new Error("Este item já foi retirado tecnicamente.");
      }
      await tx.itemTecnico.update({
        where: { id: it.id },
        data: {
          excluidoTecnicamente: true,
          exclusaoTecnicaJustificativa: justificativaLimpa,
          exclusaoTecnicaEm: new Date(),
        },
      });
      await tx.historicoAjusteItem.create({
        data: {
          consolidacaoTecnicaId: cons.id,
          itemTecnicoId: it.id,
          tipoAcao: "EXCLUSAO_TECNICA",
          descricaoAnterior: it.item,
          quantidadeAnterior: Number(it.quantidade),
          valorUnitAnterior: Number(it.valorUnit),
          justificativa: justificativaLimpa,
          autorNome,
          autorPerfil: sessao.tipo,
          setorTecnicoId,
        },
      });
    }

    await recompilarItensEtpPreservandoEspecificacoesTx(tx, cons.id);
  });

  revalidarRotasConsolidacao(cons.categoriaId, cons.id);
}


/**
 * Restaura um item previamente retirado tecnicamente, registrando o evento na timeline.
 */
export async function restaurarItemTecnicoConsolidacaoAction(input: {
  consolidacaoId: string;
  origem: "dfd" | "tecnico";
  itemId: string;
  justificativa: string;
}) {
  const { sessao, cons, autorNome, setorTecnicoId } = await exigirPermissaoAjusteConsolidacao(
    input.consolidacaoId,
  );
  const justificativaLimpa = input.justificativa.trim();
  if (justificativaLimpa.length < 5) {
    throw new Error("Informe o motivo da restauração do item (mínimo 5 caracteres).");
  }

  await prisma.$transaction(async (tx) => {
    if (input.origem === "dfd") {
      const it = await tx.itemDfd.findUnique({ where: { id: input.itemId } });
      if (!it || it.consolidacaoTecnicaId !== cons.id) {
        throw new Error("Item de DFD não encontrado nesta demanda consolidada.");
      }
      const desc = it.itemCatalogoNome ?? it.itemNomeLivre ?? "(sem nome)";
      await tx.itemDfd.update({
        where: { id: it.id },
        data: {
          excluidoTecnicamente: false,
        },
      });
      await tx.historicoAjusteItem.create({
        data: {
          consolidacaoTecnicaId: cons.id,
          itemDfdId: it.id,
          tipoAcao: "RESTAURACAO_TECNICA",
          descricaoNova: desc,
          quantidadeNova: it.quantidade != null ? Number(it.quantidade) : 1,
          valorUnitNovo: it.valorUnit != null ? Number(it.valorUnit) : null,
          justificativa: justificativaLimpa,
          autorNome,
          autorPerfil: sessao.tipo,
          setorTecnicoId,
        },
      });
    } else {
      const it = await tx.itemTecnico.findUnique({ where: { id: input.itemId } });
      if (!it || it.consolidacaoTecnicaId !== cons.id) {
        throw new Error("Item técnico não encontrado nesta demanda consolidada.");
      }
      await tx.itemTecnico.update({
        where: { id: it.id },
        data: {
          excluidoTecnicamente: false,
        },
      });
      await tx.historicoAjusteItem.create({
        data: {
          consolidacaoTecnicaId: cons.id,
          itemTecnicoId: it.id,
          tipoAcao: "RESTAURACAO_TECNICA",
          descricaoNova: it.item,
          quantidadeNova: Number(it.quantidade),
          valorUnitNovo: Number(it.valorUnit),
          justificativa: justificativaLimpa,
          autorNome,
          autorPerfil: sessao.tipo,
          setorTecnicoId,
        },
      });
    }

    await recompilarItensEtpPreservandoEspecificacoesTx(tx, cons.id);
  });

  revalidarRotasConsolidacao(cons.categoriaId, cons.id);
}



/**
 * Registra que o Setor Técnico auditou um grupo de alerta de duplicidade e
 * confirmou que NÃO se trata de duplicata — mantém todos os pedidos na
 * licitação, remove o alerta amarelo e grava na timeline de cada item.
 */
export async function validarNaoDuplicidadeGrupoAction(input: {
  consolidacaoId: string;
  itens: Array<{ origem: "dfd" | "tecnico"; id: string }>;
  justificativa: string;
}) {
  const { sessao, cons, autorNome, setorTecnicoId } = await exigirPermissaoAjusteConsolidacao(
    input.consolidacaoId,
  );
  const justificativaLimpa = input.justificativa.trim();
  if (justificativaLimpa.length < 5) {
    throw new Error(
      "Informe uma justificativa (mínimo 5 caracteres) para confirmar que não é duplicata.",
    );
  }
  if (!input.itens || input.itens.length === 0) {
    throw new Error("Nenhum item informado para validação.");
  }

  const agora = new Date();
  await prisma.$transaction(async (tx) => {
    for (const alvo of input.itens) {
      if (alvo.origem === "dfd") {
        const it = await tx.itemDfd.findUnique({ where: { id: alvo.id } });
        if (!it || it.consolidacaoTecnicaId !== cons.id) continue;
        const desc = it.itemCatalogoNome ?? it.itemNomeLivre ?? "(sem nome)";
        await tx.itemDfd.update({
          where: { id: it.id },
          data: {
            duplicidadeValidadaEm: agora,
            duplicidadeValidadaJustificativa: justificativaLimpa,
          },
        });
        await tx.historicoAjusteItem.create({
          data: {
            consolidacaoTecnicaId: cons.id,
            itemDfdId: it.id,
            tipoAcao: "VALIDACAO_NAO_DUPLICIDADE",
            descricaoNova: desc,
            justificativa: justificativaLimpa,
            autorNome,
            autorPerfil: sessao.tipo,
            setorTecnicoId,
          },
        });
      } else {
        const it = await tx.itemTecnico.findUnique({ where: { id: alvo.id } });
        if (!it || it.consolidacaoTecnicaId !== cons.id) continue;
        await tx.itemTecnico.update({
          where: { id: it.id },
          data: {
            duplicidadeValidadaEm: agora,
            duplicidadeValidadaJustificativa: justificativaLimpa,
          },
        });
        await tx.historicoAjusteItem.create({
          data: {
            consolidacaoTecnicaId: cons.id,
            itemTecnicoId: it.id,
            tipoAcao: "VALIDACAO_NAO_DUPLICIDADE",
            descricaoNova: it.item,
            justificativa: justificativaLimpa,
            autorNome,
            autorPerfil: sessao.tipo,
            setorTecnicoId,
          },
        });
      }
    }
  });

  revalidarRotasConsolidacao(cons.categoriaId, cons.id);
}

/**
 * Salva a especificação técnica detalhada de um item compilado na fase de ETP
 * (em ItemEtp.especificacaoCompleta) e, quando marcado (padrão true),
 * retroalimenta automaticamente o campo ItemCatalogo.descricaoTecnica no Catálogo.
 */
export async function salvarEspecificacaoTecnicaItemEtpAction(input: {
  consolidacaoId: string;
  itemEtpId: string;
  especificacaoCompleta: string;
  retroalimentarCatalogo?: boolean;
}) {
  const { cons } = await exigirPermissaoAjusteConsolidacao(input.consolidacaoId);
  const textoLimpo = input.especificacaoCompleta.trim() || null;

  const itemEtp = await prisma.itemEtp.findUnique({
    where: { id: input.itemEtpId },
  });
  if (!itemEtp || itemEtp.consolidacaoTecnicaId !== cons.id) {
    throw new Error("Item do ETP não encontrado nesta demanda.");
  }

  let catalogoAtualizado = false;

  await prisma.$transaction(async (tx) => {
    await tx.itemEtp.update({
      where: { id: itemEtp.id },
      data: { especificacaoCompleta: textoLimpo },
    });

    if (input.retroalimentarCatalogo !== false && textoLimpo) {
      // Tenta localizar primeiro na mesma categoria da consolidação; se não achar, busca pelo nome exato em qualquer categoria ativa
      const itemCat =
        (await tx.itemCatalogo.findFirst({
          where: {
            categoriaId: cons.categoriaId,
            item: { equals: itemEtp.item, mode: "insensitive" },
          },
        })) ??
        (await tx.itemCatalogo.findFirst({
          where: {
            ativo: true,
            item: { equals: itemEtp.item, mode: "insensitive" },
          },
        }));

      if (itemCat) {
        await tx.itemCatalogo.update({
          where: { id: itemCat.id },
          data: { descricaoTecnica: textoLimpo },
        });
        catalogoAtualizado = true;
      }
    }
  });

  revalidarRotasConsolidacao(cons.categoriaId, cons.id);
  revalidatePath("/admin/catalogo");
  return { catalogoAtualizado };
}


/**
 * Ação exclusiva da PROAD (Admin): move um ItemDfd para outra categoria
 * preservando 100% dos atos já realizados pelo Setor Técnico (validações de
 * duplicidade, exclusões justificadas, revisões do DFD, especificações e timeline)
 * e trazendo automaticamente tanto a demanda de origem quanto a de destino (se aberta)
 * para PENDENTE_ENCAMINHAMENTO em /admin/encaminhamento para reencaminhamento seguro.
 */
export async function recategorizarItemAdminAction(input: {
  consolidacaoId: string;
  itemDfdId: string;
  novaCategoriaId: string;
  justificativa: string;
}) {
  const sessao = await exigirSetorTecnico();
  if (sessao.tipo !== "ADMIN") {
    throw new Error("Apenas a PROAD (Admin) pode recategorizar itens entre categorias.");
  }
  const justificativaLimpa = input.justificativa.trim();
  if (justificativaLimpa.length < 5) {
    throw new Error("Informe uma justificativa (mínimo 5 caracteres) para a mudança de categoria.");
  }

  const autorNome = `${sessao.nome || "PROAD"} (Admin)`;

  const resultado = await prisma.$transaction(
    async (tx) => {
      return sincronizarMovimentacaoCategoriaItemTx(tx, {
        itemDfdId: input.itemDfdId,
        novaCategoriaId: input.novaCategoriaId,
        justificativa: justificativaLimpa,
        autorNome,
      });
    },
    { maxWait: 15000, timeout: 30000 },
  );

  revalidatePath("/");
  revalidatePath("/admin/encaminhamento");
  revalidatePath("/admin/pca");
  revalidatePath("/etp-riscos");
  revalidatePath(`/consolidacao/${resultado.categoriaOrigemId}`);
  revalidatePath(`/consolidacao/${resultado.categoriaDestinoId}`);
  if (resultado.consolidacaoOrigemId) {
    revalidatePath(
      `/consolidacao/${resultado.categoriaOrigemId}/dfd/${resultado.consolidacaoOrigemId}`,
    );
    revalidatePath(
      `/consolidacao/${resultado.categoriaOrigemId}/etp/${resultado.consolidacaoOrigemId}`,
    );
  }
  if (resultado.consolidacaoDestinoId) {
    revalidatePath(
      `/consolidacao/${resultado.categoriaDestinoId}/dfd/${resultado.consolidacaoDestinoId}`,
    );
    revalidatePath(
      `/consolidacao/${resultado.categoriaDestinoId}/etp/${resultado.consolidacaoDestinoId}`,
    );
  }

  return resultado;
}
