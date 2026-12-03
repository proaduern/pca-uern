import { prisma } from "@/lib/prisma";
import { obterSessao } from "@/lib/auth";
import {
  extrairCodigosPncpDistintos,
  formatarQuantidade,
  resolverTituloConsolidacao,
} from "@/lib/agrupar-itens-consolidacao";
import type {
  DfdConsolidadoParaPdf,
  ItemConsolidadoPdf,
  DemandaOrigemPdf,
} from "./dfd-consolidado-dados";

export type ResultadoCarregarDfdConsolidadoPdf =
  | { erro: string; status: 401 | 403 | 404 }
  | { dados: DfdConsolidadoParaPdf };

const ROTULOS_PRIORIDADE: Record<string, string> = {
  ALTA: "Alta",
  MEDIA: "Média",
  BAIXA: "Baixa",
};

const JUSTIFICATIVA_PRIORIDADE: Record<string, string> = {
  ALTA: "Prioridade Alta estabelecida pelo Setor Técnico competente diante da criticidade das demandas apresentadas pelas unidades, impacto direto nas atividades acadêmicas e administrativas essenciais da UERN e necessidade de atendimento prioritário no cronograma institucional.",
  MEDIA:
    "Prioridade Média estabelecida pelo Setor Técnico competente para assegurar o funcionamento continuado, regular e programado das unidades demandantes da UERN dentro do exercício financeiro do PCA.",
  BAIXA:
    "Prioridade Baixa estabelecida pelo Setor Técnico competente para demandas complementares ou de aprimoramento gradual, sujeitas à disponibilidade orçamentária e cronograma ordinário.",
};

/**
 * Carrega e autoriza os dados de uma Consolidação Técnica para geração do DFD Consolidado em PDF
 * (com agrupamento quantitativo de itens e Anexo Analítico bebendo da fonte dos DFDs originais).
 */
