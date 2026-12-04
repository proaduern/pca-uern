import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { obterSessao } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

const MAPA_ID_OFICIAL_BLOCO1_2027: Array<{ categoriaNome: string; codigoOficial: string }> = [
  { categoriaNome: "Áudio e Vídeo - equipamentos e materiais", codigoOficial: "925543-163/2027" },
  { categoriaNome: "Informática - equipamentos", codigoOficial: "925543-167/2027" },
  { categoriaNome: "Informática - Insumos", codigoOficial: "925543-168/2027" },
  { categoriaNome: "Copa e Cozinha", codigoOficial: "925543-3/2027" },
  { categoriaNome: "Laboratório - Consumo", codigoOficial: "925543-165/2027" },
  { categoriaNome: "Material de Limpeza", codigoOficial: "925543-5/2027" },
  { categoriaNome: "Mobília", codigoOficial: "925543-169/2027" },
];

export async function POST() {
  const sessao = await obterSessao();
  if (!sessao || sessao.tipo !== "ADMIN") {
    return NextResponse.json({ erro: "Acesso restrito à PROAD (ADMIN)." }, { status: 403 });
  }

  const resultados: Array<{
    categoriaNome: string;
    codigoOficial: string;
    consolidacoesAtualizadas: number;
    itensAtualizados: number;
  }> = [];

  for (const alvo of MAPA_ID_OFICIAL_BLOCO1_2027) {
    const cat = await prisma.categoria.findUnique({
      where: { nome: alvo.categoriaNome },
      select: { id: true, nome: true },
    });
    if (!cat) continue;

    await prisma.categoria.update({
      where: { id: cat.id },
      data: { codigoPcaPadrao: alvo.codigoOficial },
    });

    const resCons = await prisma.consolidacaoTecnica.updateMany({
      where: { pcaAno: 2027, categoriaId: cat.id },
      data: {
        codigoPca: alvo.codigoOficial,
        codigosPncp: [alvo.codigoOficial],
      },
    });

    const resItens = await prisma.itemDfd.updateMany({
      where: {
        categoriaId: cat.id,
        dfd: { ano: 2027 },
      },
      data: {
        codigoPncpReferencia: alvo.codigoOficial,
      },
    });

    resultados.push({
      categoriaNome: cat.nome,
      codigoOficial: alvo.codigoOficial,
      consolidacoesAtualizadas: resCons.count,
      itensAtualizados: resItens.count,
    });
  }

  revalidatePath("/admin/pca");
  revalidatePath("/admin/encaminhamento");
  revalidatePath("/etp-riscos");

  return NextResponse.json({ ok: true, resultados });
}
