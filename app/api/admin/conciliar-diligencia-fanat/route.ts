import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { obterSessao } from "@/lib/auth";
import {
  recompilarItensEtpPreservandoEspecificacoesTx,
  sincronizarMovimentacaoCategoriaItemTx,
} from "@/lib/recategorizacao-admin";

export const maxDuration = 60;

const PROCESSO_SEI_FANAT = "04410172.000095/2026-11";
const JUSTIFICATIVA_BASE = `Conciliação Diligência FANAT (SEI ${PROCESSO_SEI_FANAT}) + Padronização Catálogo PROAD`;

function r2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function normWs(s: string | null | undefined): string {
  return String(s ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

interface C4Exclusivo {
  linha: number;
  catId: string;
  dfdNumero: number;
  sysCat: string;
  sysName: string;
  novoNome: string;
  qtd: number;
  vUnit: number;
}
interface C4Livre {
  linha: number;
  dfdNumero: number;
  sysCat: string;
  sysName: string;
  novoNome: string;
  qtd: number;
  vUnit: number;
}
interface C4Luva {
  linha: number;
  dfdNumero: number;
  sysCat: string;
  sysName: string;
  qtd: number;
  vUnit: number;
  novoNome: string;
  descTecnica: string;
}

class DryRunSentinel extends Error {
  report: unknown;
  constructor(report: unknown) {
    super("DRY_RUN_ROLLBACK");
    this.report = report;
  }
}

// =========================================================================
// DADOS DETERMINÍSTICOS APROVADOS (C1-C4)
// =========================================================================

const BEQUERES_VIDRO = [
  {
    vol: "50 mL",
    nomePadrao: "Béquer de vidro borossilicato, forma baixa, graduado — 50 mL",
    valor: 11.5,
    primaryCatId: "cmwrzmdqq00vonq3k25vfn5qd",
    mergeCatIds: [] as string[],
  },
  {
    vol: "100 mL",
    nomePadrao: "Béquer de vidro borossilicato, forma baixa, graduado — 100 mL",
    valor: 5.38,
    primaryCatId: "cmwrzmdqq00uonq3k4cew2t23",
    mergeCatIds: ["cmwrzmdqq00vjnq3k80ynerp2", "cmwrzme1800ymnq3kojmzdmk2"],
  },
  {
    vol: "250 mL",
    nomePadrao: "Béquer de vidro borossilicato, forma baixa, graduado — 250 mL",
    valor: 7.98,
    primaryCatId: "cmwrzmdqq00uqnq3kvun4qoes",
    mergeCatIds: ["cmwrzmdqq00vlnq3ki20ty279"],
  },
  {
    vol: "500 mL",
    nomePadrao: "Béquer de vidro borossilicato, forma baixa, graduado — 500 mL",
    valor: 24.0,
    primaryCatId: "cmwrzmdqq00vnnq3kk8m44ubg",
    mergeCatIds: ["cmwrzmdqp00rynq3klw4ahvcu"],
  },
  {
    vol: "600 mL",
    nomePadrao: "Béquer de vidro borossilicato, forma baixa, graduado — 600 mL",
    valor: 14.68,
    primaryCatId: "cmwrzmdqq00urnq3ktpjze45i",
    mergeCatIds: [] as string[],
  },
  {
    vol: "1 L (1000 mL)",
    nomePadrao: "Béquer de vidro borossilicato, forma baixa, graduado — 1 L (1000 mL)",
    valor: 25.21,
    primaryCatId: "cmwrzmdqq00upnq3k6jkrqem0",
    mergeCatIds: ["cmwrzmdqq00vinq3kugptte41"],
  },
  {
    vol: "2 L (2000 mL)",
    nomePadrao: "Béquer de vidro borossilicato, forma baixa, graduado — 2 L (2000 mL)",
    valor: 85.0,
    primaryCatId: "cmwrzmdqq00vknq3kwmyovcvl",
    mergeCatIds: [] as string[],
  },
  {
    vol: "5 L (5000 mL)",
    nomePadrao: "Béquer de vidro borossilicato, forma baixa, graduado — 5 L (5000 mL)",
    valor: 135.5, // C1 confirmado pelo usuário
    primaryCatId: "cmwrzmdqq00usnq3ktawy0xhc",
    mergeCatIds: ["cmwrzmdqq00vmnq3kc4gn5h9n"],
  },
];

const BEQUERES_PP = [
  { catId: "cmwrzmdqq00vdnq3kknk0olfh", nomePadrao: "Béquer de polipropileno (modelo Griffin), graduado — 25 mL", valor: 4.5 },
  { catId: "cmwrzmdqq00vgnq3kpsj2ombr", nomePadrao: "Béquer de polipropileno (modelo Griffin), graduado — 50 mL", valor: 4.9 },
  { catId: "cmwrzmdqq00vcnq3kxzj2dk6a", nomePadrao: "Béquer de polipropileno (modelo Griffin), graduado — 100 mL", valor: 5.8 },
  { catId: "cmwrzmdqq00venq3k6g4quzna", nomePadrao: "Béquer de polipropileno (modelo Griffin), graduado — 250 mL", valor: 7.5 },
  { catId: "cmwrzmdqq00vhnq3k3uz2wmnu", nomePadrao: "Béquer de polipropileno (modelo Griffin), graduado — 500 mL", valor: 11.5 },
  { catId: "cmwrzmdqq00vfnq3kcvfh5l69", nomePadrao: "Béquer de polipropileno (modelo Griffin), graduado — 4 L", valor: 58.0 },
];

const NOVOS_16_QUIMICA = [
  // 13 novos limpos Laboratório - Consumo (DFD #6)
  { linha: 187, dfdNumero: 6, catNome: "Laboratório - Consumo", tipoBem: "CONSUMO" as const, nome: "Cloreto de amônio P.A, teor ≥ 99,5% (frasco 1 Kg)", qtd: 4, vUnit: 80.0, corr: "Acréscimo Diligência FANAT - Química (SEI 04410172.000095/2026-11)" },
  { linha: 188, dfdNumero: 6, catNome: "Laboratório - Consumo", tipoBem: "CONSUMO" as const, nome: "Cloreto de cobre II dihidratado P.A ACS, teor ≥ 99,0% (frasco 250g)", qtd: 2, vUnit: 303.45, corr: "Acréscimo Diligência FANAT - Química (SEI 04410172.000095/2026-11)" },
  { linha: 189, dfdNumero: 6, catNome: "Laboratório - Consumo", tipoBem: "CONSUMO" as const, nome: "Cloreto de estrôncio hexahidratado P.A ACS, teor ≥ 99,0% (frasco 250g)", qtd: 2, vUnit: 77.4, corr: "Acréscimo Diligência FANAT - Química (SEI 04410172.000095/2026-11)" },
  { linha: 228, dfdNumero: 6, catNome: "Laboratório - Consumo", tipoBem: "CONSUMO" as const, nome: "Anilina P.A ACS, teor ≥ 99,0% (frasco 1 L)", qtd: 2, vUnit: 140.22, corr: "Acréscimo Diligência FANAT - Química (SEI 04410172.000095/2026-11)" },
  { linha: 229, dfdNumero: 6, catNome: "Laboratório - Consumo", tipoBem: "CONSUMO" as const, nome: "Neocuproína P.A ACS, teor ≥ 98,0% (frasco 5g)", qtd: 1, vUnit: 552.0, corr: "Acréscimo Diligência FANAT - Química (SEI 04410172.000095/2026-11)" },
  { linha: 230, dfdNumero: 6, catNome: "Laboratório - Consumo", tipoBem: "CONSUMO" as const, nome: "1,5 difenilcarbazida P.A ACS, teor ≥ 98,0% (frasco 25g)", qtd: 1, vUnit: 253.8, corr: "Acréscimo Diligência FANAT - Química (SEI 04410172.000095/2026-11)" },
  { linha: 231, dfdNumero: 6, catNome: "Laboratório - Consumo", tipoBem: "CONSUMO" as const, nome: "Ditizona P.A ACS, teor ≥ 98,0% (frasco 25g)", qtd: 1, vUnit: 379.3, corr: "Acréscimo Diligência FANAT - Química (SEI 04410172.000095/2026-11)" },
  { linha: 232, dfdNumero: 6, catNome: "Laboratório - Consumo", tipoBem: "CONSUMO" as const, nome: "Cloridrato de Hidroxilamina P.A. ACS, teor ≥ 98,0% (frasco 500g)", qtd: 1, vUnit: 325.0, corr: "Acréscimo Diligência FANAT - Química (SEI 04410172.000095/2026-11)" },
  { linha: 233, dfdNumero: 6, catNome: "Laboratório - Consumo", tipoBem: "CONSUMO" as const, nome: "Formaldeído P.A. ACS, teor ≥ 37% (frasco 1 L)", qtd: 1, vUnit: 40.93, corr: "Acréscimo Diligência FANAT - Química (SEI 04410172.000095/2026-11)" },
  { linha: 234, dfdNumero: 6, catNome: "Laboratório - Consumo", tipoBem: "CONSUMO" as const, nome: "Persulfato de amônio P.A ACS, teor ≥ 98,0% (frasco 500g)", qtd: 2, vUnit: 40.0, corr: "Acréscimo Diligência FANAT - Química (SEI 04410172.000095/2026-11)" },
  { linha: 235, dfdNumero: 6, catNome: "Laboratório - Consumo", tipoBem: "CONSUMO" as const, nome: "Balão de fundo redondo de vidro com 2 bocas de junta esmerilhada", qtd: 4, vUnit: 507.6, corr: "Acréscimo Diligência FANAT - Química (SEI 04410172.000095/2026-11) — informar capacidade volumétrica no ETP" },
  { linha: 237, dfdNumero: 6, catNome: "Laboratório - Consumo", tipoBem: "CONSUMO" as const, nome: "Barrilete em PVC com capacidade para 10L", qtd: 1, vUnit: 260.0, corr: "Acréscimo Diligência FANAT - Química (SEI 04410172.000095/2026-11)" },
  { linha: 390, dfdNumero: 6, catNome: "Laboratório - Consumo", tipoBem: "CONSUMO" as const, nome: "Suporte giratório para pipetas, capacidade para 64 pipetas (ref. 181200 ou equivalente)", qtd: 6, vUnit: 191.0, corr: "Acréscimo Diligência FANAT - Química (SEI 04410172.000095/2026-11)" },
  // 1 novo equipamento (C3: L236 Manta em Laboratório - Equipamentos sem marca, DFD #10)
  { linha: 236, dfdNumero: 10, catNome: "Laboratório - Equipamentos", tipoBem: "PERMANENTE" as const, nome: "Manta de aquecimento elétrica para balão de 2 L, com controle de temperatura fora do corpo, tensão 220V", qtd: 2, vUnit: 1509.03, corr: "Acréscimo Diligência FANAT - Química (SEI 04410172.000095/2026-11) — enquadrado em Laboratório - Equipamentos sem marca" },
  // 2 itens C2 separados conforme deliberação
  { linha: 262, dfdNumero: 6, catNome: "Laboratório - Consumo", tipoBem: "CONSUMO" as const, nome: "Béquer de vidro borossilicato, forma baixa, graduado — 250 mL [ITEM ESPECIAL — A VERIFICAR PELO COMITÊ]", qtd: 18, vUnit: 75.0, corr: "Item especial separado para verificação pelo Comitê Especializado quanto à embalagem/preço unitário (Diligência FANAT SEI 04410172.000095/2026-11)" },
  { linha: 186, dfdNumero: 6, catNome: "Laboratório - Consumo", tipoBem: "CONSUMO" as const, nome: "Trietanolamina P.A., teor ≥ 99,0% (frasco 1 L)", qtd: 4, vUnit: 350.0, corr: "Mantido separado pelo critério conservador de possível especificação analítica distinta (Diligência FANAT SEI 04410172.000095/2026-11)" },
];

const AJUSTES_QTD = [
  { linha: 30, dfdNumero: 11, matchSub: "envelope de papel folha a4", qtdAntes: 70, qtdDepois: 100, vUnit: 0.8 },
  { linha: 104, dfdNumero: 6, matchSub: "spray silicone neutro 300ml", qtdAntes: 3, qtdDepois: 10, vUnit: 30.0 },
  { linha: 105, dfdNumero: 6, matchSub: "termômetro químico -10 a 110", qtdAntes: 6, qtdDepois: 12, vUnit: 70.0 },
  { linha: 252, dfdNumero: 6, matchSub: "balão volumetrico com tampa de polipropileno cap. 500ml", qtdAntes: 50, qtdDepois: 60, vUnit: 52.0 },
  { linha: 255, dfdNumero: 6, matchSub: "4mm x 10mm", qtdAntes: 40, qtdDepois: 60, vUnit: 9.5 },
  { linha: 256, dfdNumero: 6, matchSub: "5mm x 20mm", qtdAntes: 50, qtdDepois: 60, vUnit: 11.0 },
  { linha: 257, dfdNumero: 6, matchSub: "7mm x 20mm", qtdAntes: 50, qtdDepois: 60, vUnit: 12.5 },
  { linha: 258, dfdNumero: 6, matchSub: "7mm x 30mm", qtdAntes: 50, qtdDepois: 60, vUnit: 14.0 },
  { linha: 441, dfdNumero: 5, matchSub: "multímetro inteligente digital com capacimetro", qtdAntes: 4, qtdDepois: 6, vUnit: 289.0 },
  { linha: 457, dfdNumero: 10, matchSub: "ímãs neodímio (anel)", qtdAntes: 41, qtdDepois: 40, vUnit: 9.0 },
];

const EXCLUSOES_11_FANAT = [
  { linha: 44, dfdNumero: 11, matchSub: "isopor", qtd: 10, vUnit: 10.0, enq: "OP" as const },
  { linha: 45, dfdNumero: 11, matchSub: "isopor", qtd: 10, vUnit: 15.0, enq: "OP" as const },
  { linha: 46, dfdNumero: 11, matchSub: "alfinete", qtd: 5, vUnit: 15.0, enq: "OP" as const },
  { linha: 78, dfdNumero: 7, matchSub: "papel alumínio", qtd: 36, vUnit: 9.0, enq: "GERAL" as const },
  { linha: 127, dfdNumero: 6, matchSub: "lâminas de microscopia", qtd: 8, vUnit: 10.24, enq: "GERAL" as const },
  { linha: 128, dfdNumero: 6, matchSub: "lamínula de vidro para microscopia (22 x 22mm)", qtd: 26, vUnit: 9.0, enq: "GERAL" as const },
  { linha: 137, dfdNumero: 6, matchSub: "parafilm", qtd: 10, vUnit: 450.0, enq: "GERAL" as const },
  { linha: 141, dfdNumero: 6, matchSub: "peróxido de hidrogênio", qtd: 2, vUnit: 8.0, enq: "GERAL" as const },
  { linha: 403, dfdNumero: 6, matchSub: "peróxido de hidrogênio", qtd: 50, vUnit: 8.0, enq: "OP" as const },
  { linha: 404, dfdNumero: 6, matchSub: "formaldeído (formol)", qtd: 1, vUnit: 182.0, enq: "OP" as const },
  { linha: 489, dfdNumero: 9, matchSub: "fita zebrada", qtd: 1, vUnit: 14.0, enq: "GERAL" as const },
];

export async function POST(request: Request) {
  const sessao = await obterSessao();
  if (!sessao || sessao.tipo !== "ADMIN") {
    return NextResponse.json({ erro: "Acesso restrito à PROAD." }, { status: 403 });
  }

  let body: {
    dryRun?: boolean;
    c4Payload?: { c4Exclusivos: C4Exclusivo[]; c4Livres: C4Livre[]; c4Luvas: C4Luva[] };
  } = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }

  const dryRun = body.dryRun !== false; // default true por segurança!
  const c4Payload = body.c4Payload ?? { c4Exclusivos: [], c4Livres: [], c4Luvas: [] };

  const agora = new Date();
  const log: string[] = [];
  const warnings: string[] = [];
  const errors: string[] = [];
  const consolidacoesTocar = new Set<string>();
  const dfdsRevalidar = new Set<string>();

  async function computeFanatTotals(tx: Prisma.TransactionClient, unidadeId: string) {
    const itens = await tx.itemDfd.findMany({
      where: {
        excluidoTecnicamente: false,
        dfd: { unidadeId, ano: 2027, status: "APROVADO" },
      },
      include: { categoria: { select: { nome: true, tipo: true } } },
    });
    let matGeral = 0;
    let matOp = 0;
    let matOutros = 0;
    let servicos = 0;
    let countMat = 0;
    let countServ = 0;
    const porCat: Record<string, { qtd: number; valor: number }> = {};

    for (const it of itens) {
      const v = Number(it.valorTotal);
      const cn = it.categoria.nome;
      if (!porCat[cn]) porCat[cn] = { qtd: 0, valor: 0 };
      porCat[cn].qtd++;
      porCat[cn].valor = r2(porCat[cn].valor + v);

      if (cn === "Diárias" || cn === "Passagens Aéreas") {
        servicos = r2(servicos + v);
        countServ++;
      } else {
        countMat++;
        if (it.enquadramento === "OP") matOp = r2(matOp + v);
        else if (it.enquadramento === "GERAL") matGeral = r2(matGeral + v);
        else matOutros = r2(matOutros + v);
      }
    }
    return {
      countMat,
      countServ,
      countTotal: countMat + countServ,
      matGeral,
      matOp,
      matOutros,
      matTotal: r2(matGeral + matOp + matOutros),
      servicos,
      geralTotal: r2(matGeral + matOp + matOutros + servicos),
      porCat,
    };
  }

  try {
    const report = await prisma.$transaction(
      async (tx) => {
        const fanat = await tx.unidade.findFirst({
          where: { nome: { equals: "FANAT", mode: "insensitive" } },
        });
        if (!fanat) throw new Error("Unidade FANAT não encontrada.");

        const dfdsFanat = await tx.dfd.findMany({
          where: { unidadeId: fanat.id, ano: 2027 },
          include: { itens: { include: { categoria: true } } },
        });
        const dfdByNum = new Map(dfdsFanat.map((d) => [d.numero, d]));
        for (const d of dfdsFanat) dfdsRevalidar.add(d.id);

        const categorias = await tx.categoria.findMany({ where: { ativa: true } });
        const catByNome = new Map(categorias.map((c) => [c.nome, c]));

        const catLabConsumo = catByNome.get("Laboratório - Consumo");
        const catLabEquip = catByNome.get("Laboratório - Equipamentos");
        const catLimpeza = catByNome.get("Material de Limpeza");
        if (!catLabConsumo || !catLabEquip || !catLimpeza) {
          throw new Error("Categorias essenciais não encontradas.");
        }

        // Map active ConsolidacaoTecnica + codigoPncpReferencia per category (2027)
        const consolidacoes2027 = await tx.consolidacaoTecnica.findMany({
          where: { pcaAno: 2027 },
          orderBy: { createdAt: "asc" },
        });
        const consByCatId = new Map<string, (typeof consolidacoes2027)[number]>();
        for (const c of consolidacoes2027) {
          if (!consByCatId.has(c.categoriaId)) consByCatId.set(c.categoriaId, c);
        }

        // Also capture existing codigoPncpReferencia from FANAT's own items per category
        const pncpByCatId = new Map<string, string>();
        for (const d of dfdsFanat) {
          for (const it of d.itens) {
            if (it.codigoPncpReferencia && !pncpByCatId.has(it.categoriaId)) {
              pncpByCatId.set(it.categoriaId, it.codigoPncpReferencia);
            }
            if (it.consolidacaoTecnicaId && !consByCatId.has(it.categoriaId)) {
              const found = consolidacoes2027.find((c) => c.id === it.consolidacaoTecnicaId);
              if (found) consByCatId.set(it.categoriaId, found);
            }
          }
        }

        const before = await computeFanatTotals(tx, fanat.id);

        // ===================================================================
        // BLOCO A: PADRONIZAÇÃO DE BÉQUERES (20 -> 14 no catálogo)
        // ===================================================================
        for (const bv of BEQUERES_VIDRO) {
          const prim = await tx.itemCatalogo.findUnique({ where: { id: bv.primaryCatId } });
          if (!prim) {
            errors.push(`Béquer vidro ${bv.vol}: primaryCatId ${bv.primaryCatId} não encontrado.`);
            continue;
          }

          // Collect all catalog names to redirect (primary + merged)
          const oldNames = [prim.item];
          const secRows = [];
          for (const sid of bv.mergeCatIds) {
            const sec = await tx.itemCatalogo.findUnique({ where: { id: sid } });
            if (!sec) {
              warnings.push(`Béquer vidro ${bv.vol}: mergeCatId ${sid} já não existe (pulado).`);
            } else {
              oldNames.push(sec.item);
              secRows.push(sec);
            }
          }

          // Update primary catalog item
          await tx.itemCatalogo.update({
            where: { id: prim.id },
            data: { item: bv.nomePadrao, valor: bv.valor, tipoBem: "CONSUMO" },
          });

          // Find all ItemDfd matching ANY of the oldNames in Laboratório - Consumo
          const affected = await tx.itemDfd.findMany({
            where: {
              categoriaId: catLabConsumo.id,
              excluidoTecnicamente: false,
              OR: [
                { itemCatalogoNome: { in: oldNames } },
                { itemNomeLivre: { in: oldNames } },
              ],
            },
          });

          for (const it of affected) {
            const qtd = Number(it.quantidade ?? 1);
            const novoTotal = r2(qtd * bv.valor);
            await tx.itemDfd.update({
              where: { id: it.id },
              data: {
                itemCatalogoNome: bv.nomePadrao,
                itemNomeLivre: null,
                tipoBem: "CONSUMO",
                valorUnit: bv.valor,
                valorTotal: novoTotal,
                itemSubstituidoNome: it.itemSubstituidoNome ?? it.itemCatalogoNome ?? it.itemNomeLivre,
                itemSubstituidoValorUnit: it.itemSubstituidoValorUnit ?? it.valorUnit,
                itemSubstituidoTipoBem: it.itemSubstituidoTipoBem ?? it.tipoBem,
                substituicaoJustificativa: `Padronização de béqueres de vidro borossilicato forma baixa (${bv.vol} = R$ ${bv.valor.toFixed(2)}). ${JUSTIFICATIVA_BASE}`,
                substituicaoEm: agora,
              },
            });
            if (it.consolidacaoTecnicaId) consolidacoesTocar.add(it.consolidacaoTecnicaId);
            dfdsRevalidar.add(it.dfdId);
          }

          // Delete merged secondary catalog rows
          for (const sec of secRows) {
            await tx.solicitacaoAutorizacaoCotaGeral.updateMany({
              where: { itemCatalogoId: sec.id },
              data: { itemCatalogoId: prim.id },
            });
            await tx.itemCatalogo.delete({ where: { id: sec.id } });
          }

          log.push(`Béquer Vidro ${bv.vol}: ${affected.length} ItemDfd padronizados para R$ ${bv.valor.toFixed(2)} (${secRows.length} catálogos mesclados)`);
        }

        // Polipropileno (6 volumetrias: padronizar nome, preservar valores)
        for (const bp of BEQUERES_PP) {
          const ic = await tx.itemCatalogo.findUnique({ where: { id: bp.catId } });
          if (!ic) {
            warnings.push(`Béquer PP ${bp.nomePadrao}: catId ${bp.catId} não encontrado.`);
            continue;
          }
          const oldName = ic.item;
          await tx.itemCatalogo.update({
            where: { id: ic.id },
            data: { item: bp.nomePadrao, valor: bp.valor, tipoBem: "CONSUMO" },
          });

          const affected = await tx.itemDfd.findMany({
            where: {
              categoriaId: catLabConsumo.id,
              excluidoTecnicamente: false,
              OR: [
                { itemCatalogoNome: { equals: oldName, mode: "insensitive" } },
                { itemNomeLivre: { equals: oldName, mode: "insensitive" } },
              ],
            },
          });
          for (const it of affected) {
            await tx.itemDfd.update({
              where: { id: it.id },
              data: {
                itemCatalogoNome: bp.nomePadrao,
                itemNomeLivre: null,
                tipoBem: "CONSUMO",
                itemSubstituidoNome: it.itemSubstituidoNome ?? it.itemCatalogoNome ?? it.itemNomeLivre,
                substituicaoJustificativa: `Padronização de nomenclatura de béquer de polipropileno. ${JUSTIFICATIVA_BASE}`,
                substituicaoEm: agora,
              },
            });
            if (it.consolidacaoTecnicaId) consolidacoesTocar.add(it.consolidacaoTecnicaId);
            dfdsRevalidar.add(it.dfdId);
          }
          log.push(`Béquer PP: "${oldName}" -> "${bp.nomePadrao}" (${affected.length} ItemDfd)`);
        }

        // ===================================================================
        // BLOCO B: 2 UNIFICAÇÕES 100% SEGURAS (Respirador + Proveta 100mL)
        // ===================================================================
        // B1) Respirador Semifacial (cmwrzmdqp00s6nq3kl5ro3gun)
        const respCat = await tx.itemCatalogo.findUnique({ where: { id: "cmwrzmdqp00s6nq3kl5ro3gun" } });
        if (respCat) {
          const respOld = respCat.item;
          const respNovo =
            "Respirador semifacial reutilizável em elastômero/silicone ajustável, equipado com par de cartuchos químicos para gases ácidos e vapores orgânicos, com CA vigente";
          await tx.itemCatalogo.update({
            where: { id: respCat.id },
            data: { item: respNovo, valor: 200.0, tipoBem: "CONSUMO" },
          });
          const respItems = await tx.itemDfd.findMany({
            where: {
              categoriaId: catLabConsumo.id,
              excluidoTecnicamente: false,
              OR: [{ itemCatalogoNome: respOld }, { itemNomeLivre: respOld }],
            },
          });
          for (const it of respItems) {
            const qtd = Number(it.quantidade ?? 1);
            await tx.itemDfd.update({
              where: { id: it.id },
              data: {
                itemCatalogoNome: respNovo,
                itemNomeLivre: null,
                valorUnit: 200.0,
                valorTotal: r2(qtd * 200.0),
                itemSubstituidoNome: it.itemSubstituidoNome ?? respOld,
                itemSubstituidoValorUnit: it.itemSubstituidoValorUnit ?? it.valorUnit,
                substituicaoJustificativa: `Padronização sem marca e unificação de preço unitário (R$ 200,00). ${JUSTIFICATIVA_BASE}`,
                substituicaoEm: agora,
              },
            });
            if (it.consolidacaoTecnicaId) consolidacoesTocar.add(it.consolidacaoTecnicaId);
          }
          log.push(`Respirador Semifacial: ${respItems.length} ItemDfd padronizados sem marca a R$ 200,00`);
        } else {
          errors.push("Respirador 3M 6200 (cmwrzmdqp00s6nq3kl5ro3gun) não encontrado no catálogo.");
        }

        // B2) Proveta Graduada de Vidro 100 mL — ajustar APENAS L438 da FANAT (DFD #10, Qtd 3, R$ 31 -> R$ 28)
        const dfd10 = dfdByNum.get(10);
        if (dfd10) {
          const provetaL438 = await tx.itemDfd.findFirst({
            where: {
              dfdId: dfd10.id,
              excluidoTecnicamente: false,
              categoriaId: catLabConsumo.id,
              OR: [
                { itemCatalogoNome: { contains: "Proveta Graduada de Vidro Com Base de Polipropileno 100mL", mode: "insensitive" } },
                { itemNomeLivre: { contains: "Proveta", mode: "insensitive" } },
              ],
            },
          });
          if (provetaL438) {
            const qtd = Number(provetaL438.quantidade ?? 3);
            await tx.itemDfd.update({
              where: { id: provetaL438.id },
              data: {
                valorUnit: 28.0,
                valorTotal: r2(qtd * 28.0),
                itemSubstituidoValorUnit: provetaL438.itemSubstituidoValorUnit ?? provetaL438.valorUnit,
                substituicaoJustificativa: `Padronização de valor unitário da Proveta 100mL para o valor de catálogo (R$ 28,00). ${JUSTIFICATIVA_BASE}`,
                substituicaoEm: agora,
              },
            });
            if (provetaL438.consolidacaoTecnicaId) consolidacoesTocar.add(provetaL438.consolidacaoTecnicaId);
            log.push(`Proveta 100mL (L438 DFD #10): Qtd ${qtd} x R$ 31,00 -> R$ 28,00`);
          } else {
            errors.push("Proveta L438 no DFD #10 da FANAT não encontrada.");
          }
        }

        // ===================================================================
        // BLOCO C: 16 ITENS NOVOS DA QUÍMICA (14 limpos + L262 + L186)
        // ===================================================================
        for (const nv of NOVOS_16_QUIMICA) {
          const dfdAlvo = dfdByNum.get(nv.dfdNumero);
          const catAlvo = catByNome.get(nv.catNome);
          if (!dfdAlvo || !catAlvo) {
            errors.push(`Novo L${nv.linha}: DFD #${nv.dfdNumero} ou categoria "${nv.catNome}" não encontrado.`);
            continue;
          }

          // Upsert catalog entry
          await tx.itemCatalogo.upsert({
            where: { categoriaId_item: { categoriaId: catAlvo.id, item: nv.nome } },
            create: {
              categoriaId: catAlvo.id,
              item: nv.nome,
              valor: nv.vUnit,
              tipoBem: nv.tipoBem,
              ativo: true,
            },
            update: { valor: nv.vUnit, tipoBem: nv.tipoBem, ativo: true },
          });

          // Check idempotency: skip if already added to this DFD with same name
          const jaExiste = await tx.itemDfd.findFirst({
            where: {
              dfdId: dfdAlvo.id,
              categoriaId: catAlvo.id,
              itemCatalogoNome: nv.nome,
              excluidoTecnicamente: false,
            },
          });
          if (jaExiste) {
            warnings.push(`Novo L${nv.linha} ("${nv.nome.slice(0, 45)}") já existe no DFD #${nv.dfdNumero} — pulado.`);
            continue;
          }

          const cons = consByCatId.get(catAlvo.id);
          const pncpRef = pncpByCatId.get(catAlvo.id) ?? cons?.codigoPca ?? cons?.codigosPncp?.[0] ?? null;
          await tx.itemDfd.create({
            data: {
              dfdId: dfdAlvo.id,
              tipo: "MATERIAL",
              enquadramento: "GERAL",
              categoriaId: catAlvo.id,
              itemCatalogoNome: nv.nome,
              tipoBem: nv.tipoBem,
              quantidade: nv.qtd,
              valorUnit: nv.vUnit,
              valorTotal: r2(nv.qtd * nv.vUnit),
              correlacao: nv.corr,
              processoSeiOrigem: PROCESSO_SEI_FANAT,
              setorSolicitanteTexto: "FANAT - Química",
              consolidacaoTecnicaId: cons?.id ?? null,
              codigoPncpReferencia: pncpRef,
            },
          });
          if (cons?.id) consolidacoesTocar.add(cons.id);
          log.push(`Novo L${nv.linha} -> DFD #${nv.dfdNumero} [${nv.catNome}]: ${nv.qtd} x R$ ${nv.vUnit.toFixed(2)} = R$ ${r2(nv.qtd * nv.vUnit).toFixed(2)} ("${nv.nome.slice(0, 55)}")`);
        }

        // ===================================================================
        // BLOCO D: 9 ACRÉSCIMOS DE QTD + 1 REDUÇÃO (L457 Ímãs)
        // ===================================================================
        for (const aj of AJUSTES_QTD) {
          const dfdAlvo = dfdByNum.get(aj.dfdNumero);
          if (!dfdAlvo) {
            errors.push(`Ajuste Qtd L${aj.linha}: DFD #${aj.dfdNumero} não encontrado.`);
            continue;
          }
          const itensDfd = await tx.itemDfd.findMany({
            where: { dfdId: dfdAlvo.id, excluidoTecnicamente: false },
          });
          const alvo = itensDfd.find((it) => {
            const nm = normWs(it.itemCatalogoNome ?? it.itemNomeLivre);
            return (
              nm.includes(normWs(aj.matchSub)) &&
              Math.abs(Number(it.quantidade ?? 0) - aj.qtdAntes) < 0.01 &&
              Math.abs(Number(it.valorUnit ?? 0) - aj.vUnit) < 0.05
            );
          });
          if (!alvo) {
            errors.push(`Ajuste Qtd L${aj.linha} (${aj.matchSub}, Qtd ${aj.qtdAntes} x R$ ${aj.vUnit}) não encontrado no DFD #${aj.dfdNumero}.`);
            continue;
          }
          const novoTot = r2(aj.qtdDepois * Number(alvo.valorUnit));
          await tx.itemDfd.update({
            where: { id: alvo.id },
            data: {
              quantidade: aj.qtdDepois,
              valorTotal: novoTot,
              substituicaoJustificativa: `Revisão de quantidade na Diligência FANAT (Qtd ${aj.qtdAntes} -> ${aj.qtdDepois}). ${JUSTIFICATIVA_BASE}`,
              substituicaoEm: agora,
            },
          });
          if (alvo.consolidacaoTecnicaId) consolidacoesTocar.add(alvo.consolidacaoTecnicaId);
          log.push(`Ajuste Qtd L${aj.linha} (DFD #${aj.dfdNumero}): ${aj.qtdAntes} -> ${aj.qtdDepois} (R$ ${Number(alvo.valorTotal).toFixed(2)} -> R$ ${novoTot.toFixed(2)})`);
        }

        // ===================================================================
        // BLOCO E: DESMEMBRAMENTO RESISTORES L445-L447 (DFD #10, Lab. Consumo, OP)
        // ===================================================================
        if (dfd10) {
          const itens10 = await tx.itemDfd.findMany({
            where: { dfdId: dfd10.id, excluidoTecnicamente: false },
          });
          const resOrig = itens10.find((it) =>
            normWs(it.itemCatalogoNome ?? it.itemNomeLivre).includes("resistores (100 ohms"),
          );
          if (!resOrig) {
            errors.push("Item original Resistores (100 Ohms, 220 Ohms e 470 Ohms) não encontrado no DFD #10.");
          } else {
            const resSpecs = [
              "Resistor 100 Ohm, 2 W (kit com 20 unidades)",
              "Resistor 220 Ohm, 2 W (kit com 20 unidades)",
              "Resistor 4700 Ohm, 2 W (kit com 20 unidades)",
            ];
            for (const nomeRes of resSpecs) {
              await tx.itemCatalogo.upsert({
                where: { categoriaId_item: { categoriaId: catLabConsumo.id, item: nomeRes } },
                create: { categoriaId: catLabConsumo.id, item: nomeRes, valor: 16.0, tipoBem: "CONSUMO", ativo: true },
                update: { valor: 16.0, tipoBem: "CONSUMO", ativo: true },
              });
            }
            // Update original item -> Resistor 100 Ohm (1 x 16)
            await tx.itemDfd.update({
              where: { id: resOrig.id },
              data: {
                categoriaId: catLabConsumo.id,
                itemCatalogoNome: resSpecs[0],
                itemNomeLivre: null,
                tipoBem: "CONSUMO",
                quantidade: 1,
                valorUnit: 16.0,
                valorTotal: 16.0,
                itemSubstituidoNome: resOrig.itemSubstituidoNome ?? resOrig.itemCatalogoNome ?? resOrig.itemNomeLivre,
                itemSubstituidoValorUnit: resOrig.itemSubstituidoValorUnit ?? resOrig.valorUnit,
                substituicaoJustificativa: `Desmembramento 1->3 dos resistores (L445-L447) mantidos em Laboratório - Consumo. ${JUSTIFICATIVA_BASE}`,
                substituicaoEm: agora,
              },
            });
            // Create 220 Ohm and 4700 Ohm in DFD #10 (same OP + consolidation + PNCP)
            for (const nomeRes of resSpecs.slice(1)) {
              await tx.itemDfd.create({
                data: {
                  dfdId: dfd10.id,
                  tipo: "MATERIAL",
                  enquadramento: resOrig.enquadramento,
                  categoriaId: catLabConsumo.id,
                  itemCatalogoNome: nomeRes,
                  tipoBem: "CONSUMO",
                  quantidade: 1,
                  valorUnit: 16.0,
                  valorTotal: 16.0,
                  correlacao: resOrig.correlacao,
                  processoSeiOrigem: resOrig.processoSeiOrigem ?? PROCESSO_SEI_FANAT,
                  setorSolicitanteTexto: resOrig.setorSolicitanteTexto ?? "FANAT - Física",
                  consolidacaoTecnicaId: resOrig.consolidacaoTecnicaId,
                  codigoPncpReferencia: resOrig.codigoPncpReferencia,
                },
              });
            }
            if (resOrig.consolidacaoTecnicaId) consolidacoesTocar.add(resOrig.consolidacaoTecnicaId);
            log.push("Desmembramento Resistores (DFD #10, Lab. Consumo, OP): 50 x R$ 16 (R$ 800) -> 3 kits x R$ 16 (R$ 48)");
          }
        }

        // ===================================================================
        // BLOCO F: 11 EXCLUSÕES SOLICITADAS PELA FANAT (excluidoTecnicamente = true)
        // ===================================================================
        const usedExclIds = new Set<string>();
        for (const ex of EXCLUSOES_11_FANAT) {
          const dfdAlvo = dfdByNum.get(ex.dfdNumero);
          if (!dfdAlvo) {
            errors.push(`Exclusão L${ex.linha}: DFD #${ex.dfdNumero} não encontrado.`);
            continue;
          }
          const itensDfd = await tx.itemDfd.findMany({
            where: { dfdId: dfdAlvo.id, excluidoTecnicamente: false },
          });
          const alvo = itensDfd.find((it) => {
            if (usedExclIds.has(it.id)) return false;
            const nm = normWs(it.itemCatalogoNome ?? it.itemNomeLivre);
            return (
              nm.includes(normWs(ex.matchSub)) &&
              Math.abs(Number(it.quantidade ?? 0) - ex.qtd) < 0.01 &&
              Math.abs(Number(it.valorUnit ?? 0) - ex.vUnit) < 0.05 &&
              it.enquadramento === ex.enq
            );
          });
          if (!alvo) {
            errors.push(`Exclusão L${ex.linha} (${ex.matchSub}, Qtd ${ex.qtd} x R$ ${ex.vUnit}, ${ex.enq}) não encontrada no DFD #${ex.dfdNumero}.`);
            continue;
          }
          usedExclIds.add(alvo.id);
          await tx.itemDfd.update({
            where: { id: alvo.id },
            data: {
              excluidoTecnicamente: true,
              exclusaoTecnicaJustificativa: `Exclusão por duplicidade solicitada pela própria FANAT na Diligência SEI ${PROCESSO_SEI_FANAT} (linha ${ex.linha} da planilha).`,
              exclusaoTecnicaEm: agora,
            },
          });
          if (alvo.consolidacaoTecnicaId) consolidacoesTocar.add(alvo.consolidacaoTecnicaId);
          log.push(`Exclusão auditada L${ex.linha} (DFD #${ex.dfdNumero}, ${ex.enq}): -R$ ${Number(alvo.valorTotal).toFixed(2)}`);
        }

        // ===================================================================
        // BLOCO G: MOVIMENTAÇÃO DE L14 (Formol 10% 1L) Expediente -> Lab. Consumo
        // ===================================================================
        const dfd11 = dfdByNum.get(11);
        if (dfd11) {
          const l14Item = await tx.itemDfd.findFirst({
            where: {
              dfdId: dfd11.id,
              excluidoTecnicamente: false,
              OR: [
                { itemCatalogoNome: { contains: "Formaldeído 10%", mode: "insensitive" } },
                { itemNomeLivre: { contains: "Formaldeído 10%", mode: "insensitive" } },
              ],
            },
          });
          if (!l14Item) {
            errors.push("L14 (Formaldeído 10% 1 litro) não encontrado no DFD #11.");
          } else {
            const novoNomeL14 =
              "Formaldeído (Formol) solução aquosa a 10%, tamponado ou neutro, para conservação biológica, frasco de 1 litro";
            // Update exclusive catalog item cmwrzmec001lsnq3kvss2svn3 to Laboratório - Consumo
            const catL14 = await tx.itemCatalogo.findUnique({ where: { id: "cmwrzmec001lsnq3kvss2svn3" } });
            if (catL14) {
              await tx.itemCatalogo.update({
                where: { id: catL14.id },
                data: { categoriaId: catLabConsumo.id, item: novoNomeL14, tipoBem: "CONSUMO" },
              });
            }
            const mov = await sincronizarMovimentacaoCategoriaItemTx(tx, {
              itemDfdId: l14Item.id,
              novaCategoriaId: catLabConsumo.id,
              justificativa: `Recategorização de reagente laboratorial (Formol 10% 1L) de Material de Expediente para Laboratório - Consumo. ${JUSTIFICATIVA_BASE}`,
              autorNome: "PROAD (Diligência FANAT)",
              novoItemCatalogoNome: novoNomeL14,
              limparNomeLivre: true,
              novoTipoBem: "CONSUMO",
            });
            // Ensure codigoPncpReferencia matches Lab. Consumo
            const consLabCons = consByCatId.get(catLabConsumo.id);
            const pncpLabCons = pncpByCatId.get(catLabConsumo.id) ?? consLabCons?.codigoPca ?? consLabCons?.codigosPncp?.[0] ?? null;
            if (pncpLabCons) {
              await tx.itemDfd.update({
                where: { id: l14Item.id },
                data: { codigoPncpReferencia: pncpLabCons },
              });
            }
            if (mov.consolidacaoOrigemId) consolidacoesTocar.add(mov.consolidacaoOrigemId);
            if (mov.consolidacaoDestinoId) consolidacoesTocar.add(mov.consolidacaoDestinoId);
            log.push(`Movido L14 (Formol 10% 1L, R$ 2.000,00): Material de Expediente -> Laboratório - Consumo`);
          }
        }

        // ===================================================================
        // BLOCO H: ATUALIZAÇÃO C4 (71 exclusivos + 7 livres + 2 Luvas nitrílicas)
        // ===================================================================
        // H1) Luvas nitrílicas L39 / L40 (desvincular somente FANAT do catálogo compartilhado de luva látex!)
        for (const lv of c4Payload.c4Luvas) {
          const dfdAlvo = dfdByNum.get(lv.dfdNumero);
          if (!dfdAlvo) continue;
          await tx.itemCatalogo.upsert({
            where: { categoriaId_item: { categoriaId: catLimpeza.id, item: lv.novoNome } },
            create: {
              categoriaId: catLimpeza.id,
              item: lv.novoNome,
              descricaoTecnica: lv.descTecnica,
              valor: lv.vUnit,
              tipoBem: "CONSUMO",
              ativo: true,
            },
            update: { descricaoTecnica: lv.descTecnica, valor: lv.vUnit, tipoBem: "CONSUMO", ativo: true },
          });

          const itensDfd = await tx.itemDfd.findMany({
            where: { dfdId: dfdAlvo.id, excluidoTecnicamente: false, categoriaId: catLimpeza.id },
          });
          const alvo = itensDfd.find(
            (it) =>
              normWs(it.itemCatalogoNome ?? it.itemNomeLivre) === normWs(lv.sysName) &&
              Math.abs(Number(it.quantidade ?? 0) - lv.qtd) < 0.01 &&
              Math.abs(Number(it.valorUnit ?? 0) - lv.vUnit) < 0.05,
          );
          if (!alvo) {
            warnings.push(`C4 Luva L${lv.linha} não encontrada no DFD #${lv.dfdNumero}.`);
            continue;
          }
          await tx.itemDfd.update({
            where: { id: alvo.id },
            data: {
              itemCatalogoNome: lv.novoNome,
              itemNomeLivre: null,
              itemSubstituidoNome: alvo.itemSubstituidoNome ?? alvo.itemCatalogoNome ?? alvo.itemNomeLivre,
              substituicaoJustificativa: `Desvinculação de Luva látex compartilhada para item próprio de Luva nitrílica da FANAT - Química (preservando demais unidades). ${JUSTIFICATIVA_BASE}`,
              substituicaoEm: agora,
            },
          });
          if (alvo.consolidacaoTecnicaId) consolidacoesTocar.add(alvo.consolidacaoTecnicaId);
          log.push(`C4 Luva nitrílica L${lv.linha} (DFD #${lv.dfdNumero}): desvinculada sem tocar nas outras unidades`);
        }

        // H2) 71 Exclusivos FANAT (atualizar catálogo exclusivo + ItemDfd da FANAT, preservando Qtd/Valor)
        let c4ExclOk = 0;
        for (const ex of c4Payload.c4Exclusivos) {
          if (normWs(ex.sysName) === normWs(ex.novoNome)) continue;
          const ic = await tx.itemCatalogo.findUnique({ where: { id: ex.catId } });
          if (!ic) {
            warnings.push(`C4 L${ex.linha}: catId ${ex.catId} não encontrado.`);
            continue;
          }
          // Safety double-check: confirm catalog item is NOT used by non-FANAT DFDs!
          const usosOutrasUnidades = await tx.itemDfd.count({
            where: {
              categoriaId: ic.categoriaId,
              excluidoTecnicamente: false,
              dfd: { unidadeId: { not: fanat.id } },
              OR: [{ itemCatalogoNome: ic.item }, { itemNomeLivre: ic.item }],
            },
          });
          if (usosOutrasUnidades > 0) {
            warnings.push(`C4 L${ex.linha}: catálogo "${ic.item.slice(0, 40)}" tem ${usosOutrasUnidades} uso(s) fora da FANAT — preservado!`);
            continue;
          }
          // Check collision with existing catalog name in same category
          const col = await tx.itemCatalogo.findFirst({
            where: { categoriaId: ic.categoriaId, item: ex.novoNome, id: { not: ic.id } },
          });
          const oldItemName = ic.item;
          if (!col) {
            await tx.itemCatalogo.update({
              where: { id: ic.id },
              data: { item: ex.novoNome },
            });
          }
          const itensFanatAlvo = await tx.itemDfd.findMany({
            where: {
              categoriaId: ic.categoriaId,
              dfd: { unidadeId: fanat.id, ano: 2027 },
              excluidoTecnicamente: false,
              OR: [{ itemCatalogoNome: oldItemName }, { itemNomeLivre: oldItemName }],
            },
          });
          for (const it of itensFanatAlvo) {
            await tx.itemDfd.update({
              where: { id: it.id },
              data: {
                itemCatalogoNome: ex.novoNome,
                itemNomeLivre: null,
                itemSubstituidoNome: it.itemSubstituidoNome ?? oldItemName,
                substituicaoJustificativa: `Atualização de especificação detalhada/sem marca da Diligência FANAT (Qtd e Valor inalterados). ${JUSTIFICATIVA_BASE}`,
                substituicaoEm: agora,
              },
            });
            if (it.consolidacaoTecnicaId) consolidacoesTocar.add(it.consolidacaoTecnicaId);
          }
          c4ExclOk++;
        }
        log.push(`C4 Exclusivos FANAT atualizados: ${c4ExclOk} itens (Qtd/Valor preservados)`);

        // H3) 7 Livres / espaços duplos (atualizar ItemDfd da FANAT + catálogo exclusivo se existir)
        let c4LivOk = 0;
        for (const lv of c4Payload.c4Livres) {
          const dfdAlvo = dfdByNum.get(lv.dfdNumero);
          if (!dfdAlvo) continue;
          const itensDfd = await tx.itemDfd.findMany({
            where: { dfdId: dfdAlvo.id, excluidoTecnicamente: false },
          });
          const alvo = itensDfd.find(
            (it) =>
              normWs(it.itemCatalogoNome ?? it.itemNomeLivre) === normWs(lv.sysName) &&
              Math.abs(Number(it.quantidade ?? 0) - lv.qtd) < 0.01 &&
              Math.abs(Number(it.valorUnit ?? 0) - lv.vUnit) < 0.05,
          );
          if (!alvo) {
            warnings.push(`C4 Livre L${lv.linha} não encontrado no DFD #${lv.dfdNumero}.`);
            continue;
          }
          const origName = alvo.itemCatalogoNome ?? alvo.itemNomeLivre ?? lv.sysName;
          // Also update matching exclusive catalog entry if any
          const ic = await tx.itemCatalogo.findFirst({
            where: { categoriaId: alvo.categoriaId, item: origName },
          });
          if (ic) {
            const outros = await tx.itemDfd.count({
              where: {
                categoriaId: ic.categoriaId,
                excluidoTecnicamente: false,
                dfd: { unidadeId: { not: fanat.id } },
                OR: [{ itemCatalogoNome: ic.item }, { itemNomeLivre: ic.item }],
              },
            });
            const col = await tx.itemCatalogo.findFirst({
              where: { categoriaId: ic.categoriaId, item: lv.novoNome, id: { not: ic.id } },
            });
            if (outros === 0 && !col) {
              await tx.itemCatalogo.update({ where: { id: ic.id }, data: { item: lv.novoNome } });
            }
          }
          await tx.itemDfd.update({
            where: { id: alvo.id },
            data: {
              ...(alvo.itemCatalogoNome ? { itemCatalogoNome: lv.novoNome } : { itemNomeLivre: lv.novoNome }),
              itemSubstituidoNome: alvo.itemSubstituidoNome ?? origName,
              substituicaoJustificativa: `Atualização de especificação detalhada/sem marca da Diligência FANAT (Qtd e Valor inalterados). ${JUSTIFICATIVA_BASE}`,
              substituicaoEm: agora,
            },
          });
          if (alvo.consolidacaoTecnicaId) consolidacoesTocar.add(alvo.consolidacaoTecnicaId);
          c4LivOk++;
        }
        log.push(`C4 Livres/espaços atualizados: ${c4LivOk} itens (Qtd/Valor preservados)`);

        // ===================================================================
        // BLOCO I: RECOMPILAÇÃO COMPLETA DE ItemEtp EM TODAS AS CONSOLIDAÇÕES TOCADAS
        // ===================================================================
        for (const cid of consolidacoesTocar) {
          await recompilarItensEtpPreservandoEspecificacoesTx(tx, cid);
        }
        log.push(`ItemEtp recompilado em ${consolidacoesTocar.size} consolidação(ões) técnica(s)`);

        const after = await computeFanatTotals(tx, fanat.id);
        const resultado = {
          dryRun,
          errors,
          warnings,
          before,
          after,
          deltas: {
            matGeral: r2(after.matGeral - before.matGeral),
            matOp: r2(after.matOp - before.matOp),
            matTotal: r2(after.matTotal - before.matTotal),
            geralTotal: r2(after.geralTotal - before.geralTotal),
          },
          consolidacoesRecompiladas: [...consolidacoesTocar],
          log,
        };

        if (errors.length > 0 && !dryRun) {
          throw new DryRunSentinel({ ...resultado, abortedByErrors: true });
        }
        if (dryRun) {
          throw new DryRunSentinel(resultado);
        }
        return resultado;
      },
      { maxWait: 20000, timeout: 60000 },
    );

    // Revalidate all affected pages
    revalidatePath("/admin/catalogo");
    revalidatePath("/admin/pca");
    revalidatePath("/admin/demandas");
    revalidatePath("/admin/consolidacao");
    revalidatePath("/admin/encaminhamento");
    for (const dfdId of dfdsRevalidar) {
      revalidatePath(`/dfd/${dfdId}`);
    }

    return NextResponse.json(report);
  } catch (err) {
    if (err instanceof DryRunSentinel) {
      return NextResponse.json(err.report, { status: 200 });
    }
    console.error("[conciliar-diligencia-fanat]", err);
    return NextResponse.json(
      { erro: err instanceof Error ? err.message : "Erro interno na conciliação." },
      { status: 500 },
    );
  }
}
