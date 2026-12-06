import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { exigirAdminNaPagina } from "@/lib/auth";
import { compilarLinhasPcaAno } from "@/lib/pca-consolidado";
import {
  extrairCodigosPncpDistintos,
  resolverTituloConsolidacao,
} from "@/lib/agrupar-itens-consolidacao";
import TabelaEncaminhamento, {
  type DemandaCompiladaEncaminhamento,
  type SetorTecnicoOption,
} from "./TabelaEncaminhamento";
import { ShieldCheck } from "lucide-react";

export const metadata = {
  title: "Encaminhamento aos Setores Técnicos | PCA UERN",
};

export default async function AdminEncaminhamentoPage() {
  await exigirAdminNaPagina();

  const pcaAtivo = await prisma.pca.findFirst({
    where: { ativo: true },
    orderBy: { ano: "desc" },
  });

  const pcaAno = pcaAtivo?.ano ?? new Date().getFullYear() + 1;

  const [itensPendentesConsolidacao, consolidacoesExistentes, setoresTecnicos] = await Promise.all([
    prisma.itemDfd.findMany({
      where: {
        consolidacaoTecnicaId: null,
        dfd: { ano: pcaAno, status: "APROVADO" },
        categoria: { ativa: true, fluxoContinuo: false, ignoraPCA: false },
      },
      include: {
        categoria: { include: { setorTecnico: { select: { id: true, nome: true } } } },
        dfd: { include: { unidade: { select: { nome: true } } } },
      },
    }),
    prisma.consolidacaoTecnica.findMany({
      where: { pcaAno },
      include: {
        categoria: {
          include: { setorTecnico: { select: { id: true, nome: true } } },
        },
        setorTecnico: { select: { id: true, nome: true } },
        itensDfd: {
          include: {
            dfd: { include: { unidade: { select: { nome: true } } } },
          },
        },
        itensTecnicos: true,
        estudoTecnicoPreliminar: { select: { status: true } },
        _count: { select: { statusLicitacao: true, processosExecucao: true } },
      },
      orderBy: [{ createdAt: "desc" }],
    }),
    prisma.setorTecnico.findMany({
      where: { ativo: true },
      orderBy: { nome: "asc" },
      select: { id: true, nome: true },
    }),
  ]);

  // 1. Compila os itens aprovados ainda pendentes (sem ConsolidacaoTecnica) conforme os 3 Blocos do PCA
  const linhasPendentes = compilarLinhasPcaAno(
    itensPendentesConsolidacao.map((it) => ({
      id: it.id,
      dfdId: it.dfdId,
      dfdDescricaoSumaria: it.dfd.descricaoSumaria,
      dfdIdSeiOrigem: it.idSeiDfdOrigem ?? it.dfd.idSeiDfdOrigem,
      dfdProcessoSeiOrigem: it.processoSeiOrigem ?? it.dfd.processoSeiOrigem,
      dfdTipoDemanda: it.dfd.tipoDemanda,
      dfdStatus: it.dfd.status,
      unidadeNome: it.dfd.unidade.nome,
      categoriaId: it.categoriaId,
      categoriaNome: it.categoria.nome,
      categoriaTipo: it.categoria.tipo,
      categoriaClassificacaoRubrica: it.categoria.classificacaoRubrica,
      categoriaConsolidarPorObjeto: it.categoria.consolidarPorObjeto,
      categoriaCodigoPcaPadrao: it.categoria.codigoPcaPadrao,
      setorTecnicoId: it.categoria.setorTecnicoId,
      setorTecnicoNome: it.categoria.setorTecnico?.nome ?? "Sem setor padrão",
      enquadramento: it.enquadramento,
      valorTotal: Number(it.valorTotal),
      codigoPncpReferencia: it.codigoPncpReferencia,
      consolidacaoCodigoPca: null,
    })),
  );

  const demandasPendentesNovas: DemandaCompiladaEncaminhamento[] = linhasPendentes.map((l) => {
    const codigosPncp = extrairCodigosPncpDistintos({
      codigoPca: l.codigoPncp,
    });
    return {
      chave: `PEND_${l.chave}`,
      pcaAno,
      consolidacaoId: null,
      bloco: l.bloco,
      categoriaId: l.categoriaIdPrincipal,
      categoriaNome: l.categoriaBaseNome,
      tituloObjeto: l.objetoOuGrupoNome,
      codigosPncp,
      setorTecnicoPadraoId: l.setorTecnicoId,
      setorTecnicoPadraoNome: l.setorTecnicoNome,
      setorTecnicoAtualId: null,
      setorTecnicoAtualNome: null,
      statusEncaminhamento: "PENDENTE_ENCAMINHAMENTO",
      encaminhadoEm: null,
      devolucaoJustificativa: null,
      devolvidoEm: null,
      devolvidoPorSetorNome: null,
      devolucaoSetorSugeridoId: null,
      devolucaoSetorSugeridoNome: null,
      motivoPendenciaEncaminhamento: null,
      unidadeResumo: l.unidadeResumo,
      qtdDfds: l.qtdDfds,
      qtdItens: l.qtdItens,
      valorTotal: l.total,
      processoSeiSugerido: l.processoSeiSugerido,
      itensDfdIds: l.itensDfdIds,
      bloqueadoReversao: false,
    };
  });

  // 2. Converte as ConsolidacaoTecnica já existentes (pendentes, devolvidas pelo setor ou já encaminhadas)
  const demandasExistentes: DemandaCompiladaEncaminhamento[] = consolidacoesExistentes.map((c) => {
    const titulo = resolverTituloConsolidacao({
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
    const dfdIds = [...new Set(c.itensDfd.map((i) => i.dfdId))];
    const valorTotal =
      c.itensDfd.reduce((s, i) => s + Number(i.valorTotal || 0), 0) +
      c.itensTecnicos.reduce((s, i) => s + Number(i.valorTotal || 0), 0);
    const bloco =
      c.categoria.tipo === "MATERIAL"
        ? "MATERIAIS_AGRUPADOS"
        : c.categoria.consolidarPorObjeto
          ? "SERVICOS_E_OBRAS_POR_DEMANDA"
          : "SERVICOS_AGRUPADOS";

    const bloqueadoReversao =
      c.estudoTecnicoPreliminar?.status === "FINALIZADO" ||
      c._count.statusLicitacao > 0 ||
      c._count.processosExecucao > 0;

    return {
      chave: `CONS_${c.id}`,
      pcaAno: c.pcaAno,
      consolidacaoId: c.id,
      bloco,
      categoriaId: c.categoriaId,
      categoriaNome: c.categoria.nome,
      tituloObjeto: titulo,
      codigosPncp,
      setorTecnicoPadraoId: c.categoria.setorTecnicoId,
      setorTecnicoPadraoNome: c.categoria.setorTecnico?.nome ?? "Sem setor padrão",
      setorTecnicoAtualId: c.setorTecnicoId,
      setorTecnicoAtualNome: c.setorTecnico.nome,
      statusEncaminhamento:
        (c.statusEncaminhamento as DemandaCompiladaEncaminhamento["statusEncaminhamento"]) ||
        "ENCAMINHADO_SETOR_TECNICO",
      encaminhadoEm: c.encaminhadoEm?.toISOString() ?? c.createdAt.toISOString(),
      devolucaoJustificativa: c.devolucaoJustificativa,
      devolvidoEm: c.devolvidoEm?.toISOString() ?? null,
      devolvidoPorSetorNome: c.devolvidoPorSetorNome,
      devolucaoSetorSugeridoId: c.devolucaoSetorSugeridoId ?? null,
      devolucaoSetorSugeridoNome: c.devolucaoSetorSugeridoNome ?? null,
      motivoPendenciaEncaminhamento: c.motivoPendenciaEncaminhamento ?? null,
      unidadeResumo:
        unidades.length === 0
          ? "Inclusão Técnica"
          : unidades.length === 1
            ? unidades[0]
            : `${unidades[0]} + ${unidades.length - 1} unid.`,
      qtdDfds: dfdIds.length,
      qtdItens: c.itensDfd.length + c.itensTecnicos.length,
      valorTotal,
      processoSeiSugerido: c.processoSEI,
      itensDfdIds: c.itensDfd.map((i) => i.id),
      bloqueadoReversao,
      renovacaoStatus: c.renovacaoStatus ?? null,
      sgcNumeroContrato: c.sgcNumeroContrato ?? null,
      sgcStatusContrato: c.sgcStatusContrato ?? null,
      execucaoValorAtestado: Number(c.execucaoValorAtestado ?? 0),
      execucaoValorEmAteste: Number(c.execucaoValorEmAteste ?? 0),
      execucaoValorPago: Number(c.execucaoValorPago ?? 0),
      execucaoQtdMedicoes: c.execucaoQtdMedicoes ?? 0,
      execucaoQtdEntregas: c.execucaoQtdEntregas ?? 0,
      execucaoUltimaNf: c.execucaoUltimaNf ?? null,
    };
  });

  // Ordena pendentes colocando DEVOLVIDAS no topo para atenção imediata da PROAD
  const demandasPendentes = [
    ...demandasExistentes.filter((d) => d.statusEncaminhamento === "DEVOLVIDO_PROAD"),
    ...demandasExistentes.filter((d) => d.statusEncaminhamento === "PENDENTE_ENCAMINHAMENTO"),
    ...demandasPendentesNovas,
  ];

  const demandasEncaminhadas = demandasExistentes.filter(
    (d) => d.statusEncaminhamento === "ENCAMINHADO_SETOR_TECNICO",
  );

  const setoresOptions: SetorTecnicoOption[] = setoresTecnicos.map((s) => ({
    id: s.id,
    nome: s.nome,
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-black text-slate-900 tracking-tight">
              Encaminhamento aos Setores Técnicos — PCA {pcaAno}
            </h1>
            <span className="rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-bold text-[#003366]">
              Por Demanda Compilada do PCA
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Distribua cada <strong>demanda compilada do PCA</strong> (agrupada nos Blocos I/II ou individualizada no Bloco III) para o Setor Técnico competente — sem conflitos de DFDs multi-setor e sem duplicidades.
          </p>
        </div>
        <Link
          href="/admin/setores-tecnicos"
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-[#003366] shadow-xs hover:bg-slate-50 transition shrink-0"
        >
          <ShieldCheck className="h-4 w-4" />
          <span>Gerenciar Setores Técnicos</span>
        </Link>
      </div>

      <TabelaEncaminhamento
        demandasPendentes={demandasPendentes}
        demandasEncaminhadas={demandasEncaminhadas}
        setoresTecnicos={setoresOptions}
      />
    </div>
  );
}
