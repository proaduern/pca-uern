import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const authHeader = request.headers.get("authorization");
    const serviceKey =
      process.env.PROAD_SERVICE_KEY || "proad_interop_internal_service_key_2026_uern";

    if (!authHeader || authHeader !== `Bearer ${serviceKey}`) {
      return NextResponse.json(
        { error: "Chave de integração PROAD inválida ou ausente." },
        { status: 401 },
      );
    }

    const body = await request.json();
    const {
      contratoId,
      rascunhoPromovidoId,
      pcaRecorrenteId,
      numeroContrato,
      processoSeiMae,
      fornecedorNome,
      fornecedorCnpj,
      statusContrato,
      vigenciaInicio,
      vigenciaFim,
      valorAnualizado,
      anosVigenciaAcumulados,
    } = body;

    const filtros: Array<Record<string, unknown>> = [];
    if (pcaRecorrenteId) filtros.push({ id: String(pcaRecorrenteId) });
    if (contratoId) filtros.push({ sgcContratoId: String(contratoId) });
    if (rascunhoPromovidoId) filtros.push({ sgcRascunhoId: String(rascunhoPromovidoId) });

    if (filtros.length === 0) {
      return NextResponse.json(
        { error: "Informe ao menos pcaRecorrenteId, contratoId ou rascunhoPromovidoId." },
        { status: 400 },
      );
    }

    const alvos = await prisma.demandaRecorrente.findMany({
      where: { OR: filtros },
      select: {
        id: true,
        sgcContratoId: true,
        sgcNumeroContrato: true,
        sgcProcessoSei: true,
        sgcFornecedorNome: true,
        sgcFornecedorCnpj: true,
        sgcStatusContrato: true,
        sgcVigenciaInicio: true,
        sgcVigenciaFim: true,
        sgcValorAnualizado: true,
        sgcAnosVigencia: true,
      },
    });

    if (alvos.length === 0) {
      return NextResponse.json({
        ok: true,
        atualizadas: 0,
        mensagem: "Nenhuma demanda recorrente vinculada a este contrato/rascunho no PCA.",
      });
    }

    const parseDateSafe = (val: unknown): Date | undefined => {
      if (!val) return undefined;
      const d = new Date(String(val));
      return Number.isNaN(d.getTime()) ? undefined : d;
    };

    const dInicio = parseDateSafe(vigenciaInicio);
    const dFim = parseDateSafe(vigenciaFim);

    let atualizadas = 0;
    for (const rec of alvos) {
      await prisma.demandaRecorrente.update({
        where: { id: rec.id },
        data: {
          sgcContratoId: contratoId ? String(contratoId) : rec.sgcContratoId,
          sgcRascunhoId: contratoId ? null : undefined,
          sgcOrigemVinculo: contratoId ? "CONTRATO" : "RASCUNHO",
          sgcNumeroContrato: numeroContrato ? String(numeroContrato) : rec.sgcNumeroContrato,
          sgcProcessoSei: processoSeiMae ? String(processoSeiMae) : rec.sgcProcessoSei,
          sgcFornecedorNome: fornecedorNome ? String(fornecedorNome) : rec.sgcFornecedorNome,
          sgcFornecedorCnpj: fornecedorCnpj ? String(fornecedorCnpj) : rec.sgcFornecedorCnpj,
          sgcStatusContrato: statusContrato ? String(statusContrato) : rec.sgcStatusContrato,
          sgcVigenciaInicio: dInicio ?? rec.sgcVigenciaInicio,
          sgcVigenciaFim: dFim ?? rec.sgcVigenciaFim,
          sgcValorAnualizado:
            valorAnualizado != null && !Number.isNaN(Number(valorAnualizado))
              ? Number(valorAnualizado)
              : rec.sgcValorAnualizado,
          sgcAnosVigencia:
            anosVigenciaAcumulados != null && !Number.isNaN(Number(anosVigenciaAcumulados))
              ? Number(anosVigenciaAcumulados)
              : rec.sgcAnosVigencia,
          sgcSincronizadoEm: new Date(),
        },
      });
      atualizadas++;
    }

    revalidatePath("/admin/recorrentes");
    revalidatePath("/admin/pca");

    return NextResponse.json({
      ok: true,
      atualizadas,
      mensagem: `${atualizadas} demanda(s) recorrente(s) sincronizada(s) com o SGC.`,
    });
  } catch (err: any) {
    console.error("[Interop SGC -> PCA Recorrente] Erro:", err);
    return NextResponse.json(
      { error: err?.message || "Erro ao sincronizar demanda recorrente no PCA." },
      { status: 500 },
    );
  }
}
