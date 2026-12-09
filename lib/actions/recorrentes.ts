"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { exigirAdmin } from "@/lib/auth";
import {
  aplicarCargaInicialRecorrentesConciliada,
  gerarRascunhosRecorrentesParaPca,
  podeGerarRecorrentesNoPca,
  verificarConflitoVisibilidadeRecorrente,
} from "@/lib/demandas-recorrentes";
import type {
  Enquadramento,
  ModoReplicacaoRecorrente,
  TipoDemanda,
} from "@prisma/client";

export interface ResultadoRecorrenteAction {
  ok?: boolean;
  erro?: string;
  mensagem?: string;
  criados?: number;
  jaExistentes?: number;
  atualizados?: number;
}

function getSgcInteropConfig() {
  const sgcBaseUrl = (
    process.env.SGC_API_URL || "https://sgc-uern.vercel.app"
  ).replace(/\/$/, "");
  const serviceKey =
    process.env.PROAD_SERVICE_KEY ||
    "proad_interop_internal_service_key_2026_uern";
  return { sgcBaseUrl, serviceKey };
}

function parseDateSafe(val: unknown): Date | null {
  if (!val) return null;
  const d = new Date(String(val));
  return Number.isNaN(d.getTime()) ? null : d;
}

export async function salvarDemandaRecorrenteAction(dados: {
  id?: string | null;
  categoriaId: string;
  unidadeId: string;
  titulo: string;
  justificativaBase?: string | null;
  tipoDemanda: TipoDemanda;
  enquadramentoPadrao: Enquadramento;
  modoReplicacao: ModoReplicacaoRecorrente;
  valorReferencia?: number | null;
  origemDfdId?: string | null;
  ativo?: boolean;
  observacoes?: string | null;
  liberarVisibilidadeCategoria?: boolean;
}): Promise<ResultadoRecorrenteAction> {
  await exigirAdmin();

  const titulo = dados.titulo.trim();
  if (!dados.categoriaId) return { erro: "Selecione a categoria." };
  if (!dados.unidadeId) return { erro: "Selecione a unidade demandante." };
  if (titulo.length < 3) {
    return { erro: "Informe um título/objeto descritivo (mínimo 3 caracteres)." };
  }

  const categoria = await prisma.categoria.findUnique({
    where: { id: dados.categoriaId },
    include: { unidadesRestritas: { select: { id: true } } },
  });
  if (!categoria) return { erro: "Categoria não encontrada." };

  const unidade = await prisma.unidade.findUnique({
    where: { id: dados.unidadeId },
    select: { id: true, nome: true },
  });
  if (!unidade) return { erro: "Unidade demandante não encontrada." };

  // Se houver conflito de visibilidade e o admin marcou "liberar", ajusta a visibilidade da categoria
  const temConflito = verificarConflitoVisibilidadeRecorrente(categoria, unidade.id);
  if (temConflito && dados.liberarVisibilidadeCategoria) {
    if (categoria.restricaoModo === "SOMENTE") {
      await prisma.categoria.update({
        where: { id: categoria.id },
        data: { unidadesRestritas: { connect: { id: unidade.id } } },
      });
    } else if (categoria.restricaoModo === "EXCETO") {
      await prisma.categoria.update({
        where: { id: categoria.id },
        data: { unidadesRestritas: { disconnect: { id: unidade.id } } },
      });
    }
  }

  // Se veio de um DFD de origem e o valorReferencia não foi informado, calcula da origem
  let valorReferenciaFinal =
    dados.valorReferencia != null && !Number.isNaN(dados.valorReferencia)
      ? dados.valorReferencia
      : null;
  let justificativaFinal = dados.justificativaBase?.trim() || null;

  if (dados.origemDfdId && (valorReferenciaFinal === null || !justificativaFinal)) {
    const origem = await prisma.dfd.findUnique({
      where: { id: dados.origemDfdId },
      include: {
        itens: { select: { categoriaId: true, valorTotal: true, excluidoTecnicamente: true } },
      },
    });
    if (origem) {
      if (!justificativaFinal && origem.justificativa) {
        justificativaFinal = origem.justificativa;
      }
      if (valorReferenciaFinal === null) {
        const daCat = origem.itens.filter(
          (it) => it.categoriaId === dados.categoriaId && !it.excluidoTecnicamente,
        );
        const base =
          daCat.length > 0
            ? daCat
            : origem.itens.filter((it) => !it.excluidoTecnicamente);
        valorReferenciaFinal = base.reduce((s, it) => s + Number(it.valorTotal), 0);
      }
    }
  }

  const payload = {
    categoriaId: dados.categoriaId,
    unidadeId: dados.unidadeId,
    titulo,
    justificativaBase: justificativaFinal,
    tipoDemanda: dados.tipoDemanda,
    enquadramentoPadrao: dados.enquadramentoPadrao,
    modoReplicacao: dados.modoReplicacao,
    valorReferencia: valorReferenciaFinal,
    origemDfdId: dados.origemDfdId || null,
    ativo: dados.ativo ?? true,
    observacoes: dados.observacoes?.trim() || null,
  };

  if (dados.id) {
    await prisma.demandaRecorrente.update({
      where: { id: dados.id },
      data: payload,
    });
  } else {
    const maxOrdem = await prisma.demandaRecorrente.aggregate({
      _max: { ordem: true },
    });
    await prisma.demandaRecorrente.create({
      data: {
        ...payload,
        ordem: (maxOrdem._max.ordem ?? 0) + 1,
      },
    });
  }

  revalidatePath("/admin/recorrentes");
  revalidatePath("/admin/categorias");
  revalidatePath("/admin/pca");
  return {
    ok: true,
    mensagem: dados.id
      ? "Demanda recorrente atualizada com sucesso."
      : "Demanda recorrente vinculada com sucesso (será gerada em rascunho nos próximos PCAs a partir de 2028).",
  };
}

