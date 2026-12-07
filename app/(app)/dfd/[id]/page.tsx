import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { obterSessao } from "@/lib/auth";
import { brl, formatarData, formatarDataHora } from "@/lib/formato";
import { categoriaVisivelPara, itemCatalogoVisivelPara } from "@/lib/visibilidade";
import { resolverFaseItemDfd } from "@/lib/fase-item";
import { numeroFormatado } from "@/lib/pdf/dfd-dados";
import DadosGeraisForm from "./DadosGeraisForm";
import ItemForm from "./ItemForm";
import AcoesDfd from "./AcoesDfd";
import RemoverItemBotao from "./RemoverItemBotaoClient";
import EditarItemModal from "./EditarItemModal";
import ItemFaseDetalhe from "./ItemFaseDetalhe";
import TrocaOPPainel from "./TrocaOPPainel";

export default async function DfdDetalhePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const sessao = await obterSessao();
  if (!sessao) return null;

  const dfd = await prisma.dfd.findUnique({
    where: { id },
    include: {
      itens: {
        include: {
          categoria: { include: { setorTecnico: { select: { nome: true } } } },
          substituicaoPor: { select: { nome: true } },
          trocaOP: true,
        },
        orderBy: { createdAt: "asc" },
      },
      unidade: true,
      setorInterno: true,
    },
  });
  if (!dfd) notFound();

  if (sessao.tipo === "UNIDADE" && dfd.unidadeId !== sessao.id) notFound();
  if (sessao.tipo === "SETOR_INTERNO" && dfd.setorInternoId !== sessao.id) notFound();

  const editavel = dfd.status === "RASCUNHO" || dfd.status === "REPROVADO";
  const modoAdmin = sessao.tipo === "ADMIN";
  const modoUnidade = sessao.tipo === "UNIDADE";
  const modoSetorInterno = sessao.tipo === "SETOR_INTERNO";

  const permissaoEdicao = sessao.permissoes ? sessao.permissoes.podeEditarDfd : true;
  const permissaoEnvio = sessao.permissoes ? sessao.permissoes.podeEnviarDfd : true;
  const permissaoExclusao = sessao.permissoes ? sessao.permissoes.podeExcluirDfd : true;

  // Uma vez enviado para a unidade revisar, o setor interno perde a edição
  // até ela reabrir (reabrirParaSetorAction) — ver obterDfdParaEdicaoOuErro.
  const bloqueadoParaSetor = modoSetorInterno && !!dfd.enviadoParaUnidadeEm;
  const podeEditarAutor =
    editavel && ((modoUnidade && permissaoEdicao) || (modoSetorInterno && !bloqueadoParaSetor));
  // A PROAD pode editar o DFD em qualquer status — uma edição em um DFD já
  // aprovado o devolve para "aguardando aprovação" (ver reverterAprovacaoSeNecessario).
  const podeEditar = podeEditarAutor || modoAdmin;

  const [tipificacoes, prioridades, todasCategorias, todosItensCatalogo] = await Promise.all([
    prisma.tipificacao.findMany({ orderBy: { nome: "asc" } }),
    prisma.prioridade.findMany({ orderBy: { frase: "asc" } }),
    prisma.categoria.findMany({
      where: { ativa: true },
      include: { unidadesRestritas: { select: { id: true } } },
      orderBy: { nome: "asc" },
    }),
    prisma.itemCatalogo.findMany({
      where: { ativo: true },
      include: { categoria: { include: { unidadesRestritas: { select: { id: true } } } }, unidadesRestritas: { select: { id: true } } },
    }),
  ]);

  const categorias = todasCategorias.filter((c) => categoriaVisivelPara(c, dfd.unidadeId));
  const itensCatalogo = todosItensCatalogo.filter(
    (it) => categoriaVisivelPara(it.categoria, dfd.unidadeId) && itemCatalogoVisivelPara(it, it.categoria, dfd.unidadeId),
  );

  // Mapa de especificações técnicas cadastradas no catálogo (somente exibido sob clique no item já incluído no DFD)
  const mapaDescricaoCatalogo = new Map<string, string>();
  for (const ic of todosItensCatalogo) {
    if (!ic.descricaoTecnica?.trim()) continue;
    const nomeNorm = ic.item.trim().toLowerCase();
    mapaDescricaoCatalogo.set(`${ic.categoriaId}::${nomeNorm}`, ic.descricaoTecnica.trim());
    if (!mapaDescricaoCatalogo.has(nomeNorm)) {
      mapaDescricaoCatalogo.set(nomeNorm, ic.descricaoTecnica.trim());
    }
  }

  const itensAtivos = dfd.itens.filter((it) => !it.excluidoTecnicamente);
  const total = itensAtivos.reduce((s, it) => s + Number(it.valorTotal), 0);

  const fasePadraoNaoAprovado = {
    label:
      dfd.status === "AGUARDANDO_APROVACAO"
        ? "DFD Aguardando Aprovação da PROAD"
        : dfd.status === "REPROVADO"
          ? "DFD Devolvido para Ajustes"
          : "DFD em Rascunho",
    badge: (dfd.status === "REPROVADO" ? "danger" : "neutral") as
      | "ok"
      | "warn"
      | "danger"
      | "neutral",
    executado: false,
  };

  const faseExcluidoTecnicamente = {
    label: "Excluído tecnicamente (registro preservado para auditoria)",
    badge: "danger" as const,
    executado: false,
  };

  const fasesEntries: (readonly [string, typeof fasePadraoNaoAprovado])[] = [];
  if (dfd.status === "APROVADO") {
    const ativosParaResolver = dfd.itens.filter((it) => !it.excluidoTecnicamente);
    for (const it of dfd.itens) {
      if (it.excluidoTecnicamente) {
        fasesEntries.push([it.id, faseExcluidoTecnicamente] as const);
      }
    }
    const BATCH_SIZE = 15;
    for (let i = 0; i < ativosParaResolver.length; i += BATCH_SIZE) {
      const lote = ativosParaResolver.slice(i, i + BATCH_SIZE);
      const resLote = await Promise.all(
        lote.map(async (it) => [it.id, await resolverFaseItemDfd(it.id)] as const),
      );
      fasesEntries.push(...resLote);
    }
  } else {
    for (const it of dfd.itens) {
      fasesEntries.push([
        it.id,
        it.excluidoTecnicamente ? faseExcluidoTecnicamente : fasePadraoNaoAprovado,
      ] as const);
    }
  }
  const fasesPorItem = Object.fromEntries(fasesEntries);

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-lg font-semibold text-slate-900">
          {dfd.descricaoSumaria || "Novo DFD"}
        </h1>
        <p className="text-xs text-slate-400">DFD nº {numeroFormatado(dfd)}</p>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <span className="inline-block rounded-full bg-slate-100 px-2 py-1 text-xs text-slate-700">
            {dfd.status}
          </span>
          {dfd.geradoAutomaticamente && (
            <span
              className={`inline-block rounded-full px-2.5 py-1 text-xs font-semibold ${
                dfd.revisadoAposGeracao
                  ? "bg-sky-100 text-sky-800"
                  : "bg-amber-100 text-amber-900"
              }`}
            >
              {dfd.revisadoAposGeracao
                ? "Demanda Recorrente (revisada)"
                : "Demanda Recorrente — Revisar antes de enviar"}
            </span>
          )}
        </div>
        {dfd.geradoAutomaticamente && editavel && (
          <div className="mt-3 rounded-2xl border border-sky-200 bg-sky-50 px-4 py-3 text-xs text-sky-950">
            <p className="font-semibold">
              Demanda Recorrente gerada automaticamente para o PCA {dfd.ano}
            </p>
            <p className="mt-1 leading-relaxed text-sky-900">
              Este rascunho foi pré-preenchido com os dados e itens de referência do PCA
              anterior para evitar retrabalho e esquecimento. Confira e atualize
              quantidades, valores estimados, datas e justificativa para {dfd.ano}. Caso
              esta demanda não seja necessária neste exercício, você pode excluí-la
              normalmente.
            </p>
          </div>
        )}
        {dfd.status === "REPROVADO" && (
          <p className="mt-2 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">
            Reprovado pela PROAD. Motivo: {dfd.motivoReprovacao}. Ajuste o que for necessário e
            reenvie.
          </p>
        )}
        {(modoUnidade || modoAdmin) && dfd.setorInterno && (
          <p className="mt-1 text-xs text-slate-500">
            DFD gerado na Unidade {dfd.unidade.nome}, por setor interno {dfd.setorInterno.nome}
          </p>
        )}
      </div>

      {modoAdmin && (
        <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">
          Você está editando como PROAD. Se este DFD já estiver aprovado, qualquer alteração o
          devolve para &quot;aguardando aprovação&quot;.
        </p>
      )}

      <DadosGeraisForm
        dfd={{
          id: dfd.id,
          ano: dfd.ano,
          descricaoSumaria: dfd.descricaoSumaria,
          tipificacaoId: dfd.tipificacaoId,
          prioridadeId: dfd.prioridadeId,
          justificativa: dfd.justificativa,
          tipoDemanda: dfd.tipoDemanda,
          dataRenovacao: dfd.dataRenovacao,
          dataEntrega: dfd.dataEntrega,
          processoSeiOrigem: dfd.processoSeiOrigem,
          idSeiDfdOrigem: dfd.idSeiDfdOrigem,
        }}
        tipificacoes={tipificacoes}
        prioridades={prioridades}
        podeEditar={podeEditar}
        modoAdmin={modoAdmin}
      />

      <section className="space-y-3 rounded-2xl border border-slate-100 bg-white shadow-sm p-4">
        <h2 className="text-sm font-semibold text-slate-900">Itens ({dfd.itens.length})</h2>

        {dfd.itens.map((it) => {
          const nomeExibicao = it.itemCatalogoNome || it.itemNomeLivre || "(sem nome)";
          const nomeNorm = nomeExibicao.trim().toLowerCase();
          const especificacaoCatalogo =
            mapaDescricaoCatalogo.get(`${it.categoriaId}::${nomeNorm}`) ??
            mapaDescricaoCatalogo.get(nomeNorm) ??
            null;

          return (
          <div key={it.id} className="rounded-md border border-slate-200 p-3 text-sm">
            <div className="flex items-start justify-between gap-3">
              <div>
                {especificacaoCatalogo ? (
                  <details className="group">
                    <summary className="cursor-pointer list-none font-medium text-slate-900 hover:text-[#003366]">
                      <span>{nomeExibicao}</span>
                      <span className="ml-2 inline-block rounded-md border border-blue-200 bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-[#003366] group-open:bg-[#003366] group-open:text-white transition">
                        Ver especificação técnica
                      </span>
                    </summary>
                    <div className="mt-2 rounded-xl border border-blue-200 bg-blue-50/50 p-3 text-xs text-slate-700 whitespace-pre-wrap">
                      <div className="mb-1 text-[10px] font-bold uppercase tracking-wide text-[#003366]">
                        Especificação Técnica Vinculada (Catálogo UERN)
                      </div>
                      {especificacaoCatalogo}
                    </div>
                  </details>
                ) : (
                  <p className="font-medium text-slate-900">{nomeExibicao}</p>
                )}
                <p className="text-xs text-slate-500">
                  {it.categoria.nome} · {it.tipo === "MATERIAL" ? "Material" : "Serviço"}
                  {it.categoria.setorTecnico?.nome
                    ? ` · Setor Técnico: ${it.categoria.setorTecnico.nome}`
                    : ""}
                  {" · "}Enquadramento: {it.enquadramento}
                  {it.quantidade ? ` · Qtd: ${it.quantidade}` : ""}
                </p>
                {it.enquadramento === "RECURSOS_EXTRA" && (
                  <p className="text-xs text-slate-500">
                    Agência: {it.recursoExtraAgencia} · Conta: {it.recursoExtraConta}
                  </p>
                )}
                {it.excluidoTecnicamente && (
                  <div className="mt-2 rounded-lg border border-red-200 bg-red-50/70 px-3 py-2 text-xs text-red-900 space-y-0.5">
                    <div className="font-semibold">
                      ⛔ Item excluído tecnicamente (não contabilizado no DFD, PCA, PNCP ou Cotas)
                    </div>
                    {it.exclusaoTecnicaJustificativa && (
                      <p className="text-red-800">{it.exclusaoTecnicaJustificativa}</p>
                    )}
                  </div>
                )}
                {it.itemSubstituidoNome && (
                  <div className="mt-2 rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-2 text-xs text-slate-700 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5 font-semibold text-[#003366]">
                      <span>
                        {it.substituicaoPor?.nome
                          ? `🔄 Item substituído pelo Setor Técnico (${it.substituicaoPor.nome})`
                          : "🔄 Item padronizado / mesclado ao catálogo pela PROAD"}
                      </span>
                      {it.substituicaoEm && (
                        <span className="font-normal text-[11px] text-slate-500">
                          • em {formatarDataHora(it.substituicaoEm)}
                        </span>
                      )}
                    </div>
                    <p>
                      <span className="font-medium text-slate-600">
                        Item original demandado pela unidade:
                      </span>{" "}
                      <span className="font-semibold text-slate-800">
                        &ldquo;{it.itemSubstituidoNome}&rdquo;
                      </span>
                      {it.itemSubstituidoTipoBem &&
                        it.tipoBem &&
                        it.itemSubstituidoTipoBem !== it.tipoBem && (
                          <span className="ml-1 text-[11px] text-slate-500">
                            (Classificação ajustada:{" "}
                            {it.itemSubstituidoTipoBem === "CONSUMO" ? "Consumo" : "Permanente"} →{" "}
                            {it.tipoBem === "CONSUMO" ? "Consumo" : "Permanente"})
                          </span>
                        )}
                    </p>
                    {it.substituicaoJustificativa && (
                      <p className="text-[11px] text-slate-600">
                        <span className="font-medium">Registro:</span>{" "}
                        {it.substituicaoJustificativa}
                      </p>
                    )}
                  </div>
                )}
                <p className="mt-1 whitespace-pre-wrap font-mono text-xs italic text-slate-500">
                  {it.correlacao}
                </p>
              </div>
              <div className="text-right">
                <p className="font-semibold text-slate-900">{brl(it.valorTotal)}</p>
                {podeEditar && (
                  <div className="mt-1 flex items-center justify-end gap-3">
                    <EditarItemModal
                      dfdId={dfd.id}
                      item={{
                        id: it.id,
                        tipo: it.tipo,
                        enquadramento: it.enquadramento,
                        convenioNumero: it.convenioNumero,
                        convenioAno: it.convenioAno,
                        emendaParlamentar: it.emendaParlamentar,
                        parlamentarNome: it.parlamentarNome,
                        recursoExtraAgencia: it.recursoExtraAgencia,
                        recursoExtraConta: it.recursoExtraConta,
                        categoriaId: it.categoriaId,
                        categoriaNome: it.categoria.nome,
                        itemCatalogoNome: it.itemCatalogoNome,
                        itemNomeLivre: it.itemNomeLivre,
                        quantidade: it.quantidade != null ? Number(it.quantidade) : null,
                        valorUnit: it.valorUnit != null ? Number(it.valorUnit) : null,
                        valorTotal: Number(it.valorTotal),
                        correlacao: it.correlacao,
                      }}
                      categorias={categorias.map((c) => ({
                        id: c.id,
                        nome: c.nome,
                        tipo: c.tipo,
                        semItem: c.semItem,
                        modoServico: c.modoServico,
                      }))}
                      itensCatalogo={itensCatalogo.map((c) => ({
                        id: c.id,
                        categoriaId: c.categoriaId,
                        item: c.item,
                        valor: Number(c.valor),
                      }))}
                      unidadeElegivelOP={dfd.unidade.elegivelCotaOP}
                      modoAdmin={modoAdmin}
                    />
                    <RemoverItemBotao dfdId={dfd.id} itemId={it.id} modoAdmin={modoAdmin} />
                  </div>
                )}
              </div>
            </div>
            {fasesPorItem[it.id] && (
              <>
                <ItemFaseDetalhe
                  itemId={it.id}
                  fase={fasesPorItem[it.id]}
                  podeConfirmarEntrega={
                    sessao.tipo === "UNIDADE" &&
                    (sessao.permissoes ? sessao.permissoes.podeConfirmarEntrega : true)
                  }
                />
                {sessao.tipo === "UNIDADE" &&
                  it.enquadramento === "OP" &&
                  it.tipo === "MATERIAL" &&
                  !fasesPorItem[it.id].executado && (
                    <TrocaOPPainel
                      itemDfdId={it.id}
                      itemNome={it.itemCatalogoNome ?? it.itemNomeLivre ?? "(sem nome)"}
                      valorAtual={Number(it.valorTotal)}
                      trocaOP={
                        it.trocaOP
                          ? {
                              status: it.trocaOP.status,
                              itemBNome: it.trocaOP.itemBNome,
                              motivo:
                                it.trocaOP.analiseProadInicialMotivo ??
                                it.trocaOP.analiseProadFinalMotivo ??
                                null,
                            }
                          : null
                      }
                      categorias={categorias.map((c) => ({
                        id: c.id,
                        nome: c.nome,
                        tipo: c.tipo,
                        semItem: c.semItem,
                        modoServico: c.modoServico,
                      }))}
                      itensCatalogo={itensCatalogo.map((c) => ({
                        id: c.id,
                        categoriaId: c.categoriaId,
                        item: c.item,
                        categoriaNome: c.categoria.nome,
                        valor: Number(c.valor),
                      }))}
                    />
                  )}
              </>
            )}
          </div>
          );
        })}

        <div className="rounded-md bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-900">
          Total: {brl(total)}
        </div>

        {podeEditar && (
          <ItemForm
            dfdId={dfd.id}
            categorias={categorias.map((c) => ({
              id: c.id,
              nome: c.nome,
              tipo: c.tipo,
              semItem: c.semItem,
              modoServico: c.modoServico,
            }))}
            itensCatalogo={itensCatalogo.map((it) => ({
              id: it.id,
              categoriaId: it.categoriaId,
              item: it.item,
              valor: Number(it.valor),
            }))}
            unidadeElegivelOP={dfd.unidade.elegivelCotaOP}
            modoAdmin={modoAdmin}
            podeSolicitarCatalogo={sessao.permissoes ? sessao.permissoes.podeSolicitarCatalogo : true}
            podeSolicitarCotaGeral={sessao.permissoes ? sessao.permissoes.podeSolicitarCotaGeral : true}
          />
        )}
      </section>

      {dfd.itens.length > 0 && (
        <div className="flex flex-wrap gap-3 rounded-2xl border border-slate-100 bg-white shadow-sm p-4">
          <a
            href={`/dfd/${dfd.id}/pdf`}
            className="rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"
          >
            Baixar DFD (PDF)
          </a>
          <a
            href={`/dfd/${dfd.id}/itens-xlsx`}
            className="rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"
          >
            Baixar itens (XLSX)
          </a>
        </div>
      )}

      {(modoUnidade || modoSetorInterno) && (
        <AcoesDfd
          dfdId={dfd.id}
          podeEditar={podeEditarAutor}
          podeEnviar={modoUnidade ? permissaoEnvio : true}
          podeExcluir={modoUnidade ? permissaoExclusao : true}
          totalItens={dfd.itens.length}
          papel={modoSetorInterno ? "SETOR_INTERNO" : "UNIDADE"}
          mensagemBloqueio={
            bloqueadoParaSetor
              ? `Enviado para revisão da unidade em ${formatarDataHora(dfd.enviadoParaUnidadeEm!)}. Aguarde a liberação para a PROAD.`
              : modoUnidade && !permissaoEdicao && editavel
              ? "Seu perfil de usuário tem acesso apenas de visualização neste DFD."
              : undefined
          }
          podeReabrirParaSetor={modoUnidade && !!dfd.setorInternoId && !!dfd.enviadoParaUnidadeEm && editavel && permissaoEdicao}
          geradoAutomaticamente={dfd.geradoAutomaticamente}
          revisadoAposGeracao={dfd.revisadoAposGeracao}
        />
      )}

      {dfd.dataRenovacao && (
        <p className="text-xs text-slate-400">
          Data prevista de renovação: {formatarData(dfd.dataRenovacao)}
        </p>
      )}
      {dfd.dataEntrega && (
        <p className="text-xs text-slate-400">
          Data pretendida de entrega: {formatarData(dfd.dataEntrega)}
        </p>
      )}
    </div>
  );
}
