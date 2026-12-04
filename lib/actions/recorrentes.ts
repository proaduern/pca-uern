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