export async function alternarAtivoRecorrenteAction(
  id: string,
  ativo: boolean,
): Promise<ResultadoRecorrenteAction> {
  await exigirAdmin();
  await prisma.demandaRecorrente.update({
    where: { id },
    data: { ativo },
  });
  revalidatePath("/admin/recorrentes");
  revalidatePath("/admin/pca");
  return { ok: true };
}

export async function alternarTodosCategoriaRecorrenteAction(
  categoriaId: string,
  ativo: boolean,
): Promise<ResultadoRecorrenteAction> {
  await exigirAdmin();
  await prisma.demandaRecorrente.updateMany({
    where: { categoriaId },
    data: { ativo },
  });
  revalidatePath("/admin/recorrentes");
  revalidatePath("/admin/pca");
  return { ok: true };
}

export async function liberarUnidadeNaCategoriaAction(
  categoriaId: string,
  unidadeId: string,
): Promise<ResultadoRecorrenteAction> {
  await exigirAdmin();
  const categoria = await prisma.categoria.findUnique({
    where: { id: categoriaId },
    select: { id: true, restricaoModo: true },
  });
  if (!categoria) return { erro: "Categoria não encontrada." };

  if (categoria.restricaoModo === "SOMENTE") {
    await prisma.categoria.update({
      where: { id: categoria.id },
      data: { unidadesRestritas: { connect: { id: unidadeId } } },
    });
  } else if (categoria.restricaoModo === "EXCETO") {
    await prisma.categoria.update({
      where: { id: categoria.id },
      data: { unidadesRestritas: { disconnect: { id: unidadeId } } },
    });
  }
  revalidatePath("/admin/recorrentes");
  revalidatePath("/admin/categorias");
  return { ok: true, mensagem: "Unidade liberada na visibilidade da categoria." };
}

export async function excluirDemandaRecorrenteAction(
  id: string,
): Promise<ResultadoRecorrenteAction> {
  await exigirAdmin();
  await prisma.demandaRecorrente.delete({ where: { id } });
  revalidatePath("/admin/recorrentes");
  revalidatePath("/admin/pca");
  return { ok: true, mensagem: "Modelo recorrente removido (DFDs já gerados não são excluídos)." };
}

