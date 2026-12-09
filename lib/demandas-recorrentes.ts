import { prisma } from "@/lib/prisma";
import type {
  Enquadramento,
  ModoReplicacaoRecorrente,
  TipoBem,
  TipoDemanda,
  TipoItemDfd,
} from "@prisma/client";
import {
  ANO_MINIMO_GERACAO_RECORRENTES,
  ajustarDataParaAno,
  filtrarItensReplicaveisPorCategoria,
  podeGerarRecorrentesNoPca,
  validarEnvioDfdRecorrente,
  verificarConflitoVisibilidadeRecorrente,
  type ItemOrigemReplicavel,
} from "./demandas-recorrentes-regras";

export {
  ANO_MINIMO_GERACAO_RECORRENTES,
  ajustarDataParaAno,
  filtrarItensReplicaveisPorCategoria,
  podeGerarRecorrentesNoPca,
  validarEnvioDfdRecorrente,
  verificarConflitoVisibilidadeRecorrente,
  type ItemOrigemReplicavel,
};

export interface ResultadoGeracaoRecorrentes {
  ano: number;
  criados: number;
  jaExistentes: number;
  modelosAtivos: number;
  detalhes: {
    unidadeNome: string;
    titulo: string;
    numeroDfd: number;
    qtdItens: number;
  }[];
}

/**
 * Gera em modo RASCUNHO todos os DFDs correspondentes às Demandas Recorrentes
 * ativas para o PCA informado (`ano >= 2028`), de forma estritamente idempotente:
 * nunca duplica um modelo que já possui DFD gerado naquele ano.
 */
