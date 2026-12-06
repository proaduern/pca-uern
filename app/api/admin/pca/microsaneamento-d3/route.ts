import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { obterSessao } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

/**
 * Micro-saneamento D3 aprovado pela PROAD:
 * 1) Residência Univ. Masculina de Patu (PNCP 925543-198/2027) -> RENOVACAO
 * 2) Anuidade ANPROTEC - PROPEG (PNCP 925543-2272027 -> 925543-227/2027)
 */
export async function POST() {
  const sessao = await obterSessao();
  if (!sessao || sessao.tipo !== "ADMIN") {
    return NextResponse.json({ erro: "Acesso restrito à PROAD (ADMIN)." }, { status: 403 });
  }

  const alteracoes: string[] = [];

  // 1. Residência Univ. Masculina de Patu -> RENOVACAO
  const dfdsPatu = await prisma.dfd.findMany({
    where: {
      ano: 2027,
      descricaoSumaria: { contains: "Residência Universitária Masculina", mode: "insensitive" },
      AND: [{ descricaoSumaria: { contains: "Patu", mode: "insensitive" } }],
    },
    select: { id: true, numero: true, descricaoSumaria: true, tipoDemanda: true },
  });

  for (const d of dfdsPatu) {
    if (d.tipoDemanda !== "RENOVACAO") {
      await prisma.dfd.update({
        where: { id: d.id },
        data: { tipoDemanda: "RENOVACAO" },
      });
      alteracoes.push(`DFD #${d.numero} ("${d.descricaoSumaria}") atualizado de ${d.tipoDemanda} -> RENOVACAO`);
    }
  }

  // 2. Corrige PNCP 925543-2272027 -> 925543-227/2027 (ANPROTEC - PROPEG)
  const resItensPncp = await prisma.itemDfd.updateMany({
    where: { codigoPncpReferencia: "925543-2272027" },
    data: { codigoPncpReferencia: "925543-227/2027" },
  });
  if (resItensPncp.count > 0) {
    alteracoes.push(`${resItensPncp.count} ItemDfd corrigido(s): 925543-2272027 -> 925543-227/2027`);
  }

  const consComTypo = await prisma.consolidacaoTecnica.findMany({
    where: {
      OR: [
        { codigoPca: "925543-2272027" },
        { codigosPncp: { has: "925543-2272027" } },
      ],
    },
    select: { id: true, codigoPca: true, codigosPncp: true, tituloObjeto: true },
  });
  for (const c of consComTypo) {
    const novosCodigos = c.codigosPncp.map((x) => (x === "925543-2272027" ? "925543-227/2027" : x));
    await prisma.consolidacaoTecnica.update({
      where: { id: c.id },
      data: {
        codigoPca: c.codigoPca === "925543-2272027" ? "925543-227/2027" : c.codigoPca,
        codigosPncp: [...new Set(novosCodigos)],
      },
    });
    alteracoes.push(`Consolidação "${c.tituloObjeto || c.id}" corrigida: 925543-2272027 -> 925543-227/2027`);
  }

  revalidatePath("/admin/pca");
  revalidatePath("/admin/encaminhamento");
  revalidatePath("/etp-riscos");

  return NextResponse.json({ ok: true, alteracoes });
}
