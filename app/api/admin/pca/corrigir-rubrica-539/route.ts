import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { obterSessao } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * Saneamento pontual aprovado pela PROAD:
 * Corrige erro de digitação de rubrica "5.3.9.0.39..." -> "3.3.9.0.39 - Outros Serviços Terceiros - Pessoa Jurídica"
 * e padroniza a variação "Outros Serviços de Terceiros" -> "Outros Serviços Terceiros".
 */
export async function POST() {
  const sessao = await obterSessao();
  if (!sessao) {
    return NextResponse.json({ erro: "Não autenticado." }, { status: 401 });
  }
  if (sessao.tipo !== "ADMIN") {
    return NextResponse.json({ erro: "Acesso restrito à PROAD." }, { status: 403 });
  }

  const rubricaPadrao = "3.3.9.0.39 - Outros Serviços Terceiros - Pessoa Jurídica";

  const [res539, resDeTerc] = await Promise.all([
    prisma.categoria.updateMany({
      where: {
        classificacaoRubrica: { startsWith: "5.3.9.0.39" },
      },
      data: {
        classificacaoRubrica: rubricaPadrao,
      },
    }),
    prisma.categoria.updateMany({
      where: {
        classificacaoRubrica: "3.3.9.0.39 - Outros Serviços de Terceiros - Pessoa Jurídica",
      },
      data: {
        classificacaoRubrica: rubricaPadrao,
      },
    }),
  ]);

  return NextResponse.json({
    ok: true,
    corrigidas539: res539.count,
    padronizadasDeTerceiros: resDeTerc.count,
    rubricaPadrao,
  });
}
