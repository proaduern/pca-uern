import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { calcularPercentualExecucaoPca } from "@/lib/renovacao-contratual";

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
      origemPcaConsolidacaoId,
      pcaAno,
      numeroContrato,
      processoSeiMae,
      fornecedorNome,
      fornecedorCnpj,
      statusContrato,
      vigenciaInicio,
      vigenciaFim,
      anosVigenciaAcumulados,
      valorAnualizado,
      valorEmpenhado,
      valorEmAteste,
      valorAtestado,
      valorPago,
      qtdMedicoesAtestadas,
      qtdEntregasConcluidas,
      ultimaNotaFiscal,
    } = body;

    // Localiza todas as consolidações vinculadas a este contrato (por ID direto ou sgcContratoId)
    const consolidacoesAlvo = await prisma.consolidacaoTecnica.findMany({
      where: {
        OR: [
          ...(origemPcaConsolidacaoId ? [{ id: String(origemPcaConsolidacaoId) }] : []),
          ...(contratoId
            ? [
                {
                  sgcContratoId: String(contratoId),
                  ...(pcaAno ? { pcaAno: Number(pcaAno) } : {}),
                },
              ]
            : []),
        ],
      },
      include: {
        itensDfd: {
          where: { excluidoTecnicamente: false },
          select: { valorTotal: true },
        },
        itensTecnicos: {
          where: { excluidoTecnicamente: false },
          select: { valorTotal: true },
        },
      },
    });

    if (consolidacoesAlvo.length === 0) {
      return NextResponse.json({
        ok: true,
        atualizadas: 0,
        mensagem: "Nenhuma consolidação do PCA vinculada a este contrato no momento.",
      });
    }

    let atualizadas = 0;
    for (const cons of consolidacoesAlvo) {
      const valorPlanejado =
        cons.itensDfd.reduce((s, i) => s + Number(i.valorTotal || 0), 0) +
        cons.itensTecnicos.reduce((s, i) => s + Number(i.valorTotal || 0), 0);

      const calc = calcularPercentualExecucaoPca(Number(valorAtestado || 0), valorPlanejado);

      await prisma.consolidacaoTecnica.update({
        where: { id: cons.id },
        data: {
          sgcContratoId: contratoId ? String(contratoId) : cons.sgcContratoId,
          sgcNumeroContrato: numeroContrato ? String(numeroContrato) : cons.sgcNumeroContrato,
          sgcFornecedorNome: fornecedorNome ? String(fornecedorNome) : cons.sgcFornecedorNome,
          sgcFornecedorCnpj: fornecedorCnpj ? String(fornecedorCnpj) : cons.sgcFornecedorCnpj,
          sgcProcessoSei: processoSeiMae ? String(processoSeiMae) : cons.sgcProcessoSei,
          sgcStatusContrato: statusContrato ? String(statusContrato) : cons.sgcStatusContrato,
          sgcVigenciaInicio: vigenciaInicio ? new Date(vigenciaInicio) : cons.sgcVigenciaInicio,
          sgcVigenciaFim: vigenciaFim ? new Date(vigenciaFim) : cons.sgcVigenciaFim,
          sgcValorAnualizado:
            valorAnualizado != null ? Number(valorAnualizado) : cons.sgcValorAnualizado,
          sgcAnosVigenciaAcumulados:
            anosVigenciaAcumulados != null
              ? Number(anosVigenciaAcumulados)
              : cons.sgcAnosVigenciaAcumulados,
          sgcUltimaSincronizacaoEm: new Date(),
          execucaoValorEmpenhado: Number(valorEmpenhado || 0),
          execucaoValorEmAteste: Number(valorEmAteste || 0),
          execucaoValorAtestado: Number(valorAtestado || 0),
          execucaoValorPago: Number(valorPago || 0),
          execucaoQtdMedicoes: Number(qtdMedicoesAtestadas || 0),
          execucaoQtdEntregas: Number(qtdEntregasConcluidas || 0),
          execucaoPercentual: calc.percentualReal,
          execucaoUltimaNf: ultimaNotaFiscal ? String(ultimaNotaFiscal) : null,
          execucaoAtualizadaEm: new Date(),
        },
      });
      atualizadas++;
    }

    revalidatePath("/admin/pca");
    revalidatePath("/admin/encaminhamento");
    revalidatePath("/etp-riscos");
    revalidatePath("/admin/contratos-sgc");

    return NextResponse.json({
      ok: true,
      atualizadas,
      mensagem: `${atualizadas} consolidação(ões) do PCA sincronizada(s) com sucesso a partir do SGC.`,
    });
  } catch (error: any) {
    console.error("Erro no webhook sincronizar-execucao-pca:", error);
    return NextResponse.json(
      { error: error?.message || "Erro ao sincronizar execução SGC -> PCA." },
      { status: 500 },
    );
  }
}
