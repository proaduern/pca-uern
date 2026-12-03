import { prisma } from "@/lib/prisma";
import { compilarLinhasPcaAno } from "@/lib/pca-consolidado";
import PendentesTabela from "./PendentesTabela";
import HistoricoAprovacaoTabela from "./HistoricoAprovacaoTabela";
import { AlertCircle, RefreshCw, ArrowRightLeft } from "lucide-react";
import Link from "next/link";

export default async function AdminAprovacaoPage() {
  try {
    const pcaAtivo = await prisma.pca.findFirst({
      where: { ativo: true },
      orderBy: { ano: "desc" },
    });
    const pcaAno = pcaAtivo?.ano ?? new Date().getFullYear() + 1;

    const [
      pendentes,
      historico,
      itensPendentesEncaminhamento,
      consolidacoesPendentesEncaminhamento,
      totalDevolvidasProad,
    ] = await Promise.all([
      prisma.dfd.findMany({
        where: { status: "AGUARDANDO_APROVACAO" },
        include: {
          unidade: true,
          itens: {
            select: {
              id: true,
              valorTotal: true,
              codigoPncpReferencia: true,
              categoria: {
                select: {
                  nome: true,
                  codigoPcaPadrao: true,
                  fluxoContinuo: true,
                  ignoraPCA: true,
                  setorTecnico: { select: { nome: true } },
                },
              },
            },
          },
          prioridade: true,
        },
        orderBy: [{ ano: "desc" }, { enviadoParaAprovacaoEm: "asc" }],
      }),
      prisma.dfd.findMany({
        where: { status: { in: ["APROVADO", "REPROVADO"] } },
        include: {
          unidade: true,
        },
        orderBy: { updatedAt: "desc" },
        take: 30,
      }),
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
      prisma.consolidacaoTecnica.count({
        where: { pcaAno, statusEncaminhamento: "PENDENTE_ENCAMINHAMENTO" },
      }),
      prisma.consolidacaoTecnica.count({
        where: { pcaAno, statusEncaminhamento: "DEVOLVIDO_PROAD" },
      }),
    ]);

    const linhasPendentesCompiladas = compilarLinhasPcaAno(
      itensPendentesEncaminhamento.map((it) => ({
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

    const totalPendentesDistribuicao =
      linhasPendentesCompiladas.length + consolidacoesPendentesEncaminhamento;
    const exibirBannerEncaminhamento =
      totalPendentesDistribuicao > 0 || totalDevolvidasProad > 0;

    return (
      <div className="space-y-6">
        {exibirBannerEncaminhamento && (
          <div
            className={`flex flex-col gap-3 rounded-2xl border p-4 shadow-xs sm:flex-row sm:items-center sm:justify-between ${
              totalDevolvidasProad > 0
                ? "border-amber-300 bg-gradient-to-r from-amber-50 to-orange-50"
                : "border-blue-200 bg-gradient-to-r from-blue-50 to-indigo-50"
            }`}
          >
            <div className="flex items-center gap-3">
              <div
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white ${
                  totalDevolvidasProad > 0 ? "bg-amber-600" : "bg-[#003366]"
                }`}
              >
                <ArrowRightLeft className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  {totalPendentesDistribuicao > 0 && totalDevolvidasProad > 0
                    ? `${totalPendentesDistribuicao} demanda(s) compilada(s) aguardando encaminhamento e ${totalDevolvidasProad} devolvida(s) por Setores Técnicos`
                    : totalDevolvidasProad > 0
                      ? `${totalDevolvidasProad} demanda(s) devolvida(s) por Setores Técnicos aguardando redistribuição`
                      : `${totalPendentesDistribuicao} demanda(s) compilada(s) do PCA ${pcaAno} aguardando encaminhamento`}
                </h2>
                <p className="text-xs text-slate-600">
                  Confirme ou ajuste o encaminhamento por demanda compilada do PCA para os Setores
                  Técnicos responsáveis.
                </p>
              </div>
            </div>
            <Link
              href="/admin/encaminhamento"
              className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#003366] px-4 py-2 text-xs font-bold text-white shadow-xs hover:bg-[#002244] transition"
            >
              <span>Encaminhamento aos Setores</span>
              <ArrowRightLeft className="h-3.5 w-3.5" />
            </Link>
          </div>
        )}
        <h1 className="text-lg font-semibold text-slate-900">
          Aprovação de DFDs ({pendentes.length} pendentes)
        </h1>
        <p className="text-sm text-slate-500">
          A cota orçamentária já é reservada assim que o DFD é enviado, mesmo antes da aprovação.
        </p>

        <PendentesTabela
          pendentes={pendentes.map((d) => {
            const contagemPorSetor = new Map<string, number>();
            for (const it of d.itens ?? []) {
              const cat = it.categoria;
              const nomeSetor =
                cat?.setorTecnico?.nome ||
                (cat?.fluxoContinuo ? "SDHP / PROAD (Fluxo Contínuo)" : "Sem setor");
              contagemPorSetor.set(nomeSetor, (contagemPorSetor.get(nomeSetor) ?? 0) + 1);
            }
            const setoresDetalhados = [...contagemPorSetor.entries()].map(([nome, qtdItens]) => ({
              nome,
              qtdItens,
            }));
            const setorTecnicoNome =
              setoresDetalhados.length === 0
                ? "—"
                : setoresDetalhados.length === 1
                  ? setoresDetalhados[0].nome
                  : setoresDetalhados.map((s) => `${s.nome} (${s.qtdItens})`).join(" + ");

            return {
              id: d.id,
              ano: d.ano,
              numero: d.numero,
              descricaoSumaria: d.descricaoSumaria || "DFD sem descrição",
              unidadeNome: d.unidade?.nome || "Unidade não identificada",
              setorTecnicoNome,
              setoresDetalhados,
              processoSeiOrigem: d.processoSeiOrigem,
              idSeiDfdOrigem: d.idSeiDfdOrigem,
              prioridadeFrase: d.prioridade?.frase || "Prioridade não definida",
              totalItens: d.itens?.length || 0,
              totalValor: (d.itens || []).reduce((s, it) => s + Number(it.valorTotal || 0), 0),
              enviadoParaAprovacaoEm: d.enviadoParaAprovacaoEm,
            };
          })}
        />

        {historico.length > 0 && (
          <HistoricoAprovacaoTabela
            historico={historico.map((d) => ({
              id: d.id,
              descricaoSumaria: d.descricaoSumaria || "DFD sem descrição",
              unidadeNome: d.unidade?.nome || "—",
              status: d.status,
              motivoReprovacao: d.motivoReprovacao,
              updatedAtIso: d.updatedAt.toISOString(),
            }))}
          />
        )}
      </div>
    );
  } catch (error: any) {
    console.error("[AdminAprovacaoPage] Erro ao carregar DFDs para aprovação:", error);
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-lg font-semibold text-slate-900">Aprovação de DFDs</h1>
          <p className="text-sm text-slate-500">Painel administrativo de aprovação da PROAD</p>
        </div>

        <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-6 shadow-sm">
          <div className="flex items-start gap-3">
            <AlertCircle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
            <div className="space-y-2">
              <h2 className="text-sm font-semibold text-amber-900">
                Instabilidade temporária ao carregar a lista de aprovação
              </h2>
              <p className="text-xs text-amber-800 leading-relaxed">
                O banco de dados do PCA está concluindo uma sincronização de esquema ou inicializando a conexão.
                Tente recarregar a página em alguns instantes.
              </p>
              {error?.message && (
                <p className="font-mono text-[11px] text-amber-700 bg-white/70 p-2 rounded border border-amber-200/60 break-all">
                  Detalhe: {error.message}
                </p>
              )}
              <div className="pt-2">
                <Link
                  href="/"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#003366] px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-[#002244]"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Recarregar página</span>
                </Link>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }
}
