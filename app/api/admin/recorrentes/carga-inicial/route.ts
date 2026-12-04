import { NextResponse } from "next/server";
import { obterSessao } from "@/lib/auth";
import { aplicarCargaInicialRecorrentesConciliada } from "@/lib/demandas-recorrentes";

export async function POST() {
  const sessao = await obterSessao();
  if (!sessao || sessao.tipo !== "ADMIN") {
    return NextResponse.json({ erro: "Acesso restrito à PROAD (ADMIN)." }, { status: 403 });
  }

  const resultado = await aplicarCargaInicialRecorrentesConciliada();
  return NextResponse.json({ ok: true, ...resultado });
}