export async function carregarDfdConsolidadoParaPdf(
  consolidacaoTecnicaId: string,
  opcoes?: { exigirRevisaoSetor?: boolean },
): Promise<ResultadoCarregarDfdConsolidadoPdf> {
  const sessao = await obterSessao();
  if (!sessao) return { erro: "Não autenticado.", status: 401 };

  const consolidacao = await prisma.consolidacaoTecnica.findUnique({
    where: { id: consolidacaoTecnicaId },
    include: {
      categoria: true,
      setorTecnico: { include: { unidade: true } },
      estudoTecnicoPreliminar: true,
      itensDfd: {
        where: { excluidoTecnicamente: false },
        include: {
          categoria: true,
          dfd: { include: { unidade: true, prioridade: true } },
        },
        orderBy: { createdAt: "asc" },
      },
      itensTecnicos: {
        where: { excluidoTecnicamente: false },
        include: { categoria: true },
        orderBy: { createdAt: "asc" },
      },
    },
  });

  if (!consolidacao) {
    return { erro: "Consolidação técnica não encontrada.", status: 404 };
  }

  const autorizado =
    sessao.tipo === "ADMIN" ||
    sessao.tipo === "LICITACOES" ||
    sessao.tipo === "EXECUCAO" ||
    (sessao.tipo === "SETOR_TECNICO" && consolidacao.setorTecnicoId === sessao.id);

  if (!autorizado) {
    return { erro: "Acesso negado a esta consolidação técnica.", status: 403 };
  }

  if (
    opcoes?.exigirRevisaoSetor &&
    sessao.tipo === "SETOR_TECNICO" &&
    !consolidacao.dfdEditadoEm
  ) {
    return {
      erro: "Conclua primeiro a revisão/edição do DFD Consolidado ('Salvar e Concluir Revisão do DFD') antes de gerar o PDF.",
      status: 403,
    };
  }

  // 1. Construir a lista analítica de demandas de origem (Anexo)
  const demandasOrigem: DemandaOrigemPdf[] = [
    ...consolidacao.itensDfd.map((it) => ({
      itemNome: it.itemCatalogoNome ?? it.itemNomeLivre ?? "(sem nome)",
      unidadeDemandante: it.dfd.unidade.nome,
      dfdNumero: String(it.dfd.numero).padStart(4, "0"),
      dfdAno: it.dfd.ano,
      quantidade: it.quantidade != null ? Number(it.quantidade) : null,
      valorUnit: it.valorUnit != null ? Number(it.valorUnit) : null,
      valorTotal: Number(it.valorTotal),
      enquadramento: it.enquadramento,
      justificativaOriginal:
        it.dfd.justificativa || "Justificativa constante no processo originário da unidade.",
      substituido: it.itemSubstituidoNome != null,
      itemOriginalNome: it.itemSubstituidoNome,
      substituicaoJustificativa: it.substituicaoJustificativa,
    })),
    ...consolidacao.itensTecnicos.map((it) => ({
      itemNome: it.item,
      unidadeDemandante: `${consolidacao.setorTecnico.nome} (Inclusão Técnica)`,
      dfdNumero: "TÉC",
      dfdAno: consolidacao.pcaAno,
      quantidade: Number(it.quantidade),
      valorUnit: Number(it.valorUnit),
      valorTotal: Number(it.valorTotal),
      enquadramento: "GERAL",
      justificativaOriginal:
        it.correlacao || "Inclusão técnica para dimensionamento e padronização da contratação.",
      substituido: it.itemSubstituidoNome != null,
      itemOriginalNome: it.itemSubstituidoNome,
      substituicaoJustificativa: it.substituicaoJustificativa,
    })),
  ];

  // 2. Agrupar itens idênticos para a tabela consolidada (Seção 5) com rastreabilidade dos demandantes (Unidade (qtd))
  const mapaConsolidado = new Map<
    string,
    ItemConsolidadoPdf & { porUnidade: Map<string, number> }
  >();

  for (const it of consolidacao.itensDfd) {
    const nome = (it.itemCatalogoNome ?? it.itemNomeLivre ?? "(sem nome)").trim();
    const chave = `${it.enquadramento}|${nome.toLowerCase()}`;
    const qtd = it.quantidade != null ? Number(it.quantidade) : 1;
    const vUnit = it.valorUnit != null ? Number(it.valorUnit) : null;
    const vTotal = Number(it.valorTotal);
    const unid = it.dfd.unidade.nome;

    const existente = mapaConsolidado.get(chave);
    if (existente) {
      existente.quantidadeTotal += qtd;
      existente.valorTotal += vTotal;
      existente.porUnidade.set(unid, (existente.porUnidade.get(unid) ?? 0) + qtd);
      if (existente.valorUnit == null && vUnit != null) {
        existente.valorUnit = vUnit;
      }
    } else {
      const porUnidade = new Map<string, number>([[unid, qtd]]);
      mapaConsolidado.set(chave, {
        enquadramento: it.enquadramento,
        nome,
        categoriaNome: it.categoria.nome,
        und: "UN",
        valorUnit: vUnit,
        quantidadeTotal: qtd,
        valorTotal: vTotal,
        porUnidade,
      });
    }
  }

  for (const it of consolidacao.itensTecnicos) {
    const nome = it.item.trim();
    const chave = `GERAL|${nome.toLowerCase()}`;
    const qtd = Number(it.quantidade);
    const vUnit = Number(it.valorUnit);
    const vTotal = Number(it.valorTotal);
    const unid = `${consolidacao.setorTecnico.nome} (Téc.)`;

    const existente = mapaConsolidado.get(chave);
    if (existente) {
      existente.quantidadeTotal += qtd;
      existente.valorTotal += vTotal;
      existente.porUnidade.set(unid, (existente.porUnidade.get(unid) ?? 0) + qtd);
    } else {
      const porUnidade = new Map<string, number>([[unid, qtd]]);
      mapaConsolidado.set(chave, {
        enquadramento: "GERAL",
        nome,
        categoriaNome: it.categoria.nome,
        und: "UN",
        valorUnit: vUnit,
        quantidadeTotal: qtd,
        valorTotal: vTotal,
        porUnidade,
      });
    }
  }

  const itensConsolidados: ItemConsolidadoPdf[] = [...mapaConsolidado.values()].map(
    ({ porUnidade, ...rest }) => ({
      ...rest,
      demandantesTexto: [...porUnidade.entries()]
        .sort((a, b) => a[0].localeCompare(b[0], "pt-BR"))
        .map(([u, q]) => `${u} (${formatarQuantidade(q)})`)
        .join(", "),
    }),
  );
  const totalEstimadoGeral = itensConsolidados.reduce((acc, it) => acc + it.valorTotal, 0);

  const unidadeVinculada = consolidacao.setorTecnico.unidade;
  const etp = consolidacao.estudoTecnicoPreliminar;

  const tituloObjeto = resolverTituloConsolidacao({
    tituloObjeto: consolidacao.tituloObjeto,
    categoriaNome: consolidacao.categoria.nome,
    consolidarPorObjeto: consolidacao.categoria.consolidarPorObjeto,
    itensDfd: consolidacao.itensDfd,
  });
  const codigosPncp = extrairCodigosPncpDistintos({
    codigosPncp: consolidacao.codigosPncp,
    codigoPca: consolidacao.codigoPca,
    itensCodigos: consolidacao.itensDfd.map((i) => i.codigoPncpReferencia),
    fallbackCategoria: consolidacao.categoria.consolidarPorObjeto
      ? null
      : consolidacao.categoria.codigoPcaPadrao,
  });

  const responsavelNome =
    consolidacao.dfdResponsavelNome?.trim() ||
    etp?.responsavelNome ||
    unidadeVinculada?.responsavelNome ||
    `Responsável Técnico — ${consolidacao.setorTecnico.nome}`;
  const responsavelMatricula =
    consolidacao.dfdResponsavelMatricula?.trim() ||
    etp?.responsavelMatricula ||
    unidadeVinculada?.responsavelMatricula ||
    "—";
  const responsavelEmail =
    consolidacao.dfdResponsavelEmail?.trim() ||
    consolidacao.setorTecnico.email ||
    unidadeVinculada?.email ||
    "proad@uern.br";
  const responsavelTelefone =
    consolidacao.dfdResponsavelTelefone?.trim() || unidadeVinculada?.responsavelTelefone || "—";

  const unidadesParticipantes = [
    ...new Set(consolidacao.itensDfd.map((i) => i.dfd.unidade.nome)),
  ];

  const descricaoSumaria =
    consolidacao.dfdDescricaoSumaria?.trim() ||
    `Consolidação institucional das demandas de "${tituloObjeto}", reunindo ${demandasOrigem.length} solicitação(ões) originárias de ${
      unidadesParticipantes.length || 1
    } unidade(s) demandante(s) da Fundação Universidade do Estado do Rio Grande do Norte (FUERN) para o Plano de Contratações Anual (PCA ${consolidacao.pcaAno}).`;

  const tipificacao =
    consolidacao.dfdTipificacao?.trim() ||
    `Consolidação Institucional de Demandas (${
      consolidacao.categoria.tipo === "MATERIAL" ? "Aquisição de Materiais / Bens" : "Prestação de Serviços"
    })`;

  const prioridadeJustificativa =
    consolidacao.dfdPrioridadeJustificativa?.trim() ||
    JUSTIFICATIVA_PRIORIDADE[consolidacao.prioridade] ||
    "Prioridade técnica definida pelo Setor Técnico consolidador.";

  const justificativaConsolidacao =
    consolidacao.dfdJustificativa?.trim() ||
    etp?.necessidadeContratacao ||
    `A consolidação centralizada das demandas de "${tituloObjeto}" pelo Setor Técnico (${consolidacao.setorTecnico.nome}) visa assegurar padronização técnica, ganho de economia de escala, racionalização administrativa e eficiência nos procedimentos licitatórios da UERN, em estrita observância ao art. 12 e art. 18 da Lei Federal nº 14.133/2021. As justificativas individuais de cada unidade demandante encontram-se integralmente detalhadas no Anexo Analítico deste documento.`;

  return {
    dados: {
      id: consolidacao.id,
      processoSEI: consolidacao.processoSEI,
      numeroConsolidacao: `${consolidacao.processoSEI} (PCA ${consolidacao.pcaAno})`,
      pcaAno: consolidacao.pcaAno,
      setorTecnicoNome: consolidacao.setorTecnico.nome,
      categoriaNome: consolidacao.categoria.nome,
      tituloObjeto,
      codigosPncp,
      observacoesTecnicas: consolidacao.dfdObservacoes,
      tipoContratacao: consolidacao.tipoContratacao,
      responsavelNome,
      responsavelMatricula,
      responsavelEmail,
      responsavelTelefone,
      descricaoSumaria,
      tipificacao,
      prioridadeNivel: consolidacao.prioridade,
      prioridadeRotulo: ROTULOS_PRIORIDADE[consolidacao.prioridade] ?? consolidacao.prioridade,
      prioridadeJustificativa,
      justificativaConsolidacao,
      dataEntregaConsolidada: consolidacao.dataEsperadaConclusao,
      dataEmissao: consolidacao.dfdEditadoEm ?? consolidacao.createdAt,
      itensConsolidados,
      totalEstimadoGeral,
      demandasOrigem,
    },
  };
}
