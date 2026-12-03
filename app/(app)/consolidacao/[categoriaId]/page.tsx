import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { obterSessao } from "@/lib/auth";
import { resolverPcaEmAtuacao } from "@/lib/pca-contexto";
import {
  extrairCodigosPncpDistintos,
  resolverTituloConsolidacao,
} from "@/lib/agrupar-itens-consolidacao";
import PainelConsolidacao from "./PainelConsolidacao";

export default async function ConsolidacaoCategoriaPage({
  params,
}: {
  params: Promise<{ categoriaId: string }>;
}) {
  const { categoriaId } = await params;
  const sessao = await obterSessao();
  if (!sessao || (sessao.tipo !== "SETOR_TECNICO" && sessao.tipo !== "ADMIN")) return null;

  const categoria = await prisma.categoria.findUnique({ where: { id: categoriaId } });
  if (!categoria) notFound();
  if (sessao.tipo === "SETOR_TECNICO" && categoria.setorTecnicoId !== sessao.id) {
    const [temConsolidacao, temEncaminhadas] = await Promise.all([
      prisma.consolidacaoTecnica.count({
        where: {
          categoriaId,
          setorTecnicoId: sessao.id,
          statusEncaminhamento: "ENCAMINHADO_SETOR_TECNICO",
        },
      }),
      prisma.dfd.count({
        where: {
          setorTecnicoDestinoId: sessao.id,
          statusEncaminhamento: "ENCAMINHADO_SETOR_TECNICO",
          itens: { some: { categoriaId } },
        },
      }),
    ]);
    if (temConsolidacao === 0 && temEncaminhadas === 0) {
      notFound();
    }
  }

  const contextoPca =
    sessao.tipo === "SETOR_TECNICO"
      ? await resolverPcaEmAtuacao(sessao)
      : await prisma.pca
          .findFirst({ where: { ativo: true }, orderBy: { ano: "desc" } })
          .then((pca) => (pca ? ({ status: "resolvido" as const, pca, totalAtivos: 1 }) : ({ status: "nenhum" as const })));
  const pcaAtivo = contextoPca.status === "resolvido" ? contextoPca.pca : null;

  const [itensDfd, itensAguardandoAprovacao, itensTecnicos, itensCatalogo, historico, todasCategoriasPcaAno] =
    await Promise.all([
      pcaAtivo && !categoria.fluxoContinuo
        ? prisma.itemDfd.findMany({
            where: {
              categoriaId,
              consolidacaoTecnicaId: null,
              dfd: {
                ano: pcaAtivo.ano,
                status: "APROVADO",
                statusEncaminhamento: "ENCAMINHADO_SETOR_TECNICO",
                ...(sessao.tipo === "SETOR_TECNICO"
                  ? {
                      OR: [
                        { setorTecnicoDestinoId: sessao.id },
                        {
                          setorTecnicoDestinoId: null,
                          itens: { some: { categoria: { setorTecnicoId: sessao.id } } },
                        },
                      ],
                    }
                  : {}),
              },
            },
            include: { dfd: { include: { unidade: true, prioridade: true } } },
            orderBy: { createdAt: "asc" },
          })
        : Promise.resolve([]),
      pcaAtivo && !categoria.fluxoContinuo
        ? prisma.itemDfd.findMany({
            where: {
              categoriaId,
              consolidacaoTecnicaId: null,
              dfd: { ano: pcaAtivo.ano, status: "AGUARDANDO_APROVACAO" },
            },
            include: { dfd: { include: { unidade: true, prioridade: true } } },
            orderBy: { createdAt: "asc" },
          })
        : Promise.resolve([]),
      categoria.fluxoContinuo
        ? Promise.resolve([])
        : prisma.itemTecnico.findMany({
            where: { categoriaId, consolidacaoTecnicaId: null },
            orderBy: { createdAt: "asc" },
          }),
      prisma.itemCatalogo.findMany({ where: { categoriaId, ativo: true }, orderBy: { item: "asc" } }),
      pcaAtivo
        ? prisma.consolidacaoTecnica.findMany({
            where: {
              categoriaId,
              pcaAno: pcaAtivo.ano,
              ...(sessao.tipo === "SETOR_TECNICO"
                ? {
                    setorTecnicoId: sessao.id,
                    statusEncaminhamento: "ENCAMINHADO_SETOR_TECNICO",
                  }
                : {}),
            },
            include: {
              itensDfd: {
                select: {
                  itemCatalogoNome: true,
                  itemNomeLivre: true,
                  codigoPncpReferencia: true,
                  dfd: { select: { descricaoSumaria: true, unidade: { select: { nome: true } } } },
                },
              },
              _count: { select: { itensDfd: true, itensTecnicos: true, statusLicitacao: true, processosExecucao: true } },
              estudoTecnicoPreliminar: { select: { status: true } },
              analiseRiscos: { select: { status: true } },
              instrumentoMedicaoResultado: { select: { status: true } },
            },
            orderBy: { createdAt: "desc" },
          })
        : Promise.resolve([]),
      pcaAtivo
        ? prisma.itemDfd.findMany({
            where: {
              dfd: { ano: pcaAtivo.ano, status: { in: ["APROVADO", "AGUARDANDO_APROVACAO"] } },
              categoria: { ignoraPCA: false },
            },
            include: {
              categoria: { select: { id: true, nome: true, codigoPcaPadrao: true } },
              consolidacaoTecnica: { select: { codigoPca: true } },
            },
          })
        : Promise.resolve([]),
    ]);

  const categoriasSemPncpSet = new Set<string>();
  for (const it of todasCategoriasPcaAno) {
    const cod =
      it.consolidacaoTecnica?.codigoPca?.trim() ||
      it.codigoPncpReferencia?.trim() ||
      it.categoria.codigoPcaPadrao?.trim() ||
      "";
    if (!cod) {
      categoriasSemPncpSet.add(it.categoria.nome);
    }
  }

  const pendentes = [
    ...itensDfd.map((it) => ({
      origem: "dfd" as const,
      id: it.id,
      nome: it.itemCatalogoNome ?? it.itemNomeLivre ?? "(sem nome)",
      unidadeNome: it.dfd.unidade.nome,
      setorSolicitante: it.setorSolicitanteTexto,
      processoSeiOrigem: it.processoSeiOrigem ?? it.dfd.processoSeiOrigem,
      idSeiDfdOrigem: it.idSeiDfdOrigem ?? it.dfd.idSeiDfdOrigem,
      codigoPncpReferencia: it.codigoPncpReferencia ?? categoria.codigoPcaPadrao,
      prioridade: it.dfd.prioridade.nivel as string | null,
      tipoBem: it.tipoBem,
      quantidade: Number(it.quantidade ?? 1),
      valorUnit: it.valorUnit !== null ? Number(it.valorUnit) : null,
      valorTotal: Number(it.valorTotal),
      substituido: it.itemSubstituidoNome !== null,
      itemOriginalNome: it.itemSubstituidoNome,
    })),
    ...itensTecnicos.map((it) => ({
      origem: "tecnico" as const,
      id: it.id,
      nome: it.item,
      unidadeNome: "Incluído pelo setor técnico",
      setorSolicitante: null,
      processoSeiOrigem: null,
      idSeiDfdOrigem: null,
      codigoPncpReferencia: categoria.codigoPcaPadrao,
      prioridade: null,
      tipoBem: it.tipoBem,
      quantidade: Number(it.quantidade),
      valorUnit: Number(it.valorUnit),
      valorTotal: Number(it.valorTotal),
      substituido: it.itemSubstituidoNome !== null,
      itemOriginalNome: it.itemSubstituidoNome,
    })),
  ];

  const emAprovacaoProad = itensAguardandoAprovacao.map((it) => ({
    id: it.id,
    nome: it.itemCatalogoNome ?? it.itemNomeLivre ?? "(sem nome)",
    unidadeNome: it.dfd.unidade.nome,
    setorSolicitante: it.setorSolicitanteTexto,
    processoSeiOrigem: it.processoSeiOrigem ?? it.dfd.processoSeiOrigem,
    idSeiDfdOrigem: it.idSeiDfdOrigem ?? it.dfd.idSeiDfdOrigem,
    codigoPncpReferencia: it.codigoPncpReferencia ?? categoria.codigoPcaPadrao,
    quantidade: Number(it.quantidade ?? 1),
    valorTotal: Number(it.valorTotal),
  }));

  const processoSeiSugerido =
    itensDfd.find((it) => it.processoSeiOrigem || it.dfd.processoSeiOrigem)?.processoSeiOrigem ??
    itensDfd.find((it) => it.dfd.processoSeiOrigem)?.dfd.processoSeiOrigem ??
    itensAguardandoAprovacao.find((it) => it.processoSeiOrigem || it.dfd.processoSeiOrigem)?.processoSeiOrigem ??
    "";

  const setoresTecnicosAtivos = await prisma.setorTecnico.findMany({
    where: { ativo: true },
    select: { id: true, nome: true },
    orderBy: { nome: "asc" },
  });

  return (
    <PainelConsolidacao
      categoriaId={categoriaId}
      categoriaNome={categoria.nome}
      categoriaTipo={categoria.tipo}
      podeEditarPncp={sessao.tipo === "ADMIN"}
      codigoPcaPadrao={categoria.codigoPcaPadrao ?? ""}
      consolidarPorObjeto={categoria.consolidarPorObjeto}
      fluxoContinuo={categoria.fluxoContinuo}
      pcaAno={pcaAtivo?.ano ?? null}
      processoSeiSugerido={processoSeiSugerido ?? ""}
      categoriasPendentesPncp={Array.from(categoriasSemPncpSet).sort()}
      setoresTecnicos={setoresTecnicosAtivos}
      pendentes={pendentes}
      emAprovacaoProad={emAprovacaoProad}
      itensCatalogo={itensCatalogo.map((c) => ({ id: c.id, item: c.item, valor: Number(c.valor) }))}
      historico={historico.map((c) => ({
        id: c.id,
        setorTecnicoId: c.setorTecnicoId,
        tituloObjeto: resolverTituloConsolidacao({
          tituloObjeto: c.tituloObjeto,
          categoriaNome: categoria.nome,
          consolidarPorObjeto: categoria.consolidarPorObjeto,
          itensDfd: c.itensDfd,
        }),
        processoSEI: c.processoSEI,
        dataETP: c.dataETP.toISOString(),
        prioridade: c.prioridade,
        tipoContratacao: c.tipoContratacao,
        dataEsperadaConclusao: c.dataEsperadaConclusao.toISOString(),
        codigoPca: c.codigoPca,
        codigosPncp: extrairCodigosPncpDistintos({
          codigosPncp: c.codigosPncp,
          codigoPca: c.codigoPca,
          itensCodigos: c.itensDfd.map((i) => i.codigoPncpReferencia),
          fallbackCategoria: categoria.consolidarPorObjeto ? null : categoria.codigoPcaPadrao,
        }),
        totalItens: c._count.itensDfd + c._count.itensTecnicos,
        dfdEditadoEm: c.dfdEditadoEm?.toISOString() ?? null,
        statusEtp: c.estudoTecnicoPreliminar?.status ?? null,
        statusRiscos: c.analiseRiscos?.status ?? null,
        statusImr: c.instrumentoMedicaoResultado?.status ?? null,
        imrHabilitadoManualmente: c.imrHabilitadoManualmente,
        bloqueadoDevolucao:
          c.estudoTecnicoPreliminar?.status === "FINALIZADO" ||
          c._count.statusLicitacao > 0 ||
          c._count.processosExecucao > 0,
      }))}
    />
  );
}