export async function sincronizarRecorrentesNoPcaAction(
  ano: number,
): Promise<ResultadoRecorrenteAction> {
  const sessao = await exigirAdmin();
  const pca = await prisma.pca.findUnique({ where: { ano } });
  if (!pca) return { erro: `PCA ${ano} não encontrado.` };

  const checagem = podeGerarRecorrentesNoPca(pca);
  if (!checagem.permitido) return { erro: checagem.motivo };

  const res = await gerarRascunhosRecorrentesParaPca(ano, sessao.id);
  revalidatePath("/admin/pca");
  revalidatePath("/admin/demandas");
  revalidatePath("/");

  return {
    ok: true,
    criados: res.criados,
    jaExistentes: res.jaExistentes,
    mensagem:
      res.criados > 0
        ? `${res.criados} rascunho(s) recorrente(s) gerado(s) para o PCA ${ano} (${res.jaExistentes} já existentes mantidos intactos).`
        : `Todos os ${res.jaExistentes} modelos recorrentes ativos já possuem rascunho no PCA ${ano}.`,
  };
}

export async function aplicarCargaInicialRecorrentesAction(): Promise<ResultadoRecorrenteAction> {
  await exigirAdmin();
  const res = await aplicarCargaInicialRecorrentesConciliada();
  revalidatePath("/admin/recorrentes");
  revalidatePath("/admin/categorias");
  revalidatePath("/admin/pca");
  return {
    ok: true,
    criados: res.criados,
    jaExistentes: res.jaExistentes,
    mensagem: `Carga conciliada aplicada: ${res.criados} modelo(s) cadastrado(s), ${res.jaExistentes} já existente(s), ${res.ajustesCatalogo.length} ajuste(s) no catálogo.`,
  };
}

/**
 * Vincula ou desvincula uma Demanda Recorrente do PCA a um Contrato ativo
 * ou Rascunho de Contrato no SGC (ponte bidirecional PCA ↔ SGC).
 */