export async function gerarRascunhosRecorrentesParaPca(
  ano: number,
  criadoPorId: string,
): Promise<ResultadoGeracaoRecorrentes> {
  const pca = await prisma.pca.findUnique({ where: { ano } });
  if (!pca) {
    throw new Error(`PCA ${ano} não encontrado.`);
  }
  const checagem = podeGerarRecorrentesNoPca(pca);
  if (!checagem.permitido) {
    throw new Error(checagem.motivo);
  }

  const [modelosAtivos, dfdsJaGerados, prioridadePadrao, tipificacaoPadrao] =
    await Promise.all([
      prisma.demandaRecorrente.findMany({
        where: { ativo: true },
        include: {
          categoria: true,
          unidade: { select: { id: true, nome: true, ativa: true } },
        },
        orderBy: [{ unidade: { nome: "asc" } }, { ordem: "asc" }, { titulo: "asc" }],
      }),
      prisma.dfd.findMany({
        where: { ano, demandaRecorrenteId: { not: null } },
        select: { demandaRecorrenteId: true },
      }),
      prisma.prioridade.findFirst({ orderBy: { nivel: "asc" } }),
      prisma.tipificacao.findFirst({
        where: { nome: { contains: "rotina", mode: "insensitive" } },
      }).then((t) => t ?? prisma.tipificacao.findFirst({ orderBy: { nome: "asc" } })),
    ]);

  if (!prioridadePadrao) {
    throw new Error(
      "Nenhuma prioridade cadastrada no sistema. Cadastre ao menos uma prioridade antes de gerar rascunhos recorrentes.",
    );
  }

  const jaExistentesSet = new Set(
    dfdsJaGerados
      .map((d) => d.demandaRecorrenteId)
      .filter((id): id is string => Boolean(id)),
  );

  const modelosPendentes = modelosAtivos.filter(
    (m) => m.unidade.ativa && !jaExistentesSet.has(m.id),
  );

  if (modelosPendentes.length === 0) {
    return {
      ano,
      criados: 0,
      jaExistentes: jaExistentesSet.size,
      modelosAtivos: modelosAtivos.length,
      detalhes: [],
    };
  }

  // Carrega DFDs de origem em lote (para replicar justificativa, tipificação, prioridade e itens)
  const origemIds = Array.from(
    new Set(
      modelosPendentes
        .map((m) => m.origemDfdId)
        .filter((id): id is string => Boolean(id)),
    ),
  );
  const origensList =
    origemIds.length > 0
      ? await prisma.dfd.findMany({
          where: { id: { in: origemIds } },
          include: {
            itens: {
              orderBy: { createdAt: "asc" },
            },
          },
        })
      : [];
  const origemMap = new Map(origensList.map((d) => [d.id, d]));

  // Agrupa por unidade para alocar números sequenciais com lock por unidade
  const porUnidade = new Map<string, typeof modelosPendentes>();
  for (const m of modelosPendentes) {
    const arr = porUnidade.get(m.unidadeId) ?? [];
    arr.push(m);
    porUnidade.set(m.unidadeId, arr);
  }

  const detalhes: ResultadoGeracaoRecorrentes["detalhes"] = [];

  for (const [unidadeId, modelosUnidade] of porUnidade.entries()) {
    await prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Unidade" WHERE id = ${unidadeId} FOR UPDATE`;
        const ultimo = await tx.dfd.findFirst({
          where: { unidadeId, ano },
          orderBy: { numero: "desc" },
          select: { numero: true },
        });
        let proxNumero = (ultimo?.numero ?? 0) + 1;

        for (const modelo of modelosUnidade) {
          // Verificação dupla dentro da transação contra corrida concorrente
          const existente = await tx.dfd.findFirst({
            where: { ano, demandaRecorrenteId: modelo.id },
            select: { id: true },
          });
          if (existente) continue;

          const origem = modelo.origemDfdId
            ? origemMap.get(modelo.origemDfdId) ?? null
            : null;

          const temVinculoSgc = Boolean(modelo.sgcContratoId || modelo.sgcRascunhoId);
          const atingiuLimiteDecenalSgc =
            temVinculoSgc && modelo.sgcAnosVigencia != null && modelo.sgcAnosVigencia >= 10;

          const tipoDemanda: TipoDemanda = atingiuLimiteDecenalSgc
            ? "NOVA"
            : (modelo.tipoDemanda ?? origem?.tipoDemanda ?? "RENOVACAO");

          const notaSgc = temVinculoSgc
            ? ` [Vínculo SGC: Contrato ${modelo.sgcNumeroContrato || "S/N"}${
                modelo.sgcProcessoSei ? ` · SEI ${modelo.sgcProcessoSei}` : ""
              }${modelo.sgcFornecedorNome ? ` · ${modelo.sgcFornecedorNome}` : ""}${
                modelo.sgcVigenciaFim
                  ? ` · Vigência até ${new Date(modelo.sgcVigenciaFim).toLocaleDateString("pt-BR")}`
                  : ""
              }${atingiuLimiteDecenalSgc ? " · Limite decenal (10 anos) atingido: abrir nova licitação" : ""}]`
            : "";

          const justificativaBaseOuOrigem =
            modelo.justificativaBase?.trim() || origem?.justificativa?.trim();
          const justificativa = justificativaBaseOuOrigem
            ? `${justificativaBaseOuOrigem}${notaSgc}`
            : `Demanda recorrente de competência técnica (${modelo.titulo}) — revisar e atualizar justificativa, quantidades e valores estimados para o exercício de ${ano}.${notaSgc}`;

          const tipificacaoId = origem?.tipificacaoId ?? tipificacaoPadrao?.id ?? null;
          const prioridadeId = origem?.prioridadeId ?? prioridadePadrao.id;

          const dataReferenciaSgc = temVinculoSgc ? modelo.sgcVigenciaFim : null;
          const dataBase =
            tipoDemanda === "RENOVACAO"
              ? ajustarDataParaAno(
                  dataReferenciaSgc ?? origem?.dataRenovacao ?? origem?.dataEntrega,
                  ano,
                  tipoDemanda,
                )
              : ajustarDataParaAno(
                  dataReferenciaSgc ?? origem?.dataEntrega ?? origem?.dataRenovacao,
                  ano,
                  tipoDemanda,
                );

          const tipoItemCategoria: TipoItemDfd =
            modelo.categoria.tipo === "MATERIAL" ? "MATERIAL" : "SERVICO";

          // Monta os itens iniciais do rascunho
          type ItemCreatePayload = {
            tipo: TipoItemDfd;
            enquadramento: Enquadramento;
            categoriaId: string;
            itemCatalogoNome: string | null;
            itemNomeLivre: string | null;
            tipoBem: TipoBem | null;
            quantidade: number | null;
            valorUnit: number | null;
            valorTotal: number;
            correlacao: string;
          };

          const itensParaCriar: ItemCreatePayload[] = [];

          if (modelo.modoReplicacao === "COPIAR_ITENS_DFD" && origem) {
            const filtrados = filtrarItensReplicaveisPorCategoria(
              origem.itens,
              modelo.categoriaId,
            );
            for (const it of filtrados) {
              itensParaCriar.push({
                tipo: it.tipo,
                enquadramento: it.enquadramento,
                categoriaId: modelo.categoriaId,
                itemCatalogoNome: it.itemCatalogoNome,
                itemNomeLivre: it.itemNomeLivre,
                tipoBem: it.tipoBem,
                quantidade: it.quantidade != null ? Number(it.quantidade) : null,
                valorUnit: it.valorUnit != null ? Number(it.valorUnit) : null,
                valorTotal: Number(it.valorTotal),
                correlacao:
                  it.correlacao?.trim() ||
                  "Demanda recorrente institucional — conferir na revisão",
              });
            }
          }

          // Modo OBJETO_VALOR (ou fallback se COPIAR_ITENS_DFD não achou itens na origem)
          if (itensParaCriar.length === 0) {
            const itemOrigemRef = origem
              ? filtrarItensReplicaveisPorCategoria(origem.itens, modelo.categoriaId)[0] ??
                origem.itens[0] ??
                null
              : null;

            const valorSgcAnual =
              temVinculoSgc &&
              modelo.sgcValorAnualizado != null &&
              Number(modelo.sgcValorAnualizado) > 0
                ? Number(modelo.sgcValorAnualizado)
                : null;

            const valorRef =
              valorSgcAnual != null
                ? valorSgcAnual
                : modelo.valorReferencia != null
                  ? Number(modelo.valorReferencia)
                  : itemOrigemRef
                    ? Number(itemOrigemRef.valorTotal)
                    : 0;

            const usaModoValor =
              modelo.categoria.tipo === "SERVICO" &&
              modelo.categoria.modoServico === "VALOR";
            const usaCatalogo =
              (modelo.categoria.tipo === "MATERIAL" && !modelo.categoria.semItem) ||
              (modelo.categoria.tipo === "SERVICO" &&
                modelo.categoria.modoServico === "ITENS");

            itensParaCriar.push({
              tipo: tipoItemCategoria,
              enquadramento: modelo.enquadramentoPadrao,
              categoriaId: modelo.categoriaId,
              itemCatalogoNome: usaCatalogo
                ? itemOrigemRef?.itemCatalogoNome ?? modelo.titulo
                : null,
              itemNomeLivre: usaCatalogo
                ? null
                : itemOrigemRef?.itemNomeLivre ?? modelo.titulo,
              tipoBem:
                tipoItemCategoria === "MATERIAL"
                  ? itemOrigemRef?.tipoBem ?? modelo.categoria.tipoBemPadrao ?? "CONSUMO"
                  : null,
              quantidade: usaModoValor ? null : 1,
              valorUnit: usaModoValor ? null : valorRef,
              valorTotal: valorRef,
              correlacao:
                itemOrigemRef?.correlacao?.trim() ||
                "Demanda recorrente institucional — conferir na revisão",
            });
          }

          const numeroAtual = proxNumero++;

          await tx.dfd.create({
            data: {
              unidadeId,
              ano,
              numero: numeroAtual,
              descricaoSumaria: modelo.titulo,
              tipificacaoId,
              prioridadeId,
              justificativa,
              tipoDemanda,
              dataRenovacao: tipoDemanda === "RENOVACAO" ? dataBase : null,
              dataEntrega: tipoDemanda !== "RENOVACAO" ? dataBase : null,
              status: "RASCUNHO",
              criadoPorId,
              demandaRecorrenteId: modelo.id,
              geradoAutomaticamente: true,
              revisadoAposGeracao: false,
              itens: {
                create: itensParaCriar,
              },
            },
          });

          detalhes.push({
            unidadeNome: modelo.unidade.nome,
            titulo: modelo.titulo,
            numeroDfd: numeroAtual,
            qtdItens: itensParaCriar.length,
          });
        }
      },
      { timeout: 30000 },
    );
  }

  return {
    ano,
    criados: detalhes.length,
    jaExistentes: jaExistentesSet.size,
    modelosAtivos: modelosAtivos.length,
    detalhes,
  };
}

// ---------------------------------------------------------------------------
// Carga Inicial Conciliada (PCA 2027 -> Modelos Recorrentes para PCA 2028+)
// ---------------------------------------------------------------------------

interface EspecificacaoCargaInicial {
  unidadeDestino: string;
  categoriaNome: string;
  /** Busca o DFD de referência no PCA 2027 (por unidade original e número) */
  origem2027?: { unidadeOriginal: string; numero: number };
  tituloFallback: string;
  modoReplicacao?: ModoReplicacaoRecorrente;
  tipoDemanda?: TipoDemanda;
  ativo?: boolean;
  observacoes?: string;
}

