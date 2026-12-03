"use server";

import { prisma } from "@/lib/prisma";
import { obterSessao } from "@/lib/auth";
import {
  construirTimelineItemDfd,
  construirTimelineItemTecnico,
  type EventoTimeline,
} from "@/lib/fase-item";

export async function obterTimelineItemDfdAction(itemId: string): Promise<EventoTimeline[]> {
  const sessao = await obterSessao();
  if (!sessao) throw new Error("Sessão expirada. Faça login novamente.");
  const item = await prisma.itemDfd.findUniqueOrThrow({ where: { id: itemId }, include: { dfd: true } });
  if (sessao.tipo === "UNIDADE" && item.dfd.unidadeId !== sessao.id) {
    throw new Error("Este item não pertence à sua unidade.");
  }
  if (sessao.tipo === "SETOR_INTERNO" && item.dfd.setorInternoId !== sessao.id) {
    throw new Error("Este item não pertence ao seu setor interno.");
  }
  return construirTimelineItemDfd(itemId);
}

export async function obterTimelineItemTecnicoAction(itemId: string): Promise<EventoTimeline[]> {
  const sessao = await obterSessao();
  if (!sessao) throw new Error("Sessão expirada. Faça login novamente.");
  if (sessao.tipo !== "SETOR_TECNICO" && sessao.tipo !== "ADMIN") {
    throw new Error("Sem permissão para consultar este histórico.");
  }
  return construirTimelineItemTecnico(itemId);
}