export async function vincularSgcDemandaRecorrenteAction(
  recorrenteId: string,
  alvo: { alvoTipo: "CONTRATO" | "RASCUNHO"; alvoId: string } | null,
): Promise<ResultadoRecorrenteAction> {
  await exigirAdmin();

  const rec = await prisma.demandaRecorrente.findUnique({
    where: { id: recorrenteId },
    include: {
      categoria: { select: { nome: true } },
      unidade: { select: { nome: true } },
    },
  });
  if (!rec) return { erro: "Demanda recorrente não encontrada." };

  const { sgcBaseUrl, serviceKey } = getSgcInteropConfig();

  // Desvincular anterior no SGC se houver vínculo prévio (ou se alvo === null)
  const alvoAnteriorTipo = rec.sgcContratoId
    ? "CONTRATO"
    : rec.sgcRascunhoId
      ? "RASCUNHO"
      : null;
  const alvoAnteriorId = rec.sgcContratoId || rec.sgcRascunhoId || null;

  if (
    alvoAnteriorTipo &&
    alvoAnteriorId &&
    (!alvo || alvo.alvoId !== alvoAnteriorId || alvo.alvoTipo !== alvoAnteriorTipo)
  ) {
    try {
      await fetch(
        `${sgcBaseUrl}/api/integracao/pca/vincular-recorrente?alvoTipo=${alvoAnteriorTipo}&alvoId=${encodeURIComponent(
          alvoAnteriorId,
        )}&pcaRecorrenteId=${encodeURIComponent(rec.id)}`,
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${serviceKey}` },
          cache: "no-store",
        },
      );
    } catch (err) {
      console.warn("[PCA -> SGC] Aviso ao desvincular alvo anterior:", err);
    }
  }

  if (!alvo) {
    await prisma.demandaRecorrente.update({
      where: { id: rec.id },
      data: {
        sgcContratoId: null,
        sgcRascunhoId: null,
        sgcOrigemVinculo: null,
        sgcNumeroContrato: null,
        sgcProcessoSei: null,
        sgcFornecedorNome: null,
        sgcFornecedorCnpj: null,
        sgcStatusContrato: null,
        sgcVigenciaInicio: null,
        sgcVigenciaFim: null,
        sgcValorAnualizado: null,
        sgcAnosVigencia: null,
        sgcSincronizadoEm: null,
      },
    });
    revalidatePath("/admin/recorrentes");
    revalidatePath("/admin/pca");
    return {
      ok: true,
      mensagem: `Vínculo com o SGC removido da demanda "${rec.titulo}".`,
    };
  }

  // Envia vínculo bidirecional ao SGC e obtém snapshot atualizado
  let snapshot: any = null;
  try {
    const resSgc = await fetch(
      `${sgcBaseUrl}/api/integracao/pca/vincular-recorrente`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${serviceKey}`,
        },
        body: JSON.stringify({
          alvoTipo: alvo.alvoTipo,
          alvoId: alvo.alvoId,
          pcaRecorrenteId: rec.id,
          pcaRecorrenteTitulo: rec.titulo,
          pcaRecorrenteCategoria: rec.categoria.nome,
          pcaRecorrenteUnidade: rec.unidade.nome,
        }),
        cache: "no-store",
      },
    );
    const dataSgc = await resSgc.json().catch(() => ({}));
    if (!resSgc.ok || !dataSgc.snapshot) {
      return {
        erro:
          dataSgc.error ||
          `Não foi possível registrar o vínculo no SGC (HTTP ${resSgc.status}).`,
      };
    }
    snapshot = dataSgc.snapshot;
  } catch (err: any) {
    return {
      erro: `Falha de comunicação com o SGC: ${err?.message || "servidor indisponível"}.`,
    };
  }

  await prisma.demandaRecorrente.update({
    where: { id: rec.id },
    data: {
      sgcContratoId: snapshot.contratoId ? String(snapshot.contratoId) : null,
      sgcRascunhoId: snapshot.rascunhoId ? String(snapshot.rascunhoId) : null,
      sgcOrigemVinculo: snapshot.origem === "RASCUNHO" ? "RASCUNHO" : "CONTRATO",
      sgcNumeroContrato: snapshot.numeroContrato
        ? String(snapshot.numeroContrato)
        : null,
      sgcProcessoSei: snapshot.processoSeiMae
        ? String(snapshot.processoSeiMae)
        : null,
      sgcFornecedorNome: snapshot.fornecedorNome
        ? String(snapshot.fornecedorNome)
        : null,
      sgcFornecedorCnpj: snapshot.fornecedorCnpj
        ? String(snapshot.fornecedorCnpj)
        : null,
      sgcStatusContrato: snapshot.statusContrato
        ? String(snapshot.statusContrato)
        : null,
      sgcVigenciaInicio: parseDateSafe(snapshot.vigenciaInicio),
      sgcVigenciaFim: parseDateSafe(snapshot.vigenciaFim),
      sgcValorAnualizado:
        snapshot.valorAnualizado != null && !Number.isNaN(Number(snapshot.valorAnualizado))
          ? Number(snapshot.valorAnualizado)
          : null,
      sgcAnosVigencia:
        snapshot.anosVigenciaAcumulados != null &&
        !Number.isNaN(Number(snapshot.anosVigenciaAcumulados))
          ? Number(snapshot.anosVigenciaAcumulados)
          : null,
      sgcSincronizadoEm: new Date(),
    },
  });

  revalidatePath("/admin/recorrentes");
  revalidatePath("/admin/pca");
  return {
    ok: true,
    mensagem: `Vínculo bidirecional estabelecido com ${
      snapshot.origem === "RASCUNHO" ? "Rascunho" : "Contrato"
    } ${snapshot.numeroContrato || ""} (${snapshot.fornecedorNome || "SGC"}).`,
  };
}

/**
 * Sincroniza em lote todas as Demandas Recorrentes vinculadas ao SGC
 * (atualiza vigência, valor anualizado, status e promove rascunhos efetivados).
 */