const ESPECIFICACOES_CARGA_INICIAL: EspecificacaoCargaInicial[] = [
  // ── 1. Dir. Administração e Serviços - PROAD (DAS) ──
  { unidadeDestino: "Dir. Administração e Serviços - PROAD", categoriaNome: "Serviço de Vigilância", origem2027: { unidadeOriginal: "Dir. Administração e Serviços - PROAD", numero: 36 }, tituloFallback: "Serviço de Vigilância" },
  { unidadeDestino: "Dir. Administração e Serviços - PROAD", categoriaNome: "Serviços de limpeza, conservação, copeiragem e apoio diversos", origem2027: { unidadeOriginal: "Dir. Administração e Serviços - PROAD", numero: 48 }, tituloFallback: "Serviços de limpeza, conservação, copeiragem e apoio diversos" },
  { unidadeDestino: "Dir. Administração e Serviços - PROAD", categoriaNome: "Manutenção predial", origem2027: { unidadeOriginal: "Dir. Administração e Serviços - PROAD", numero: 33 }, tituloFallback: "Manutenção predial" },
  { unidadeDestino: "Dir. Administração e Serviços - PROAD", categoriaNome: "Contratação do Fornecimento de Energia Elétrica", origem2027: { unidadeOriginal: "Dir. Administração e Serviços - PROAD", numero: 13 }, tituloFallback: "Contratação do Fornecimento de Energia Elétrica (COSERN)" },
  { unidadeDestino: "Dir. Administração e Serviços - PROAD", categoriaNome: "Água potável e serviços de esgoto", origem2027: { unidadeOriginal: "Dir. Administração e Serviços - PROAD", numero: 2 }, tituloFallback: "Água potável e serviços de esgoto (CAERN)" },
  { unidadeDestino: "Dir. Administração e Serviços - PROAD", categoriaNome: "Serviços de publicações - DOE", origem2027: { unidadeOriginal: "Dir. Administração e Serviços - PROAD", numero: 41 }, tituloFallback: "Serviços de publicações oficiais - DOE" },
  { unidadeDestino: "Dir. Administração e Serviços - PROAD", categoriaNome: "Manutenção de Equipamentos Climatização", origem2027: { unidadeOriginal: "Dir. Administração e Serviços - PROAD", numero: 32 }, tituloFallback: "Manutenção de Equipamentos Climatização" },
  { unidadeDestino: "Dir. Administração e Serviços - PROAD", categoriaNome: "Locação de Imóveis - Prédios Administrativos", origem2027: { unidadeOriginal: "Dir. Administração e Serviços - PROAD", numero: 20 }, tituloFallback: "Locação de imóvel para Almoxarifado da UERN - Mossoró" },
  { unidadeDestino: "Dir. Administração e Serviços - PROAD", categoriaNome: "Manutenção de Cadeiras", origem2027: { unidadeOriginal: "Dir. Administração e Serviços - PROAD", numero: 30 }, tituloFallback: "Manutenção de Cadeiras" },
  { unidadeDestino: "Dir. Administração e Serviços - PROAD", categoriaNome: "Dedetização e Descupinização", origem2027: { unidadeOriginal: "Dir. Administração e Serviços - PROAD", numero: 14 }, tituloFallback: "Dedetização e Descupinização" },
  { unidadeDestino: "Dir. Administração e Serviços - PROAD", categoriaNome: "Locação de Imóveis - Prédios Administrativos", origem2027: { unidadeOriginal: "Dir. Administração e Serviços - PROAD", numero: 21 }, tituloFallback: "Locação de imóvel para Assessorias da Reitoria da UERN - Mossoró" },
  { unidadeDestino: "Dir. Administração e Serviços - PROAD", categoriaNome: "Serviço publicação em jornal", origem2027: { unidadeOriginal: "Dir. Administração e Serviços - PROAD", numero: 40 }, tituloFallback: "Serviço de publicação em jornal" },
  { unidadeDestino: "Dir. Administração e Serviços - PROAD", categoriaNome: "Serviços em geral", origem2027: { unidadeOriginal: "Dir. Administração e Serviços - PROAD", numero: 16 }, tituloFallback: "Serviços de fornecimento e entrega de água mineral" },
  { unidadeDestino: "Dir. Administração e Serviços - PROAD", categoriaNome: "Produtos e serviços postais", origem2027: { unidadeOriginal: "Dir. Administração e Serviços - PROAD", numero: 35 }, tituloFallback: "Produtos e serviços postais (Correios)" },
  { unidadeDestino: "Dir. Administração e Serviços - PROAD", categoriaNome: "Serviços de publicações DOU", origem2027: { unidadeOriginal: "Dir. Administração e Serviços - PROAD", numero: 42 }, tituloFallback: "Serviços de publicações oficiais - DOU" },
  { unidadeDestino: "Dir. Administração e Serviços - PROAD", categoriaNome: "Softwares e Licenciamentos - Cessão do Direito de uso de softwares diversos", origem2027: { unidadeOriginal: "Dir. Administração e Serviços - PROAD", numero: 45 }, tituloFallback: "UpToDate" },
  { unidadeDestino: "Dir. Administração e Serviços - PROAD", categoriaNome: "Serviço manutenção de piscina", origem2027: { unidadeOriginal: "Dir. Administração e Serviços - PROAD", numero: 39 }, tituloFallback: "Serviço manutenção de piscina" },
  { unidadeDestino: "Dir. Administração e Serviços - PROAD", categoriaNome: "Biotério - Ração para Roedores", origem2027: { unidadeOriginal: "FACS", numero: 2 }, tituloFallback: "Biotério - Ração para Roedores", observacoes: "Conciliado FACS -> DAS (D6)" },
  { unidadeDestino: "Dir. Administração e Serviços - PROAD", categoriaNome: "Biotério - Maravalha para Roedores", origem2027: { unidadeOriginal: "FACS", numero: 3 }, tituloFallback: "Biotério - Maravalha para Roedores", observacoes: "Conciliado FACS -> DAS (D6)" },
  // Concessões não onerosas (8)
  { unidadeDestino: "Dir. Administração e Serviços - PROAD", categoriaNome: "Concessão não Onerosa de Espaços Físicos", origem2027: { unidadeOriginal: "Dir. Administração e Serviços - PROAD", numero: 5 }, tituloFallback: "Concessão não Onerosa de Espaços Físicos - Lanchonete no campus central - Mossoró" },
  { unidadeDestino: "Dir. Administração e Serviços - PROAD", categoriaNome: "Concessão não Onerosa de Espaços Físicos", origem2027: { unidadeOriginal: "Dir. Administração e Serviços - PROAD", numero: 6 }, tituloFallback: "Concessão não Onerosa de Espaços Físicos - Lanchonete Campus Natal" },
  { unidadeDestino: "Dir. Administração e Serviços - PROAD", categoriaNome: "Concessão não Onerosa de Espaços Físicos", origem2027: { unidadeOriginal: "Dir. Administração e Serviços - PROAD", numero: 7 }, tituloFallback: "Concessão não Onerosa de Espaços Físicos - Reprografia no Campus de Assú" },
  { unidadeDestino: "Dir. Administração e Serviços - PROAD", categoriaNome: "Concessão não Onerosa de Espaços Físicos", origem2027: { unidadeOriginal: "Dir. Administração e Serviços - PROAD", numero: 8 }, tituloFallback: "Concessão não Onerosa de Espaços Físicos - Reprografia no Campus de Patu" },
  { unidadeDestino: "Dir. Administração e Serviços - PROAD", categoriaNome: "Concessão não Onerosa de Espaços Físicos", origem2027: { unidadeOriginal: "Dir. Administração e Serviços - PROAD", numero: 9 }, tituloFallback: "Concessão não Onerosa - Lanchonetes em Mossoró, P. Ferros e Assú" },
  { unidadeDestino: "Dir. Administração e Serviços - PROAD", categoriaNome: "Concessão não Onerosa de Espaços Físicos", origem2027: { unidadeOriginal: "Dir. Administração e Serviços - PROAD", numero: 10 }, tituloFallback: "Concessão não Onerosa de Espaços Físicos - FOOD TRUCK" },
  { unidadeDestino: "Dir. Administração e Serviços - PROAD", categoriaNome: "Concessão não Onerosa de Espaços Físicos", origem2027: { unidadeOriginal: "Dir. Administração e Serviços - PROAD", numero: 11 }, tituloFallback: "Concessão não Onerosa - Reprografia Natal, Mossoró e Caicó" },
  { unidadeDestino: "Dir. Administração e Serviços - PROAD", categoriaNome: "Concessão não Onerosa de Espaços Físicos", origem2027: { unidadeOriginal: "Dir. Administração e Serviços - PROAD", numero: 12 }, tituloFallback: "Concessão não Onerosa de Espaços Físicos - Lanchonete FACS e FAEN" },

  // ── 2. PRAE (13 ativos + 1 opcional pausado) ──
  { unidadeDestino: "PRAE", categoriaNome: "Passagem Terrestre", origem2027: { unidadeOriginal: "PRAE", numero: 13 }, tituloFallback: "Passagem terrestre" },
  { unidadeDestino: "PRAE", categoriaNome: "Locação de Imóveis - Residência Universitária", origem2027: { unidadeOriginal: "Dir. Administração e Serviços - PROAD", numero: 27 }, tituloFallback: "Locação de Imóvel para Residência Universitária Masculina da UERN - Mossoró", observacoes: "Conciliado DAS -> PRAE" },
  { unidadeDestino: "PRAE", categoriaNome: "Locação de Imóveis - Residência Universitária", origem2027: { unidadeOriginal: "Dir. Administração e Serviços - PROAD", numero: 19 }, tituloFallback: "Locação de imóvel para residências universitárias masculina e feminina da UERN - Caicó/RN", observacoes: "Conciliado DAS -> PRAE" },
  { unidadeDestino: "PRAE", categoriaNome: "Locação de Imóveis - Residência Universitária", origem2027: { unidadeOriginal: "Dir. Administração e Serviços - PROAD", numero: 28 }, tituloFallback: "Locação de Imóvel da Residência Universitária Feminina - Natal", observacoes: "Conciliado DAS -> PRAE" },
  { unidadeDestino: "PRAE", categoriaNome: "Locação de Imóveis - Residência Universitária", origem2027: { unidadeOriginal: "Dir. Administração e Serviços - PROAD", numero: 23 }, tituloFallback: "Locação de imóvel para Residência Universitária Masculina da UERN - Natal", observacoes: "Conciliado DAS -> PRAE" },
  { unidadeDestino: "PRAE", categoriaNome: "Locação de Imóveis - Residência Universitária", origem2027: { unidadeOriginal: "Dir. Administração e Serviços - PROAD", numero: 18 }, tituloFallback: "Locação de imóvel para residência universitária feminina da UERN - Mossoró", observacoes: "Conciliado DAS -> PRAE" },
  { unidadeDestino: "PRAE", categoriaNome: "Locação de Imóveis - Residência Universitária", origem2027: { unidadeOriginal: "Dir. Administração e Serviços - PROAD", numero: 24 }, tituloFallback: "Locação de imóvel para residência universitária feminina da UERN - Patu/RN", observacoes: "Conciliado DAS -> PRAE" },
  { unidadeDestino: "PRAE", categoriaNome: "Locação de Imóveis - Residência Universitária", origem2027: { unidadeOriginal: "Dir. Administração e Serviços - PROAD", numero: 22 }, tituloFallback: "Locação de imóvel da Residência Universitária Masculina da UERN - Patu/RN", observacoes: "Conciliado DAS -> PRAE" },
  { unidadeDestino: "PRAE", categoriaNome: "Locação de Imóveis - Residência Universitária", origem2027: { unidadeOriginal: "Dir. Administração e Serviços - PROAD", numero: 25 }, tituloFallback: "Locação de Imóvel para Residência Universitária Feminina - Assú/RN", observacoes: "Conciliado DAS -> PRAE" },
  { unidadeDestino: "PRAE", categoriaNome: "Locação de Imóveis - Residência Universitária", origem2027: { unidadeOriginal: "Dir. Administração e Serviços - PROAD", numero: 26 }, tituloFallback: "Locação de Imóvel para Residência Universitária Masculina - Assú/RN", observacoes: "Conciliado DAS -> PRAE" },
  { unidadeDestino: "PRAE", categoriaNome: "Gás de Cozinha", origem2027: { unidadeOriginal: "Dir. Administração e Serviços - PROAD", numero: 15 }, tituloFallback: "Gás de Cozinha — PRAE", observacoes: "Conciliado DAS -> PRAE" },
  { unidadeDestino: "PRAE", categoriaNome: "Serviços de seguro de vida para discentes em atividades práticas", origem2027: { unidadeOriginal: "Dir. Administração e Serviços - PROAD", numero: 43 }, tituloFallback: "Seguro de vida para discentes em atividades práticas", observacoes: "Conciliado DAS -> PRAE" },
  { unidadeDestino: "PRAE", categoriaNome: "Serviços de seguro de vida para discentes em estágios", origem2027: { unidadeOriginal: "Dir. Administração e Serviços - PROAD", numero: 44 }, tituloFallback: "Seguro de vida para discentes em estágios", observacoes: "Conciliado DAS -> PRAE" },
  { unidadeDestino: "PRAE", categoriaNome: "Nutricionista", origem2027: { unidadeOriginal: "PRAE", numero: 7 }, tituloFallback: "Nutricionista — PRAE", ativo: false, observacoes: "Cadastrado pausado (opcional) — ative se desejar gerar em 2028" },

  // ── 3. STI (15 ativos) ──
  { unidadeDestino: "STI", categoriaNome: "Serviços de TI", origem2027: { unidadeOriginal: "STI", numero: 7 }, tituloFallback: "Serviços de manutenção e instalação no modelo \"on demand\" para Redes e Internet - STI" },
  { unidadeDestino: "STI", categoriaNome: "Softwares e Licenciamentos - Cessão do Direito de uso de softwares diversos", origem2027: { unidadeOriginal: "STI", numero: 8 }, tituloFallback: "Google Workspace for Education Plus" },
  { unidadeDestino: "STI", categoriaNome: "Outsourcing de impressão", origem2027: { unidadeOriginal: "STI", numero: 2 }, tituloFallback: "Outsourcing de impressão (Locação de Impressoras)" },
  { unidadeDestino: "STI", categoriaNome: "Softwares e Licenciamentos - Cessão do Direito de uso de softwares diversos", origem2027: { unidadeOriginal: "STI", numero: 6 }, tituloFallback: "Sistemas SIG-UFRN: SIGAA, SIPAC, SIGRH e orbitais" },
  { unidadeDestino: "STI", categoriaNome: "Serviços de TI", origem2027: { unidadeOriginal: "STI", numero: 12 }, tituloFallback: "Desenvolvimento de sistemas e aplicações web no formato \"on demand\"" },
  { unidadeDestino: "STI", categoriaNome: "Serviços de TI", origem2027: { unidadeOriginal: "STI", numero: 14 }, tituloFallback: "Serviço VOIP (Telefonia)" },
  { unidadeDestino: "STI", categoriaNome: "Serviços de TI", origem2027: { unidadeOriginal: "Dir. Administração e Serviços - PROAD", numero: 46 }, tituloFallback: "Link dedicado de Internet (Redundância em Mossoró e CAMPI)", observacoes: "Conciliado DAS -> STI" },
  { unidadeDestino: "STI", categoriaNome: "Serviços de TI", origem2027: { unidadeOriginal: "STI", numero: 11 }, tituloFallback: "Manutenção em equipamentos de informática (TIC) no formato \"on demand\"" },
  { unidadeDestino: "STI", categoriaNome: "Serviços de TI", origem2027: { unidadeOriginal: "STI", numero: 15 }, tituloFallback: "Emissão de Diplomas Digitais via sistema RNP" },
  { unidadeDestino: "STI", categoriaNome: "Serviço de telefonia Móvel", origem2027: { unidadeOriginal: "STI", numero: 5 }, tituloFallback: "Telefonia Móvel" },
  { unidadeDestino: "STI", categoriaNome: "Serviços de TI", origem2027: { unidadeOriginal: "STI", numero: 9 }, tituloFallback: "Link dedicado de Internet - STI" },
  { unidadeDestino: "STI", categoriaNome: "Serviços de TI", origem2027: { unidadeOriginal: "STI", numero: 10 }, tituloFallback: "Hospedagem de servidor DNS - serviço de infraestrutura em nuvem - STI" },
  { unidadeDestino: "STI", categoriaNome: "Softwares e Licenciamentos - Cessão do Direito de uso de softwares diversos", origem2027: { unidadeOriginal: "STI", numero: 13 }, tituloFallback: "Adesão ao Sistema da Rede Nacional de Ensino e Pesquisa – RNP" },
  { unidadeDestino: "STI", categoriaNome: "Serviços de TI", origem2027: { unidadeOriginal: "Dir. Administração e Serviços - PROAD", numero: 47 }, tituloFallback: "Gestão, transmissão e guarda de dados para atender aos programas e-SOCIAL, EFD Reinf e DCTFweb", observacoes: "Conciliado DAS -> STI" },
  { unidadeDestino: "STI", categoriaNome: "Serviço de Digitalização de acervo", origem2027: { unidadeOriginal: "STI", numero: 3 }, tituloFallback: "Serviço de Digitalização de acervo" },

  // ── 4. SOBE (9 ativos — obras/projetos pontuais excluídos) ──
  { unidadeDestino: "SOBE", categoriaNome: "Fornecimento e Manutenção de Grupos Geradores", origem2027: { unidadeOriginal: "SOBE", numero: 2 }, tituloFallback: "Fornecimento e Manutenção de Grupos Geradores" },
  { unidadeDestino: "SOBE", categoriaNome: "Serviço de engenharia ou arquitetura", origem2027: { unidadeOriginal: "SOBE", numero: 58 }, tituloFallback: "Engenharia e arquitetura sob demanda" },
  { unidadeDestino: "SOBE", categoriaNome: "Contratação de empresa especializada para execução de SPDA", origem2027: { unidadeOriginal: "SOBE", numero: 1 }, tituloFallback: "Contratação de empresa especializada para execução de SPDA" },
  { unidadeDestino: "SOBE", categoriaNome: "Manutenção de Elevadores", origem2027: { unidadeOriginal: "Dir. Administração e Serviços - PROAD", numero: 31 }, tituloFallback: "Manutenção de Elevadores", observacoes: "Conciliado DAS -> SOBE" },
  { unidadeDestino: "SOBE", categoriaNome: "Rede elétrica de média e baixa tensão - Manutenção", origem2027: { unidadeOriginal: "SOBE", numero: 55 }, tituloFallback: "Rede elétrica de média e baixa tensão - Manutenção" },
  { unidadeDestino: "SOBE", categoriaNome: "Serviço de Coleta de resíduos de saúde", origem2027: { unidadeOriginal: "SOBE", numero: 56 }, tituloFallback: "Serviço de Coleta de resíduos de saúde" },
  { unidadeDestino: "SOBE", categoriaNome: "Serviço de Manutenção de extintores", origem2027: { unidadeOriginal: "SOBE", numero: 61 }, tituloFallback: "Serviço de Manutenção de extintores" },
  { unidadeDestino: "SOBE", categoriaNome: "Serviço de plotagem", origem2027: { unidadeOriginal: "SOBE", numero: 62 }, tituloFallback: "Serviço de plotagem" },
  { unidadeDestino: "SOBE", categoriaNome: "Softwares e Licenciamentos - Cessão do Direito de uso de softwares diversos", origem2027: { unidadeOriginal: "SOBE", numero: 63 }, tituloFallback: "Softwares - Autocad LT, Sketchup Pro, Orçafascio, SISDEA e Revit - SOBE" },

  // ── 5. Transportes - PROAD (6 ativos) ──
  { unidadeDestino: "Transportes - PROAD", categoriaNome: "Serviço de Motoristas", origem2027: { unidadeOriginal: "Transportes - PROAD", numero: 2 }, tituloFallback: "Motoristas" },
  { unidadeDestino: "Transportes - PROAD", categoriaNome: "Locação de Veículos", origem2027: { unidadeOriginal: "Dir. Administração e Serviços - PROAD", numero: 29 }, tituloFallback: "Locação de Veículos", observacoes: "Conciliado DAS -> Transportes - PROAD" },
  { unidadeDestino: "Transportes - PROAD", categoriaNome: "Gestão de Frota - Fornecimento de Combustíveis", origem2027: { unidadeOriginal: "Dir. Administração e Serviços - PROAD", numero: 38 }, tituloFallback: "Gestão de Frota - Fornecimento de Combustíveis", observacoes: "Conciliado DAS -> Transportes - PROAD" },
  { unidadeDestino: "Transportes - PROAD", categoriaNome: "Gestão de Frota - Manutenção Preventiva e Corretiva", origem2027: { unidadeOriginal: "Dir. Administração e Serviços - PROAD", numero: 17 }, tituloFallback: "Gestão de Frota - Manutenção Preventiva e Corretiva", observacoes: "Conciliado DAS -> Transportes - PROAD" },
  { unidadeDestino: "Transportes - PROAD", categoriaNome: "Serviço de seguro de veículos", origem2027: { unidadeOriginal: "Transportes - PROAD", numero: 3 }, tituloFallback: "Seguro de veículos" },
  { unidadeDestino: "Transportes - PROAD", categoriaNome: "Veículos", origem2027: { unidadeOriginal: "Transportes - PROAD", numero: 1 }, tituloFallback: "Aquisição de Veículos", modoReplicacao: "COPIAR_ITENS_DFD", tipoDemanda: "NOVA" },

  // ── 6. Almoxarifado - PROAD (4 ativos, Opção A — cópia filtrada dos itens) ──
  { unidadeDestino: "Almoxarifado - PROAD", categoriaNome: "Material de Limpeza", origem2027: { unidadeOriginal: "Almoxarifado - PROAD", numero: 3 }, tituloFallback: "Materiais de Limpeza, Higienização e Proteção — Almoxarifado - PROAD", modoReplicacao: "COPIAR_ITENS_DFD", tipoDemanda: "NOVA" },
  { unidadeDestino: "Almoxarifado - PROAD", categoriaNome: "Material de Expediente", origem2027: { unidadeOriginal: "Almoxarifado - PROAD", numero: 4 }, tituloFallback: "Material de expediente e de uso didático — Almoxarifado - PROAD", modoReplicacao: "COPIAR_ITENS_DFD", tipoDemanda: "NOVA" },
  { unidadeDestino: "Almoxarifado - PROAD", categoriaNome: "Gêneros Alimentícios", origem2027: { unidadeOriginal: "Almoxarifado - PROAD", numero: 2 }, tituloFallback: "Gêneros Alimentícios — Almoxarifado - PROAD", modoReplicacao: "COPIAR_ITENS_DFD", tipoDemanda: "NOVA" },
  { unidadeDestino: "Almoxarifado - PROAD", categoriaNome: "Copa e Cozinha", origem2027: { unidadeOriginal: "Almoxarifado - PROAD", numero: 1 }, tituloFallback: "Copa e Cozinha — Almoxarifado - PROAD", modoReplicacao: "COPIAR_ITENS_DFD", tipoDemanda: "NOVA" },

  // ── 7. Patrimônio - PROAD (4 ativos, somente DFDs próprios do Patrimônio, Opção A) ──
  { unidadeDestino: "Patrimônio - PROAD", categoriaNome: "Mobília", origem2027: { unidadeOriginal: "Patrimônio - PROAD", numero: 4 }, tituloFallback: "Mobília — Patrimônio - PROAD", modoReplicacao: "COPIAR_ITENS_DFD", tipoDemanda: "NOVA" },
  { unidadeDestino: "Patrimônio - PROAD", categoriaNome: "Climatização", origem2027: { unidadeOriginal: "Patrimônio - PROAD", numero: 1 }, tituloFallback: "Climatização — Patrimônio - PROAD", modoReplicacao: "COPIAR_ITENS_DFD", tipoDemanda: "NOVA" },
  { unidadeDestino: "Patrimônio - PROAD", categoriaNome: "Materiais Diversos", origem2027: { unidadeOriginal: "Patrimônio - PROAD", numero: 3 }, tituloFallback: "Materiais Diversos — Patrimônio - PROAD", modoReplicacao: "COPIAR_ITENS_DFD", tipoDemanda: "NOVA" },
  { unidadeDestino: "Patrimônio - PROAD", categoriaNome: "Eletrodomésticos", origem2027: { unidadeOriginal: "Patrimônio - PROAD", numero: 2 }, tituloFallback: "Eletrodomésticos — Patrimônio - PROAD", modoReplicacao: "COPIAR_ITENS_DFD", tipoDemanda: "NOVA" },

  // ── 8. Setor de Diárias, Passagens e Hospedagens – PROAD (2 ativos) ──
  { unidadeDestino: "Setor de Diárias, Passagens e Hospedagens – PROAD", categoriaNome: "Passagens Aéreas", origem2027: { unidadeOriginal: "Dir. Administração e Serviços - PROAD", numero: 37 }, tituloFallback: "Passagens Aéreas (Parcela Institucional)", observacoes: "Conciliado DAS -> Setor de Diárias, Passagens e Hospedagens" },
  { unidadeDestino: "Setor de Diárias, Passagens e Hospedagens – PROAD", categoriaNome: "Hospedagens", origem2027: { unidadeOriginal: "Dir. Administração e Serviços - PROAD", numero: 1 }, tituloFallback: "Hospedagens (Parcela Institucional)", observacoes: "Conciliado DAS -> Setor de Diárias, Passagens e Hospedagens" },

  // ── 9. DSIB (3 ativos) ──
  { unidadeDestino: "DSIB", categoriaNome: "Livros", origem2027: { unidadeOriginal: "DSIB", numero: 1 }, tituloFallback: "Acervo Bibliográfico — DSIB - BIBLIOTECA", tipoDemanda: "NOVA" },
  { unidadeDestino: "DSIB", categoriaNome: "Biblioteca Digital de Livros", origem2027: { unidadeOriginal: "Dir. Administração e Serviços - PROAD", numero: 4 }, tituloFallback: "Biblioteca Digital de Livros", observacoes: "Conciliado DAS -> DSIB" },
  { unidadeDestino: "DSIB", categoriaNome: "Softwares e Licenciamentos - Cessão do Direito de uso de softwares diversos", origem2027: { unidadeOriginal: "DSIB", numero: 6 }, tituloFallback: "Softwares - Suporte técnico, manutenção e disponibilidade do SIABI — DSIB" },

  // ── 10. DAIN (2 ativos) ──
  { unidadeDestino: "DAIN", categoriaNome: "Apoio em sala de aula para pessoas com deficiência", origem2027: { unidadeOriginal: "Dir. Administração e Serviços - PROAD", numero: 3 }, tituloFallback: "Apoio para sala de aula para pessoas com deficiência (DAIN)", observacoes: "Conciliado DAS -> DAIN" },
  { unidadeDestino: "DAIN", categoriaNome: "Softwares e Licenciamentos - Cessão do Direito de uso de softwares diversos", origem2027: { unidadeOriginal: "DAIN", numero: 4 }, tituloFallback: "Solução tecnológica para tradução em LIBRAS à pessoas com deficiência" },

  // ── 11. PROEX (2 ativos — Novo Centro Cultural excluído) ──
  { unidadeDestino: "PROEX", categoriaNome: "Serviços para ações culturais", origem2027: { unidadeOriginal: "PROEX", numero: 17 }, tituloFallback: "Gestão financeira e operacional para atividades da EdUCA-UERN" },
  { unidadeDestino: "PROEX", categoriaNome: "Serviços para ações culturais", origem2027: { unidadeOriginal: "PROEX", numero: 10 }, tituloFallback: "Planejamento e produção executiva do Festival de Teatro (FESTUERN)" },

  // ── 12. PROPEG (2 ativos + 2 opcionais pausados) ──
  { unidadeDestino: "PROPEG", categoriaNome: "Serviços para apoio às Residências em Saúde", origem2027: { unidadeOriginal: "PROPEG", numero: 24 }, tituloFallback: "Gestão financeira e operacional para atividades das Residências em Saúde da UERN" },
  { unidadeDestino: "PROPEG", categoriaNome: "Softwares e Licenciamentos - Cessão do Direito de uso de softwares diversos", origem2027: { unidadeOriginal: "PROPEG", numero: 17 }, tituloFallback: "DOI - Identificador de Objeto Digital para publicações - PROPEG", observacoes: "Enquadrado em Softwares/Licenciamentos para visibilidade direta na PROPEG" },
  { unidadeDestino: "PROPEG", categoriaNome: "Softwares e Licenciamentos - Cessão do Direito de uso de softwares diversos", origem2027: { unidadeOriginal: "PROPEG", numero: 16 }, tituloFallback: "Suporte técnico para OJS (Open Journal Systems) - PROPEG", ativo: false, observacoes: "Cadastrado pausado (opcional) — ative se desejar gerar em 2028" },
  { unidadeDestino: "PROPEG", categoriaNome: "Serviços para apoio a publicações institucionais (Livros e Periódicos)", origem2027: { unidadeOriginal: "PROPEG", numero: 18 }, tituloFallback: "Serviços diversos para Periódicos (Diagramação, Editoração, Antiplágio e Revisão) - PROPEG", ativo: false, observacoes: "Cadastrado pausado (opcional) — ative se desejar gerar em 2028" },

  // ── 13. DICE (3 ativos) ──
  { unidadeDestino: "DICE", categoriaNome: "Serviços diversos para eventos -Cerimoniais", origem2027: { unidadeOriginal: "DICE", numero: 3 }, tituloFallback: "Serviços de infraestrutura para cerimônias de colação de grau e Assembleia Universitária - DICE" },
  { unidadeDestino: "DICE", categoriaNome: "Serviços diversos para eventos - Lavanderia", origem2027: { unidadeOriginal: "DICE", numero: 5 }, tituloFallback: "Serviços diversos para eventos - Lavanderia" },
  { unidadeDestino: "DICE", categoriaNome: "Serviços diversos para eventos - Veste Talar", origem2027: { unidadeOriginal: "DICE", numero: 6 }, tituloFallback: "Serviços diversos para eventos - Confecção de Vestes Talares" },

  // ── 14. UERNTV (2 ativos) ──
  { unidadeDestino: "UERNTV", categoriaNome: "Serviços profissionais para TV e Rádio. - Mão de Obra e Manutenção", origem2027: { unidadeOriginal: "UERNTV", numero: 2 }, tituloFallback: "Serviços profissionais para TV e Rádio - Mão de Obra fixa e manutenção sob demanda - UERNTV" },
  { unidadeDestino: "UERNTV", categoriaNome: "Serviços profissionais para TV e Rádio - Produtora sob demanda", origem2027: { unidadeOriginal: "UERNTV", numero: 1 }, tituloFallback: "Produtora de audiovisual, para tarefas sob demanda - UERNTV" },

  // ── 15. CPMAC (1 ativo) ──
  { unidadeDestino: "CPMAC", categoriaNome: "Serviços referentes à Política de Manejo Ético de Animais", origem2027: { unidadeOriginal: "CPMAC", numero: 2 }, tituloFallback: "Gestão financeira e operacional para ações da Política de Manejo Ético de Animais" },

  // ── 16. Comitê Especializado - Saúde e Laboratórios (1 ativo) ──
  { unidadeDestino: "Comitê Especializado - Saúde e Laboratórios", categoriaNome: "Manutenção de Equipamentos Laboratórios", origem2027: { unidadeOriginal: "Comitê Especializado - Saúde e Laboratórios", numero: 1 }, tituloFallback: "Manutenção de Equipamentos Laboratórios — CESL" },
];

