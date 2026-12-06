import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { resolverPcaEmAtuacao } from "@/lib/pca-contexto";
import {
  extrairCodigosPncpDistintos,
  resolverTituloConsolidacao,
} from "@/lib/agrupar-itens-consolidacao";
import { resolverModalidadeConsolidacao } from "@/lib/renovacao-contratual";
import SetorTecnicoDemandasClient, {
  type DemandaSetorTecnicoRow,
} from "./SetorTecnicoDemandasClient";

export default async function SetorTecnicoHomePage({
  setorTecnicoId,
}: {
  setorTecnicoId: string | null;
}) {
  const contextoPca = setorTecnicoId
    ? await resolverPcaEmAtuacao({ id: setorTecnicoId, tipo: "SETOR_TECNICO" })
    : await prisma.pca
        .findFirst({ where: { ativo: true }, orderBy: { ano: "desc" } })
        .then((pca) =>
          pca
            ? ({ status: "resolvido" as const, pca, totalAtivos: 1 })
            : ({ status: "nenhum" as const }),
        );

  const pcaAtivo = contextoPca.status === "resolvido" ? contextoPca.pca : null;
  const isAdmin = !setorTecnicoId;

  // 1. Demandas/Consolidações encaminhadas ESTRITAMENTE para este Setor Técnico (ou todas, se Admin)
  const [consolidacoes, setoresTecnicosAtivos] = await Promise.all([
    pcaAtivo
      ? prisma.consolidacaoTecnica.findMany({
          where: {
            pcaAno: pcaAtivo.ano,
            statusEncaminhamento: "ENCAMINHADO_SETOR_TECNICO",
            ...(setorTecnicoId ? { setorTecnicoId } : {}),
          },
          include: {
            categoria: true,
            setorTecnico: { select: { id: true, nome: true } },
            itensDfd: {
              where: { excluidoTecnicamente: false },
              include: {
                dfd: { include: { unidade: { select: { nome: true } } } },
              },
              orderBy: { createdAt: "asc" },
            },
            itensTecnicos: {
              where: { excluidoTecnicamente: false },
              orderBy: { createdAt: "asc" },
            },
            estudoTecnicoPreliminar: { select: { status: true } },
            analiseRiscos: { select: { status: true } },
            instrumentoMedicaoResultado: { select: { status: true } },
            _count: { select: { statusLicitacao: true, processosExecucao: true } },
          },
          orderBy: [{ categoria: { nome: "asc" } }, { createdAt: "asc" }],
        })
      : Promise.resolve([]),
    prisma.setorTecnico.findMany({
      where: { ativo: true },
      select: { id: true, nome: true },
      orderBy: { nome: "asc" },
    }),
  ]);

  const demandasFormatadas: DemandaSetorTecnicoRow[] = consolidacoes.map((c) => {
    const tituloObjeto = resolverTituloConsolidacao({
      tituloObjeto: c.tituloObjeto,
      categoriaNome: c.categoria.nome,
      consolidarPorObjeto: c.categoria.consolidarPorObjeto,
      itensDfd: c.itensDfd,
    });
    const codigosPncp = extrairCodigosPncpDistintos({
      codigosPncp: c.codigosPncp,
      codigoPca: c.codigoPca,
      itensCodigos: c.itensDfd.map((i) => i.codigoPncpReferencia),
      fallbackCategoria: c.categoria.consolidarPorObjeto ? null : c.categoria.codigoPcaPadrao,
    });
    const unidades = [...new Set(c.itensDfd.map((i) => i.dfd.unidade.nome))];
    const valorTotal =
      c.itensDfd.reduce((s, i) => s + Number(i.valorTotal || 0), 0) +
      c.itensTecnicos.reduce((s, i) => s + Number(i.valorTotal || 0), 0);
    const bloqueadoAlteracao =
      c.estudoTecnicoPreliminar?.status === "FINALIZADO" ||
      c._count.statusLicitacao > 0 ||
      c._count.processosExecucao > 0;
    const modalidade = resolverModalidadeConsolidacao(
      c.itensDfd.map((i) => i.dfd.tipoDemanda),
    );

    return {
      id: c.id,
      pcaAno: c.pcaAno,
      categoriaId: c.categoriaId,
      categoriaNome: c.categoria.nome,
      categoriaTipo: c.categoria.tipo,
      consolidarPorObjeto: c.categoria.consolidarPorObjeto,
      modalidade,
      setorTecnicoId: c.setorTecnicoId,
      setorTecnicoNome: c.setorTecnico.nome,
      tituloObjeto,
      processoSEI: c.processoSEI,
      codigosPncp,
      qtdItens: c.itensDfd.length + c.itensTecnicos.length,
      valorTotal,
      unidadesResumo:
        unidades.length === 0
          ? "Inclusão Técnica"
          : unidades.length === 1
            ? unidades[0]
            : `${unidades[0]} + ${unidades.length - 1} unid.`,
      dfdEditadoEm: c.dfdEditadoEm?.toISOString() ?? null,
      statusEtp: c.estudoTecnicoPreliminar?.status ?? null,
      statusRiscos: c.analiseRiscos?.status ?? null,
      statusImr: c.instrumentoMedicaoResultado?.status ?? null,
      imrHabilitadoManualmente: c.imrHabilitadoManualmente,
      devolucaoParecerProad: c.devolucaoParecerProad ?? null,
      bloqueadoAlteracao,
      renovacaoStatus: c.renovacaoStatus ?? null,
      renovacaoPrazoMeses: c.renovacaoPrazoMeses ?? null,
      renovacaoNovaVigenciaFim: c.renovacaoNovaVigenciaFim?.toISOString() ?? null,
      renovacaoJustificativa: c.renovacaoJustificativa ?? null,
      renovacaoConfirmadaEm: c.renovacaoConfirmadaEm?.toISOString() ?? null,
      renovacaoConfirmadaPorNome: c.renovacaoConfirmadaPorNome ?? null,
      sgcContratoId: c.sgcContratoId ?? null,
      sgcNumeroContrato: c.sgcNumeroContrato ?? null,
      sgcFornecedorNome: c.sgcFornecedorNome ?? null,
      sgcStatusContrato: c.sgcStatusContrato ?? null,
      sgcVigenciaInicio: c.sgcVigenciaInicio?.toISOString() ?? null,
      sgcVigenciaFim: c.sgcVigenciaFim?.toISOString() ?? null,
      sgcValorAnualizado: c.sgcValorAnualizado != null ? Number(c.sgcValorAnualizado) : null,
      execucaoValorAtestado: Number(c.execucaoValorAtestado ?? 0),
      execucaoValorEmAteste: Number(c.execucaoValorEmAteste ?? 0),
      execucaoValorPago: Number(c.execucaoValorPago ?? 0),
      execucaoQtdMedicoes: c.execucaoQtdMedicoes ?? 0,
      execucaoQtdEntregas: c.execucaoQtdEntregas ?? 0,
      execucaoUltimaNf: c.execucaoUltimaNf ?? null,
      itens: [
        ...c.itensDfd.map((it) => ({
          origem: "dfd" as const,
          id: it.id,
          nome: it.itemCatalogoNome ?? it.itemNomeLivre ?? "(sem nome)",
          unidadeNome: it.dfd.unidade.nome,
          quantidade: Number(it.quantidade ?? 1),
          valorTotal: Number(it.valorTotal),
          codigoPncpReferencia: it.codigoPncpReferencia,
        })),
        ...c.itensTecnicos.map((it) => ({
          origem: "tecnico" as const,
          id: it.id,
          nome: it.item,
          unidadeNome: "Inclusão Técnica",
          quantidade: Number(it.quantidade),
          valorTotal: Number(it.valorTotal),
          codigoPncpReferencia: null,
        })),
      ],
    };
  });

  // 2. Categorias sob responsabilidade direta do setor com itens ainda não consolidados (fluxo complementar)
  const categoriasPendentesSemCons = pcaAtivo
    ? await prisma.categoria.findMany({
        where: {
          ativa: true,
          fluxoContinuo: false,
          ...(setorTecnicoId ? { setorTecnicoId } : {}),
          itensDfd: {
            some: {
              consolidacaoTecnicaId: null,
              dfd: {
                ano: pcaAtivo.ano,
                status: "APROVADO",
                statusEncaminhamento: "ENCAMINHADO_SETOR_TECNICO",
                ...(setorTecnicoId
                  ? {
                      OR: [
                        { setorTecnicoDestinoId: setorTecnicoId },
                        { setorTecnicoDestinoId: null },
                      ],
                    }
                  : {}),
              },
            },
          },
        },
        select: { id: true, nome: true },
        orderBy: { nome: "asc" },
      })
    : [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-lg font-semibold text-slate-900">
          Consolidação Técnica, DFD Consolidado, ETP, Mapa de Riscos e IMR — Setor Técnico
        </h1>
        <p className="text-sm text-slate-500">
          Visualize exatamente as demandas encaminhadas ao seu setor conforme a compilação do PCA{" "}
          {pcaAtivo?.ano ?? ""} (agrupadas ou individuais), edite o DFD Consolidado antes do PDF,
          elabore ETP/Riscos e, quando tecnicamente conveniente, agrupe ou separe demandas mantendo
          todos os IDs PNCP.
        </p>
      </div>

      {!pcaAtivo && (
        <div className="rounded-md bg-amber-50 px-4 py-3 text-sm text-amber-800">
          Nenhum PCA ativo no momento.
        </div>
      )}

      {pcaAtivo && (
        <SetorTecnicoDemandasClient
          demandas={demandasFormatadas}
          isAdmin={isAdmin}
          setoresTecnicos={setoresTecnicosAtivos}
        />
      )}

      {pcaAtivo && categoriasPendentesSemCons.length > 0 && (
        <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 text-xs">
          <p className="font-semibold text-slate-800">
            Categorias com itens aprovados ainda aguardando consolidação manual ({categoriasPendentesSemCons.length}):
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {categoriasPendentesSemCons.map((cat) => (
              <Link
                key={cat.id}
                href={`/consolidacao/${cat.id}`}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-medium text-[#003366] hover:bg-blue-50"
              >
                {cat.nome}
              </Link>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
