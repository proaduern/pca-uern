import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { obterSessao } from "@/lib/auth";
import { resolverTituloConsolidacao } from "@/lib/agrupar-itens-consolidacao";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const sessao = await obterSessao();
    if (!sessao) {
      return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const anoParam = searchParams.get("ano");
    const ano = anoParam ? parseInt(anoParam, 10) : new Date().getFullYear();
    const incluirTodosAtivos = searchParams.get("incluirTodosAtivos") === "1";

    const sgcBaseUrl = (process.env.SGC_API_URL || "https://sgc-uern.vercel.app").replace(/\/$/, "");
    const serviceKey =
      process.env.PROAD_SERVICE_KEY || "proad_interop_internal_service_key_2026_uern";

    let sgcData: any = { contratos: [] };
    let sgcConectado = false;
    try {
      const resSgc = await fetch(
        `${sgcBaseUrl}/api/integracao/contratos-continuos?anoPca=${ano}${
          incluirTodosAtivos ? "&incluirTodosAtivos=1" : ""
        }`,
        {
          headers: { Authorization: `Bearer ${serviceKey}` },
          cache: "no-store",
        },
      );

      if (resSgc.ok) {
        sgcData = await resSgc.json();
        sgcConectado = true;
      } else {
        console.warn("SGC retornou status:", resSgc.status);
      }
    } catch (err: any) {
      console.error("Não foi possível conectar à API do SGC:", err.message);
    }

    const contratosSgc: any[] = sgcData.todosContratosContinuados || sgcData.contratos || [];

    const [dfdsExistentes, consolidacoesAno] = await Promise.all([
      prisma.dfd.findMany({
        where: { ano },
        select: {
          id: true,
          numero: true,
          descricaoSumaria: true,
          justificativa: true,
          status: true,
          unidade: { select: { id: true, nome: true } },
        },
      }),
      prisma.consolidacaoTecnica.findMany({
        where: { pcaAno: ano },
        include: {
          categoria: { select: { nome: true, consolidarPorObjeto: true } },
          setorTecnico: { select: { nome: true } },
          itensDfd: {
            where: { excluidoTecnicamente: false },
            include: { dfd: { select: { descricaoSumaria: true, unidade: { select: { nome: true } } } } },
          },
          itensTecnicos: { where: { excluidoTecnicamente: false }, select: { valorTotal: true } },
        },
      }),
    ]);

    const consPorContratoId = new Map<
      string,
      {
        consolidacaoId: string;
        titulo: string;
        setorTecnicoNome: string;
        renovacaoStatus: string | null;
        execucaoPercentual: number;
        execucaoValorAtestado: number;
        valorPlanejado: number;
        codigoPca: string | null;
      }
    >();

    for (const cons of consolidacoesAno) {
      if (!cons.sgcContratoId) continue;
      const titulo = resolverTituloConsolidacao({
        tituloObjeto: cons.tituloObjeto,
        categoriaNome: cons.categoria.nome,
        consolidarPorObjeto: cons.categoria.consolidarPorObjeto,
        itensDfd: cons.itensDfd,
      });
      const valorPlanejado =
        cons.itensDfd.reduce((s, i) => s + Number(i.valorTotal || 0), 0) +
        cons.itensTecnicos.reduce((s, i) => s + Number(i.valorTotal || 0), 0);

      consPorContratoId.set(cons.sgcContratoId, {
        consolidacaoId: cons.id,
        titulo,
        setorTecnicoNome: cons.setorTecnico.nome,
        renovacaoStatus: cons.renovacaoStatus,
        execucaoPercentual: Number(cons.execucaoPercentual ?? 0),
        execucaoValorAtestado: Number(cons.execucaoValorAtestado ?? 0),
        valorPlanejado,
        codigoPca: cons.codigoPca,
      });
    }

    const contratosComStatus = contratosSgc.map((c) => {
      const vinculoCons = consPorContratoId.get(c.id) ?? null;

      const dfdVinculado = dfdsExistentes.find((d) => {
        const textoDfd = `${d.descricaoSumaria} ${d.justificativa}`.toLowerCase();
        const numContratoLimpo = (c.numeroContrato || "")
          .toLowerCase()
          .replace(/contrato\s*/i, "")
          .trim();
        const processoSeiLimpo = (c.processoSeiMae || "").toLowerCase().trim();

        return (
          (numContratoLimpo && textoDfd.includes(numContratoLimpo)) ||
          (processoSeiLimpo && textoDfd.includes(processoSeiLimpo))
        );
      });

      return {
        ...c,
        jaVinculadoConsolidacaoPca: Boolean(vinculoCons),
        consolidacaoVinculada: vinculoCons,
        jaIncorporadoPca: Boolean(vinculoCons || dfdVinculado),
        dfdExistente: dfdVinculado
          ? {
              id: dfdVinculado.id,
              numero: dfdVinculado.numero,
              status: dfdVinculado.status,
              unidadeNome: dfdVinculado.unidade?.nome,
            }
          : null,
      };
    });

    // Renovações no PCA com alerta (ex.: contrato rescindido/encerrado no SGC)
    const alertasIntegridade = consolidacoesAno
      .filter(
        (c) =>
          c.renovacaoStatus === "CONFIRMADA_PRORROGACAO" &&
          c.sgcStatusContrato &&
          c.sgcStatusContrato !== "ATIVO",
      )
      .map((c) => ({
        consolidacaoId: c.id,
        titulo: c.tituloObjeto || c.categoria.nome,
        setorTecnicoNome: c.setorTecnico.nome,
        sgcNumeroContrato: c.sgcNumeroContrato,
        sgcStatusContrato: c.sgcStatusContrato,
      }));

    return NextResponse.json({
      anoReferencia: ano,
      sgcConectado,
      sgcUrl: sgcBaseUrl,
      totalContratos: contratosComStatus.length,
      totalVinculadosFormalmente: contratosComStatus.filter((c) => c.jaVinculadoConsolidacaoPca).length,
      totalIncorporados: contratosComStatus.filter((c) => c.jaIncorporadoPca).length,
      totalPendentes: contratosComStatus.filter((c) => !c.jaIncorporadoPca).length,
      alertasIntegridade,
      contratos: contratosComStatus,
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || "Erro ao consultar contratos do SGC." },
      { status: 500 },
    );
  }
}