export interface ResultadoCargaInicial {
  ajustesCatalogo: string[];
  criados: number;
  jaExistentes: number;
  naoEncontrados: string[];
}

/**
 * Executa a carga inicial conciliada das Demandas Recorrentes (apenas modelos,
 * SEM criar nenhum DFD em 2027) e aplica os 4 ajustes de Setor Técnico +
 * liberação da DAS em 'Serviço manutenção de piscina' aprovados pela PROAD.
 * Totalmente idempotente.
 */
export async function aplicarCargaInicialRecorrentesConciliada(): Promise<ResultadoCargaInicial> {
  const [categorias, unidades, setores, dfds2027, existentes] = await Promise.all([
    prisma.categoria.findMany({ include: { unidadesRestritas: { select: { id: true } } } }),
    prisma.unidade.findMany(),
    prisma.setorTecnico.findMany(),
    prisma.dfd.findMany({
      where: { ano: 2027 },
      include: {
        unidade: { select: { nome: true } },
        itens: { select: { categoriaId: true, valorTotal: true, excluidoTecnicamente: true } },
      },
    }),
    prisma.demandaRecorrente.findMany({
      select: { id: true, categoriaId: true, unidadeId: true, titulo: true, origemDfdId: true },
    }),
  ]);

  const norm = (s: string) =>
    s
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[–—-]/g, "-")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();

  const catPorNorm = new Map(categorias.map((c) => [norm(c.nome), c]));
  const unidPorNorm = new Map(unidades.map((u) => [norm(u.nome), u]));
  const setorPorNorm = new Map(setores.map((s) => [norm(s.nome), s]));
  const dfd2027PorChave = new Map(
    dfds2027.map((d) => [`${norm(d.unidade.nome)}::${d.numero}`, d]),
  );

  const ajustesCatalogo: string[] = [];

  // 1. Ajustes de Setor Técnico aprovados em D3
  const ajustesSt: [string, string][] = [
    ["Gestão de Frota - Fornecimento de Combustíveis", "Transportes - PROAD"],
    ["Gestão de Frota - Manutenção Preventiva e Corretiva", "Transportes - PROAD"],
    ["Serviço de Motoristas", "Transportes - PROAD"],
    ["Gás de Cozinha", "PRAE"],
  ];
  for (const [catNome, stNome] of ajustesSt) {
    const cat = catPorNorm.get(norm(catNome));
    const st = setorPorNorm.get(norm(stNome));
    if (cat && st && cat.setorTecnicoId !== st.id) {
      await prisma.categoria.update({
        where: { id: cat.id },
        data: { setorTecnicoId: st.id },
      });
      ajustesCatalogo.push(`Setor Técnico de "${cat.nome}" atualizado para "${st.nome}"`);
    }
  }

  // 2. Ajuste de visibilidade aprovado em D6: liberar DAS em "Serviço manutenção de piscina"
  const catPiscina = catPorNorm.get(norm("Serviço manutenção de piscina"));
  const unidDas = unidPorNorm.get(norm("Dir. Administração e Serviços - PROAD"));
  if (
    catPiscina &&
    unidDas &&
    catPiscina.restricaoModo === "SOMENTE" &&
    !catPiscina.unidadesRestritas.some((u) => u.id === unidDas.id)
  ) {
    await prisma.categoria.update({
      where: { id: catPiscina.id },
      data: {
        unidadesRestritas: { connect: { id: unidDas.id } },
      },
    });
    ajustesCatalogo.push(`Unidade "Dir. Administração e Serviços - PROAD" liberada em "Serviço manutenção de piscina"`);
  }

  // 3. Cadastra os modelos recorrentes sem duplicar
  const chavesExistentes = new Set(
    existentes.map((e) =>
      e.origemDfdId
        ? `origem::${e.origemDfdId}::${e.categoriaId}`
        : `chave::${e.categoriaId}::${e.unidadeId}::${norm(e.titulo)}`,
    ),
  );
  const titulosExistentes = new Set(
    existentes.map((e) => `chave::${e.categoriaId}::${e.unidadeId}::${norm(e.titulo)}`),
  );

  let criados = 0;
  let jaExistentes = 0;
  const naoEncontrados: string[] = [];

  for (let i = 0; i < ESPECIFICACOES_CARGA_INICIAL.length; i++) {
    const spec = ESPECIFICACOES_CARGA_INICIAL[i];
    const cat = catPorNorm.get(norm(spec.categoriaNome));
    const unid = unidPorNorm.get(norm(spec.unidadeDestino));
    if (!cat || !unid) {
      naoEncontrados.push(
        `${spec.tituloFallback} (cat=${cat ? "OK" : spec.categoriaNome}, unid=${unid ? "OK" : spec.unidadeDestino})`,
      );
      continue;
    }

    const origem = spec.origem2027
      ? dfd2027PorChave.get(
          `${norm(spec.origem2027.unidadeOriginal)}::${spec.origem2027.numero}`,
        ) ?? null
      : null;

    const tituloFinal = origem?.descricaoSumaria?.trim() || spec.tituloFallback;
    const chaveOrigem = origem ? `origem::${origem.id}::${cat.id}` : null;
    const chaveTitulo = `chave::${cat.id}::${unid.id}::${norm(tituloFinal)}`;

    if (
      (chaveOrigem && chavesExistentes.has(chaveOrigem)) ||
      titulosExistentes.has(chaveTitulo)
    ) {
      jaExistentes++;
      continue;
    }

    // Valor de referência: soma apenas os itens da categoria (ou total do DFD se categoria mudou ex: DOI)
    let valorRef: number | null = null;
    if (origem) {
      const itensDaCat = origem.itens.filter(
        (it) => it.categoriaId === cat.id && !it.excluidoTecnicamente,
      );
      const baseItens = itensDaCat.length > 0 ? itensDaCat : origem.itens.filter((it) => !it.excluidoTecnicamente);
      valorRef = baseItens.reduce((s, it) => s + Number(it.valorTotal), 0);
    }

    await prisma.demandaRecorrente.create({
      data: {
        ativo: spec.ativo ?? true,
        categoriaId: cat.id,
        unidadeId: unid.id,
        titulo: tituloFinal,
        justificativaBase: origem?.justificativa ?? null,
        tipoDemanda: spec.tipoDemanda ?? origem?.tipoDemanda ?? "RENOVACAO",
        enquadramentoPadrao: "GERAL",
        modoReplicacao: spec.modoReplicacao ?? "OBJETO_VALOR",
        valorReferencia: valorRef,
        origemDfdId: origem?.id ?? null,
        ordem: i + 1,
        observacoes: spec.observacoes ?? null,
      },
    });

    if (chaveOrigem) chavesExistentes.add(chaveOrigem);
    titulosExistentes.add(chaveTitulo);
    criados++;
  }

  return {
    ajustesCatalogo,
    criados,
    jaExistentes,
    naoEncontrados,
  };
}