export async function sincronizarTodasRecorrentesComSgcAction(): Promise<ResultadoRecorrenteAction> {
  await exigirAdmin();
  const { sgcBaseUrl, serviceKey } = getSgcInteropConfig();

  let dataSgc: any = null;
  try {
    const res = await fetch(
      `${sgcBaseUrl}/api/integracao/contratos-continuos?incluirTodosAtivos=1&incluirRascunhos=1`,
      {
        headers: { Authorization: `Bearer ${serviceKey}` },
        cache: "no-store",
      },
    );
    if (!res.ok) {
      return { erro: `SGC retornou erro HTTP ${res.status} ao sincronizar.` };
    }
    dataSgc = await res.json();
  } catch (err: any) {
    return {
      erro: `Não foi possível consultar o SGC agora: ${err?.message || "sem resposta"}.`,
    };
  }

  const contratos: any[] = dataSgc.todosContratosContinuados || dataSgc.contratos || [];
  const rascunhos: any[] = dataSgc.rascunhosDisponiveis || [];

  const contratoPorId = new Map(contratos.map((c) => [String(c.id), c]));
  const contratoPorRecId = new Map(
    contratos
      .filter((c) => c.pcaRecorrenteId)
      .map((c) => [String(c.pcaRecorrenteId), c]),
  );
  const rascunhoPorId = new Map(rascunhos.map((r) => [String(r.id), r]));

  const vinculadas = await prisma.demandaRecorrente.findMany({
    where: {
      OR: [
        { sgcContratoId: { not: null } },
        { sgcRascunhoId: { not: null } },
      ],
    },
  });

  let atualizados = 0;
  for (const rec of vinculadas) {
    // 1. Verifica se há contrato ativo direto ou recém-promovido
    const cAtivo =
      (rec.sgcContratoId ? contratoPorId.get(rec.sgcContratoId) : null) ||
      contratoPorRecId.get(rec.id) ||
      null;

    if (cAtivo) {
      await prisma.demandaRecorrente.update({
        where: { id: rec.id },
        data: {
          sgcContratoId: String(cAtivo.id),
          sgcRascunhoId: null,
          sgcOrigemVinculo: "CONTRATO",
          sgcNumeroContrato: cAtivo.numeroContrato || rec.sgcNumeroContrato,
          sgcProcessoSei: cAtivo.processoSeiMae || rec.sgcProcessoSei,
          sgcFornecedorNome: cAtivo.fornecedor?.razaoSocial || rec.sgcFornecedorNome,
          sgcFornecedorCnpj: cAtivo.fornecedor?.cnpj || rec.sgcFornecedorCnpj,
          sgcStatusContrato: cAtivo.status || "ATIVO",
          sgcVigenciaInicio: parseDateSafe(cAtivo.vigenciaInicio) ?? rec.sgcVigenciaInicio,
          sgcVigenciaFim: parseDateSafe(cAtivo.vigenciaFim) ?? rec.sgcVigenciaFim,
          sgcValorAnualizado:
            cAtivo.valorAnualizadoEstimado != null
              ? Number(cAtivo.valorAnualizadoEstimado)
              : rec.sgcValorAnualizado,
          sgcAnosVigencia:
            cAtivo.anosVigenciaAcumulados != null
              ? Number(cAtivo.anosVigenciaAcumulados)
              : rec.sgcAnosVigencia,
          sgcSincronizadoEm: new Date(),
        },
      });
      atualizados++;
      continue;
    }

    // 2. Verifica rascunho ainda em andamento
    if (rec.sgcRascunhoId) {
      const rObj = rascunhoPorId.get(rec.sgcRascunhoId);
      if (rObj) {
        await prisma.demandaRecorrente.update({
          where: { id: rec.id },
          data: {
            sgcOrigemVinculo: "RASCUNHO",
            sgcNumeroContrato: rObj.numeroContrato || rec.sgcNumeroContrato,
            sgcProcessoSei: rObj.processoSeiMae || rec.sgcProcessoSei,
            sgcFornecedorNome: rObj.fornecedorNome || rec.sgcFornecedorNome,
            sgcFornecedorCnpj: rObj.fornecedorCnpj || rec.sgcFornecedorCnpj,
            sgcStatusContrato: "RASCUNHO",
            sgcVigenciaInicio: parseDateSafe(rObj.vigenciaInicio) ?? rec.sgcVigenciaInicio,
            sgcVigenciaFim: parseDateSafe(rObj.vigenciaFim) ?? rec.sgcVigenciaFim,
            sgcValorAnualizado:
              rObj.valorAnualizadoEstimado != null
                ? Number(rObj.valorAnualizadoEstimado)
                : rec.sgcValorAnualizado,
            sgcAnosVigencia:
              rObj.anosVigencia != null ? Number(rObj.anosVigencia) : rec.sgcAnosVigencia,
            sgcSincronizadoEm: new Date(),
          },
        });
        atualizados++;
      }
    }
  }

  revalidatePath("/admin/recorrentes");
  revalidatePath("/admin/pca");
  return {
    ok: true,
    atualizados,
    mensagem:
      vinculadas.length === 0
        ? "Nenhuma demanda recorrente está vinculada ao SGC ainda. Use o botão \"Vincular SGC\" nas linhas desejadas."
        : `Sincronização concluída: ${atualizados} de ${vinculadas.length} demanda(s) recorrente(s) atualizada(s) com o SGC.`,
  };
}
