import { prisma } from "@/lib/prisma";
import { criarOuAtualizarPcaAction, adicionarExcecaoPcaAction } from "@/lib/actions/admin";
import { brl, formatarData } from "@/lib/formato";
import {
  compilarLinhasPcaAno,
  totaisConsolidado,
} from "@/lib/pca-consolidado";
import { calcularAuditoriaCotaOP } from "@/lib/auditoria-cota-op";
import FormularioSimples from "../FormularioSimples";
import ModalAuditoriaCotaOP from "../ModalAuditoriaCotaOP";
import PcaAcoes from "./PcaAcoes";
import CodigoPcaInput from "./CodigoPcaInput";
import PcaBlocosCompiladosClient from "./PcaBlocosCompiladosClient";
import { exigirAdminNaPagina } from "@/lib/auth";
import { ANO_MINIMO_GERACAO_RECORRENTES } from "@/lib/demandas-recorrentes";
import Link from "next/link";

export default async function PcaPage() {
  await exigirAdminNaPagina();
  const [
    pcas,
    unidades,
    consolidacoes,
    todosItensDfd,
    contagemDfdsPorAnoStatus,
    todosItensOpAuditoria,
    totalRecorrentesAtivos,
    recorrentesGeradosPorAno,
  ] = await Promise.all([
    prisma.pca.findMany({ orderBy: { ano: "desc" }, include: { excecoes: true } }),
    prisma.unidade.findMany({ orderBy: { nome: "asc" } }),
    prisma.consolidacaoTecnica.findMany({ include: { categoria: true } }),
    prisma.itemDfd.findMany({
      where: {
        excluidoTecnicamente: false,
        dfd: { status: { in: ["APROVADO", "AGUARDANDO_APROVACAO"] } },
        categoria: { ativa: true, ignoraPCA: false, fluxoContinuo: false },
      },
      include: {
        categoria: { include: { setorTecnico: { select: { nome: true } } } },
        dfd: { include: { unidade: { select: { nome: true } } } },
        consolidacaoTecnica: {
          select: {
            id: true,
            codigoPca: true,
            renovacaoStatus: true,
            sgcNumeroContrato: true,
            sgcStatusContrato: true,
            execucaoValorAtestado: true,
            execucaoValorEmAteste: true,
            execucaoValorPago: true,
            execucaoQtdMedicoes: true,
            execucaoQtdEntregas: true,
            execucaoUltimaNf: true,
          },
        },
      },
    }),
    prisma.dfd.groupBy({
      by: ["ano", "status"],
      _count: { _all: true },
    }),
    prisma.itemDfd.findMany({
      where: {
        excluidoTecnicamente: false,
        enquadramento: "OP",
        dfd: { status: { in: ["APROVADO", "AGUARDANDO_APROVACAO"] } },
      },
      select: {
        id: true,
        dfdId: true,
        valorTotal: true,
        dfd: {
          select: {
            ano: true,
            numero: true,
            descricaoSumaria: true,
            status: true,
            unidadeId: true,
            unidade: { select: { nome: true } },
          },
        },
        categoria: {
          select: { nome: true, ignoraPCA: true, fluxoContinuo: true },
        },
      },
    }),
    prisma.demandaRecorrente.count({ where: { ativo: true } }),
    prisma.dfd.groupBy({
      by: ["ano"],
      where: { demandaRecorrenteId: { not: null } },
      _count: { _all: true },
    }),
  ]);

  const nomeUnidade = (id: string) => unidades.find((u) => u.id === id)?.nome ?? id;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-lg font-semibold text-slate-900">
          PCA — Plano de Contratações Anual (Compilação e Prévia Consolidada)
        </h1>
        <Link
          href="/admin/recorrentes"
          className="inline-flex items-center gap-1.5 rounded-xl border border-[#003366]/30 bg-white px-3 py-1.5 text-xs font-semibold text-[#003366] shadow-xs hover:bg-slate-50"
        >
          Gerenciar Demandas Recorrentes ({totalRecorrentesAtivos} ativas)
        </Link>
      </div>

      <FormularioSimples
        action={criarOuAtualizarPcaAction}
        titulo="Cadastrar/atualizar PCA de um ano"
        campos={[
          { name: "ano", label: "Ano", type: "number", required: true },
          { name: "cotaGeral", label: "Cota Geral (R$)", type: "number", step: "0.01", required: true },
          { name: "cotaOP", label: "Cota OP (R$)", type: "number", step: "0.01", required: true },
          { name: "dataAbertura", label: "Data de abertura", type: "date", required: true },
          { name: "dataFechamento", label: "Data de fechamento", type: "date", required: true },
          {
            name: "gerarRecorrentes",
            label: `Gerar automaticamente em RASCUNHO as ${totalRecorrentesAtivos} demanda(s) recorrente(s) ativa(s) nas respectivas unidades (apenas ao abrir novos PCAs a partir de ${ANO_MINIMO_GERACAO_RECORRENTES})`,
            checkbox: true,
            defaultChecked: true,
            colSpan2: true,
          },
        ]}
      />

      {pcas.map((pca) => {
        const dfdsAprovadosCount =
          contagemDfdsPorAnoStatus.find((x) => x.ano === pca.ano && x.status === "APROVADO")
            ?._count._all ?? 0;
        const dfdsAguardandoCount =
          contagemDfdsPorAnoStatus.find(
            (x) => x.ano === pca.ano && x.status === "AGUARDANDO_APROVACAO",
          )?._count._all ?? 0;

        // Se todos ou parte dos DFDs já estão aprovados e não há mais aguardando, compila só APROVADO;
        // enquanto ainda houver DFDs em AGUARDANDO_APROVACAO, exibe a prévia completa (APROVADO + AGUARDANDO_APROVACAO)
        const itensDoAno = todosItensDfd.filter((it) => it.dfd.ano === pca.ano);
        const linhasCompiladas = compilarLinhasPcaAno(
          itensDoAno.map((it) => ({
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
            setorTecnicoNome: it.categoria.setorTecnico?.nome ?? "Sem setor vinculado",
            enquadramento: it.enquadramento,
            valorTotal: Number(it.valorTotal),
            codigoPncpReferencia: it.codigoPncpReferencia,
            consolidacaoCodigoPca: it.consolidacaoTecnica?.codigoPca ?? null,
          })),
        );

        // Enriquecimento de cada linha compilada com a execução real (SGC) das consolidações vinculadas
        const itemPorIdMap = new Map(itensDoAno.map((it) => [it.id, it]));
        for (const linha of linhasCompiladas) {
          const consUnicas = new Map<string, NonNullable<(typeof itensDoAno)[number]["consolidacaoTecnica"]>>();
          for (const itId of linha.itensDfdIds) {
            const c = itemPorIdMap.get(itId)?.consolidacaoTecnica;
            if (c && !consUnicas.has(c.id)) consUnicas.set(c.id, c);
          }
          if (consUnicas.size > 0) {
            const arr = [...consUnicas.values()];
            const principal = arr.find((x) => x.sgcNumeroContrato) ?? arr[0];
            linha.execucaoSgc = {
              valorAtestado: arr.reduce((s, x) => s + Number(x.execucaoValorAtestado ?? 0), 0),
              valorEmAteste: arr.reduce((s, x) => s + Number(x.execucaoValorEmAteste ?? 0), 0),
              valorPago: arr.reduce((s, x) => s + Number(x.execucaoValorPago ?? 0), 0),
              qtdMedicoes: arr.reduce((s, x) => s + Number(x.execucaoQtdMedicoes ?? 0), 0),
              qtdEntregas: arr.reduce((s, x) => s + Number(x.execucaoQtdEntregas ?? 0), 0),
              sgcNumeroContrato: principal.sgcNumeroContrato ?? null,
              sgcStatusContrato: principal.sgcStatusContrato ?? null,
              ultimaNf: principal.execucaoUltimaNf ?? null,
              renovacaoStatus: principal.renovacaoStatus ?? null,
            };
          }
        }

        const totalExecutadoAno = linhasCompiladas.reduce(
          (s, l) => s + (l.execucaoSgc?.valorAtestado ?? 0),
          0,
        );
        const totalRenovacoesConfirmadasAno = linhasCompiladas.filter(
          (l) => l.execucaoSgc?.renovacaoStatus === "CONFIRMADA_PRORROGACAO",
        ).length;

        const totaisAno = totaisConsolidado(linhasCompiladas);
        let fonte500GeralAno = 0;
        for (const it of itensDoAno) {
          const val = Number(it.valorTotal);
          if (
            it.enquadramento !== "OP" &&
            it.enquadramento !== "CONVENIO" &&
            it.enquadramento !== "RECURSOS_EXTRA"
          ) {
            fonte500GeralAno += val;
          }
        }
        const conveniosEOutrasAno = totaisAno.convenio + totaisAno.recursosExtra;
        const tetoGeralSemOp = Number(pca.cotaGeral) - Number(pca.cotaOP);
        const saldoFonte500Global = Number(pca.cotaGeral) - totaisAno.fonte500;
        const auditoriaOpAno = calcularAuditoriaCotaOP({
          ano: pca.ano,
          tetoGlobalCotaOP: Number(pca.cotaOP),
          unidades: unidades.map((u) => ({
            id: u.id,
            nome: u.nome,
            elegivelCotaOP: u.elegivelCotaOP,
            cotaOP: Number(u.cotaOP),
            ativa: u.ativa,
          })),
          itensOp: todosItensOpAuditoria
            .filter((it) => it.dfd.ano === pca.ano)
            .map((it) => ({
              id: it.id,
              dfdId: it.dfdId,
              dfdNumero: it.dfd.numero,
              dfdDescricaoSumaria: it.dfd.descricaoSumaria,
              dfdStatus: it.dfd.status,
              unidadeId: it.dfd.unidadeId,
              unidadeNome: it.dfd.unidade.nome,
              categoriaNome: it.categoria.nome,
              ignoraPCA: it.categoria.ignoraPCA,
              fluxoContinuo: it.categoria.fluxoContinuo,
              valorTotal: Number(it.valorTotal),
            })),
        });

        const bloco1Materiais = linhasCompiladas.filter(
          (l) => l.bloco === "MATERIAIS_AGRUPADOS",
        );
        const bloco2ServicosAgrupados = linhasCompiladas.filter(
          (l) => l.bloco === "SERVICOS_AGRUPADOS",
        );
        const bloco3PorDemanda = linhasCompiladas.filter(
          (l) => l.bloco === "SERVICOS_E_OBRAS_POR_DEMANDA",
        );

        const pendentesPncp = linhasCompiladas.filter((l) => !l.codigoPncp?.trim());
        const comPncp = linhasCompiladas.filter((l) => !!l.codigoPncp?.trim());

        return (
          <div
            key={pca.ano}
            className="space-y-5 rounded-2xl border border-slate-100 bg-white shadow-sm p-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-bold text-[#1F294D]">
                    PCA {pca.ano}{" "}
                    {pca.ativo && <span className="text-emerald-600">(Ativo)</span>} —
                    Compilação e Prévia do Plano de Contratações Anual
                  </h2>
                  {pca.concluido ? (
                    <span className="inline-flex items-center rounded-full border border-emerald-300 bg-emerald-100 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                      ✓ PCA Concluído
                    </span>
                  ) : (
                    <span className="inline-flex items-center rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-[11px] font-bold text-amber-800">
                      Em Revisão (Aberto)
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-500">
                  Status dos DFDs Primários:{" "}
                  <strong className="text-emerald-700">
                    {dfdsAprovadosCount} aprovado(s)
                  </strong>{" "}
                  •{" "}
                  <strong
                    className={
                      dfdsAguardandoCount > 0 ? "text-amber-700" : "text-slate-600"
                    }
                  >
                    {dfdsAguardandoCount} aguardando aprovação
                  </strong>{" "}
                  • Total compilado no PCA {pca.ano}:{" "}
                  <strong>{linhasCompiladas.length} linhas</strong>
                  {" "}• Renovações confirmadas (SGC):{" "}
                  <strong className="text-emerald-700">{totalRenovacoesConfirmadasAno}</strong>
                  {" "}• Executado SGC:{" "}
                  <strong className="text-indigo-700">
                    {brl(totalExecutadoAno)} (
                    {totaisAno.total > 0
                      ? ((totalExecutadoAno / totaisAno.total) * 100).toFixed(1)
                      : "0.0"}
                    %)
                  </strong>
                </p>
              </div>
              {linhasCompiladas.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={`/admin/pca/${pca.ano}/consolidado-pdf`}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#353C7C] px-3.5 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-[#1F294D]"
                  >
                    Baixar Relatório Oficial (PDF)
                  </a>
                  <a
                    href={`/admin/pca/${pca.ano}/consolidado-xlsx`}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-600 bg-emerald-50 px-3.5 py-2 text-xs font-bold text-emerald-900 transition hover:bg-emerald-100"
                  >
                    Baixar Planilha Consolidada (XLSX)
                  </a>
                </div>
              )}
            </div>

            {/* Cards de Resumo Orçamentário e Compilação por Fonte (Controle Interno PROAD) */}
            <div className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2 lg:grid-cols-5">
              <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
                <p className="text-xs font-medium text-slate-600">Convênios e Outras Fontes</p>
                <p className="text-base font-bold text-slate-900">
                  {brl(conveniosEOutrasAno)}
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Convênios: <strong>{brl(totaisAno.convenio)}</strong>
                </p>
                <p className="text-[11px] text-slate-400">
                  Outras Fontes (Unidade): {brl(totaisAno.recursosExtra)}
                </p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
                <p className="text-xs font-medium text-slate-600">Fonte 500 — Cota Geral</p>
                <p className="text-base font-bold text-slate-900">
                  {brl(fonte500GeralAno)}
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Teto Geral (s/ OP): {brl(tetoGeralSemOp)}
                </p>
                <p className="text-[11px] text-slate-400">
                  Saldo Cota Geral: {brl(tetoGeralSemOp - fonte500GeralAno)}
                </p>
              </div>

              <ModalAuditoriaCotaOP resumo={auditoriaOpAno} variant="card-pca" />

              <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3">
                <p className="text-xs font-semibold text-slate-700">
                  Fonte 500 Consolidada (Geral + OP)
                </p>
                <p className="text-base font-bold text-slate-900">
                  {brl(totaisAno.fonte500)}
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Teto Global Fonte 500: {brl(pca.cotaGeral)} (
                  {((totaisAno.fonte500 / Math.max(1, Number(pca.cotaGeral))) * 100).toFixed(1)}%)
                </p>
                <p className="text-[11px] text-emerald-700 font-medium">
                  Saldo Fonte 500: {brl(saldoFonte500Global)}
                </p>
              </div>

              <div className="rounded-xl border border-[#003366]/20 bg-blue-50/50 p-3">
                <p className="text-xs font-semibold text-[#003366]">
                  TOTAL COMPILADO PCA {pca.ano}
                </p>
                <p className="text-base font-black text-[#003366]">
                  {brl(totaisAno.total)}
                </p>
                <p className="text-[11px] text-slate-600 mt-0.5">
                  Fonte 500 + Convênios + Outras Fontes
                </p>
                <p className="text-[11px] text-slate-500">
                  Janela: {formatarData(pca.dataAbertura)} a{" "}
                  {formatarData(pca.dataFechamento)}
                </p>
              </div>
            </div>

            {linhasCompiladas.length > 0 && (
              <div
                className={`rounded-xl border p-3.5 text-xs ${
                  pendentesPncp.length > 0
                    ? "border-amber-300 bg-amber-50/80 text-amber-950"
                    : "border-emerald-300 bg-emerald-50/70 text-emerald-950"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-bold">
                    {pendentesPncp.length > 0
                      ? `⚠️ Atenção — Faltam ${pendentesPncp.length} linha(s) compilada(s) sem ID do PNCP lançado no PCA ${pca.ano}`
                      : `✓ Todas as ${linhasCompiladas.length} linhas compiladas do PCA ${pca.ano} possuem ID do PNCP lançado`}
                  </p>
                  <span className="rounded-full bg-white/80 px-2.5 py-0.5 font-semibold">
                    {comPncp.length} de {linhasCompiladas.length} linhas com ID PNCP
                  </span>
                </div>
                <p className="mt-1 leading-relaxed">
                  <strong>Fluxo de Compilação do PCA {pca.ano}:</strong> Os DFDs são
                  aprovados sem exigir ID do PNCP. Após a aprovação, esta tela compila
                  automaticamente o PCA em 3 blocos: <strong>(I)</strong> Aquisições de
                  Bens e Materiais agrupados por categoria, <strong>(II)</strong> Serviços
                  agrupados para fins de PCA e <strong>(III)</strong> Serviços por Objeto
                  e Obras separados por demanda/DFD. O ID do PNCP é lançado por linha
                  abaixo antes da conclusão do PCA {pca.ano}.
                </p>
              </div>
            )}

            <PcaAcoes
              pca={{
                ano: pca.ano,
                ativo: pca.ativo,
                aberturaExtraGeral: pca.aberturaExtraGeral,
                concluido: pca.concluido,
                cotaGeral: Number(pca.cotaGeral),
                cotaOP: Number(pca.cotaOP),
                dataAberturaIso: pca.dataAbertura
                  ? new Date(pca.dataAbertura).toISOString().slice(0, 10)
                  : "",
                dataFechamentoIso: pca.dataFechamento
                  ? new Date(pca.dataFechamento).toISOString().slice(0, 10)
                  : "",
                dfdsAguardandoAprovacao: dfdsAguardandoCount,
                recorrentesAtivosTotal: totalRecorrentesAtivos,
                recorrentesGeradosNoAno:
                  recorrentesGeradosPorAno.find((r) => r.ano === pca.ano)?._count._all ?? 0,
              }}
            />

            <PcaBlocosCompiladosClient
              ano={pca.ano}
              bloco1Materiais={bloco1Materiais}
              bloco2ServicosAgrupados={bloco2ServicosAgrupados}
              bloco3PorDemanda={bloco3PorDemanda}
            />

            {consolidacoes.some((c) => c.pcaAno === pca.ano) && (
              <div>
                <p className="mb-1 text-xs font-medium text-slate-700">
                  Processos de Consolidação Técnica já abertos pelos Setores Técnicos neste PCA
                </p>
                <div className="overflow-x-auto rounded-md border border-slate-200">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 text-left text-slate-500">
                      <tr>
                        <th className="px-3 py-1.5 font-medium">Categoria</th>
                        <th className="px-3 py-1.5 font-medium">Processo SEI</th>
                        <th className="px-3 py-1.5 font-medium">Código PCA / ID PNCP</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {consolidacoes
                        .filter((c) => c.pcaAno === pca.ano)
                        .map((c) => (
                          <tr key={c.id}>
                            <td className="px-3 py-1.5 text-slate-900">
                              {c.categoria?.nome ?? "—"}
                            </td>
                            <td className="px-3 py-1.5 text-slate-600">{c.processoSEI}</td>
                            <td className="px-3 py-1.5">
                              <CodigoPcaInput
                                consolidacaoId={c.id}
                                valorInicial={c.codigoPca ?? ""}
                                desabilitado={false}
                              />
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <div>
              <p className="mb-1 text-xs font-medium text-slate-700">
                Exceções (unidades com abertura extra individual)
              </p>
              <ul className="mb-2 space-y-1 text-sm text-slate-600">
                {pca.excecoes.map((e) => (
                  <li key={e.id}>{nomeUnidade(e.unidadeId)}</li>
                ))}
                {pca.excecoes.length === 0 && <li className="text-slate-400">Nenhuma.</li>}
              </ul>
              <form action={adicionarExcecaoPcaAction} className="flex items-center gap-2">
                <input type="hidden" name="ano" value={pca.ano} />
                <select
                  name="unidadeId"
                  required
                  className="rounded-xl border border-slate-300 px-2 py-1 text-xs"
                >
                  <option value="">Selecione a unidade...</option>
                  {unidades.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.nome}
                    </option>
                  ))}
                </select>
                <button className="rounded-lg bg-[#003366] px-2 py-1 text-xs text-white hover:bg-[#002244]">
                  Adicionar exceção
                </button>
              </form>
            </div>
          </div>
        );
      })}
    </div>
  );
}
