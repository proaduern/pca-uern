import { prisma } from "@/lib/prisma";
import { exigirAdminNaPagina } from "@/lib/auth";
import ImportarDfdsForm from "./ImportarDfdsForm";
import DemandasTabelaClient from "./DemandasTabelaClient";

const STATUS_LABEL: Record<string, string> = {
  RASCUNHO: "Rascunho",
  AGUARDANDO_APROVACAO: "Aguardando aprovação",
  APROVADO: "Aprovado",
  REPROVADO: "Reprovado",
};

export default async function DemandasPage() {
  await exigirAdminNaPagina();

  const [dfds, tipificacoes] = await Promise.all([
    prisma.dfd.findMany({
      include: {
        unidade: true,
        prioridade: true,
        itens: { where: { excluidoTecnicamente: false }, select: { id: true, valorTotal: true } },
      },
      orderBy: { createdAt: "desc" },
    }),
    prisma.tipificacao.findMany(),
  ]);
  const nomeTipificacao = (id: string | null) =>
    tipificacoes.find((t) => t.id === id)?.nome ?? "—";

  return (
    <div className="space-y-6">
      <h1 className="text-lg font-semibold text-slate-900">
        Todas as Demandas Lançadas ({dfds.length})
      </h1>
      <p className="text-sm text-slate-500">
        A PROAD pode ver, pesquisar, ordenar e editar qualquer DFD daqui, em qualquer status.
        Editar um DFD já aprovado o devolve para &quot;aguardando aprovação&quot;.
      </p>

      <ImportarDfdsForm />

      <DemandasTabelaClient
        demandas={dfds.map((d) => ({
          id: d.id,
          ano: d.ano,
          numero: d.numero,
          unidadeNome: d.unidade?.nome ?? "—",
          descricaoSumaria: d.descricaoSumaria ?? "",
          tipificacaoNome: nomeTipificacao(d.tipificacaoId),
          prioridadeFrase: d.prioridade?.frase ?? "—",
          qtdItens: d.itens?.length ?? 0,
          valorTotal: (d.itens ?? []).reduce((s, it) => s + Number(it.valorTotal ?? 0), 0),
          status: d.status,
          statusLabel: STATUS_LABEL[d.status] ?? d.status,
          createdAtIso: d.createdAt.toISOString(),
        }))}
      />
    </div>
  );
}
