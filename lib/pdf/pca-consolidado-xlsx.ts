import ExcelJS from "exceljs";
import { totaisConsolidado, type LinhaConsolidado } from "@/lib/pca-consolidado";
import {
  agruparConsolidadoPorIdPncp,
  ordenarLinhasConsolidadoOficial,
} from "@/lib/pdf/pca-consolidado-formatacao";

export async function gerarXlsxPcaConsolidado(
  ano: number,
  linhas: LinhaConsolidado[],
): Promise<Buffer> {
  const linhasOrdenadas = ordenarLinhasConsolidadoOficial(linhas);
  const linhasPorPncp = agruparConsolidadoPorIdPncp(linhasOrdenadas);
  const totais = totaisConsolidado(linhasOrdenadas);

  const wb = new ExcelJS.Workbook();
  wb.creator = "Subsistema PCA — PROAD/UERN";
  wb.created = new Date();

  const AZUL_UERN = "FF353C7C";
  const AZUL_ESCURO = "FF1F4E78";
  const AZUL_TOTAL_COL = "FFD9E2F3";
  const ZEBRA = "FFF8FAFC";
  const BORDA_COR = "FFCBD5E1";

  const borderThin: Partial<ExcelJS.Borders> = {
    top: { style: "thin", color: { argb: BORDA_COR } },
    left: { style: "thin", color: { argb: BORDA_COR } },
    bottom: { style: "thin", color: { argb: BORDA_COR } },
    right: { style: "thin", color: { argb: BORDA_COR } },
  };

  // --- ABA 1: Consolidado (modelo oficial) ---
  const ws = wb.addWorksheet("Consolidado", {
    views: [{ state: "frozen", ySplit: 4 }],
    pageSetup: {
      orientation: "portrait",
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      paperSize: 9,
    },
  });

  ws.columns = [
    { key: "rubrica", width: 34 },
    { key: "modalidade", width: 20 },
    { key: "categoria", width: 52 },
    { key: "convenio", width: 16 },
    { key: "recursosExtra", width: 16 },
    { key: "fonte500", width: 18 },
    { key: "total", width: 18 },
    { key: "codigoPncp", width: 18 },
  ];

  ws.mergeCells("A1:H1");
  ws.getCell("A1").value = "FUNDAÇÃO UNIVERSIDADE DO ESTADO DO RIO GRANDE DO NORTE — UERN";
  ws.getCell("A1").font = { name: "Calibri", size: 12, bold: true, color: { argb: "FFFFFFFF" } };
  ws.getCell("A1").fill = { type: "pattern", pattern: "solid", fgColor: { argb: AZUL_UERN } };
  ws.getCell("A1").alignment = { horizontal: "center", vertical: "middle" };
  ws.getRow(1).height = 24;

  ws.mergeCells("A2:H2");
  ws.getCell("A2").value = `PLANO DE CONTRATAÇÕES ANUAIS – PCA ${ano}`;
  ws.getCell("A2").font = { name: "Calibri", size: 11, bold: true, color: { argb: "FFFFFFFF" } };
  ws.getCell("A2").fill = { type: "pattern", pattern: "solid", fgColor: { argb: AZUL_ESCURO } };
  ws.getCell("A2").alignment = { horizontal: "center", vertical: "middle" };
  ws.getRow(2).height = 20;

  ws.getRow(3).height = 6;

  const headers = [
    "Classificação / Rubrica Geral",
    "Modalidade",
    "Subclassificação",
    "Convênios",
    "Outras fontes",
    "Fonte 500",
    "TOTAL",
    "ID PNCP",
  ];
  const rHead = ws.getRow(4);
  headers.forEach((h, i) => {
    const cell = rHead.getCell(i + 1);
    cell.value = h;
    cell.font = { name: "Calibri", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: AZUL_ESCURO } };
    cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    cell.border = borderThin;
  });
  rHead.height = 24;
  ws.autoFilter = "A4:H4";

  const startRow = 5;
  linhasOrdenadas.forEach((l, idx) => {
    const rowNum = startRow + idx;
    const row = ws.getRow(rowNum);
    row.getCell(1).value = l.rubricaExibicao;
    row.getCell(2).value = l.modalidade;
    row.getCell(3).value = l.categoriaNome;
    row.getCell(4).value = l.convenio;
    row.getCell(5).value = l.recursosExtra;
    row.getCell(6).value = l.fonte500;
    row.getCell(7).value = { formula: `SUM(D${rowNum}:F${rowNum})`, result: l.total };
    row.getCell(8).value = l.codigoPncp ?? "—";

    const isZebra = idx % 2 === 1;
    for (let c = 1; c <= 8; c++) {
      const cell = row.getCell(c);
      cell.font = {
        name: "Calibri",
        size: 9.5,
        bold: c === 1 || c === 7,
        color: { argb: "FF0F172A" },
      };
      cell.border = borderThin;
      if (c === 7) {
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: AZUL_TOTAL_COL } };
      } else if (isZebra) {
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: ZEBRA } };
      }
      if (c === 1 || c === 2 || c === 8) {
        cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
      } else if (c === 3) {
        cell.alignment = { horizontal: "left", vertical: "middle", wrapText: true };
      } else {
        cell.alignment = { horizontal: "right", vertical: "middle" };
        cell.numFmt = "R$ #,##0.00";
      }
    }
  });

  // Mescla vertical da coluna Classificação / Rubrica Geral
  let grpStart = startRow;
  for (let i = 1; i <= linhasOrdenadas.length; i++) {
    const mudou =
      i === linhasOrdenadas.length ||
      linhasOrdenadas[i].rubricaExibicao !== linhasOrdenadas[i - 1].rubricaExibicao;
    if (mudou) {
      const grpEnd = startRow + i - 1;
      if (grpEnd > grpStart) {
        ws.mergeCells(grpStart, 1, grpEnd, 1);
      }
      ws.getCell(grpStart, 1).fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FFFFFFFF" },
      };
      ws.getCell(grpStart, 1).alignment = {
        horizontal: "center",
        vertical: "middle",
        wrapText: true,
      };
      grpStart = grpEnd + 1;
    }
  }

  const endRow = Math.max(startRow, startRow + linhasOrdenadas.length - 1);
  const totalRowNum = startRow + linhasOrdenadas.length;
  const rTot = ws.getRow(totalRowNum);
  ws.mergeCells(totalRowNum, 1, totalRowNum, 3);
  rTot.getCell(1).value = "TOTAIS";
  if (linhasOrdenadas.length > 0) {
    rTot.getCell(4).value = { formula: `SUM(D${startRow}:D${endRow})`, result: totais.convenio };
    rTot.getCell(5).value = { formula: `SUM(E${startRow}:E${endRow})`, result: totais.recursosExtra };
    rTot.getCell(6).value = { formula: `SUM(F${startRow}:F${endRow})`, result: totais.fonte500 };
    rTot.getCell(7).value = { formula: `SUM(G${startRow}:G${endRow})`, result: totais.total };
  } else {
    rTot.getCell(4).value = 0;
    rTot.getCell(5).value = 0;
    rTot.getCell(6).value = 0;
    rTot.getCell(7).value = 0;
  }
  rTot.getCell(8).value = `${linhasOrdenadas.length} linhas`;
  rTot.height = 22;
  for (let c = 1; c <= 8; c++) {
    const cell = rTot.getCell(c);
    cell.font = { name: "Calibri", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: AZUL_ESCURO } };
    cell.border = borderThin;
    if (c >= 4 && c <= 7) {
      cell.numFmt = "R$ #,##0.00";
      cell.alignment = { horizontal: "right", vertical: "middle" };
    } else {
      cell.alignment = { horizontal: "center", vertical: "middle" };
    }
  }

  const rRes1 = totalRowNum + 2;
  ws.mergeCells(rRes1, 3, rRes1, 5);
  ws.mergeCells(rRes1, 6, rRes1, 7);
  ws.getCell(rRes1, 3).value = "PCA FONTE 500";
  ws.getCell(rRes1, 6).value = { formula: `F${totalRowNum}`, result: totais.fonte500 };
  ws.getCell(rRes1, 6).numFmt = "R$ #,##0.00";
  for (let c = 3; c <= 7; c++) {
    const cell = ws.getRow(rRes1).getCell(c);
    cell.font = { name: "Calibri", size: 10, bold: true, color: { argb: "FF0F172A" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE2E8F0" } };
    cell.border = borderThin;
    cell.alignment = { horizontal: c >= 6 ? "right" : "center", vertical: "middle" };
  }

  const rRes2 = rRes1 + 1;
  ws.mergeCells(rRes2, 3, rRes2, 5);
  ws.mergeCells(rRes2, 6, rRes2, 7);
  ws.getCell(rRes2, 3).value = "PCA TOTAL (500 + CONVÊNIOS + OUTRAS FONTES)";
  ws.getCell(rRes2, 6).value = { formula: `G${totalRowNum}`, result: totais.total };
  ws.getCell(rRes2, 6).numFmt = "R$ #,##0.00";
  for (let c = 3; c <= 7; c++) {
    const cell = ws.getRow(rRes2).getCell(c);
    cell.font = { name: "Calibri", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: AZUL_UERN } };
    cell.border = borderThin;
    cell.alignment = { horizontal: c >= 6 ? "right" : "center", vertical: "middle" };
  }

  const rPub = rRes2 + 2;
  ws.mergeCells(rPub, 1, rPub, 4);
  ws.getCell(rPub, 1).value = `Publicado no portal PNCP: https://pncp.gov.br/app/pca/08258295000102/${ano}`;
  ws.getCell(rPub, 1).font = { name: "Calibri", size: 9, color: { argb: "FF334155" } };

  ws.mergeCells(rPub + 1, 1, rPub + 1, 4);
  ws.getCell(rPub + 1, 1).value =
    "Publicado no Portal da Instituição: https://portal.uern.br/acessoainformacao/planejamento/";
  ws.getCell(rPub + 1, 1).font = { name: "Calibri", size: 9, color: { argb: "FF334155" } };

  ws.mergeCells(rPub, 6, rPub, 8);
  ws.getCell(rPub, 6).value = "Cicília Raquel Maia Leite";
  ws.getCell(rPub, 6).font = { name: "Calibri", size: 10, bold: true };
  ws.getCell(rPub, 6).alignment = { horizontal: "center" };

  ws.mergeCells(rPub + 1, 6, rPub + 1, 8);
  ws.getCell(rPub + 1, 6).value = "Presidente da FUERN";
  ws.getCell(rPub + 1, 6).font = { name: "Calibri", size: 9, color: { argb: "FF475569" } };
  ws.getCell(rPub + 1, 6).alignment = { horizontal: "center" };

  // --- ABA 2: Por ID PNCP ---
  const wsPncp = wb.addWorksheet("Por ID PNCP", {
    views: [{ state: "frozen", ySplit: 4 }],
  });
  wsPncp.columns = [
    { key: "codigoPncp", width: 20 },
    { key: "rubrica", width: 34 },
    { key: "modalidade", width: 20 },
    { key: "descricao", width: 52 },
    { key: "qtdLinhas", width: 12 },
    { key: "convenio", width: 16 },
    { key: "recursosExtra", width: 16 },
    { key: "fonte500", width: 18 },
    { key: "total", width: 18 },
  ];

  wsPncp.mergeCells("A1:I1");
  wsPncp.getCell("A1").value = "FUNDAÇÃO UNIVERSIDADE DO ESTADO DO RIO GRANDE DO NORTE — UERN";
  wsPncp.getCell("A1").font = { name: "Calibri", size: 12, bold: true, color: { argb: "FFFFFFFF" } };
  wsPncp.getCell("A1").fill = { type: "pattern", pattern: "solid", fgColor: { argb: AZUL_UERN } };
  wsPncp.getCell("A1").alignment = { horizontal: "center", vertical: "middle" };
  wsPncp.getRow(1).height = 24;

  wsPncp.mergeCells("A2:I2");
  wsPncp.getCell("A2").value = `PCA ${ano} — CONSOLIDADO POR ID PNCP (${linhasPorPncp.length} IDs DISTINTOS)`;
  wsPncp.getCell("A2").font = { name: "Calibri", size: 11, bold: true, color: { argb: "FFFFFFFF" } };
  wsPncp.getCell("A2").fill = { type: "pattern", pattern: "solid", fgColor: { argb: AZUL_ESCURO } };
  wsPncp.getCell("A2").alignment = { horizontal: "center", vertical: "middle" };
  wsPncp.getRow(2).height = 20;

  const hPncp = [
    "ID PNCP",
    "Classificação / Rubrica Geral",
    "Modalidade",
    "Objeto / Subclassificação",
    "Qtd. Linhas",
    "Convênios",
    "Outras fontes",
    "Fonte 500",
    "TOTAL",
  ];
  const rHeadP = wsPncp.getRow(4);
  hPncp.forEach((h, i) => {
    const cell = rHeadP.getCell(i + 1);
    cell.value = h;
    cell.font = { name: "Calibri", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: AZUL_ESCURO } };
    cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    cell.border = borderThin;
  });
  rHeadP.height = 24;
  wsPncp.autoFilter = "A4:I4";

  linhasPorPncp.forEach((p, idx) => {
    const rn = 5 + idx;
    const row = wsPncp.getRow(rn);
    row.getCell(1).value = p.codigoPncp;
    row.getCell(2).value = p.rubrica;
    row.getCell(3).value = p.modalidade;
    row.getCell(4).value = p.descricao;
    row.getCell(5).value = p.qtdLinhas;
    row.getCell(6).value = p.convenio;
    row.getCell(7).value = p.recursosExtra;
    row.getCell(8).value = p.fonte500;
    row.getCell(9).value = { formula: `SUM(F${rn}:H${rn})`, result: p.total };
    for (let c = 1; c <= 9; c++) {
      const cell = row.getCell(c);
      cell.font = { name: "Calibri", size: 9.5, bold: c === 1 || c === 9 };
      cell.border = borderThin;
      if (c === 9) {
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: AZUL_TOTAL_COL } };
      } else if (idx % 2 === 1) {
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: ZEBRA } };
      }
      if (c === 1 || c === 3 || c === 5) {
        cell.alignment = { horizontal: "center", vertical: "middle" };
      } else if (c === 2 || c === 4) {
        cell.alignment = { horizontal: "left", vertical: "middle", wrapText: true };
      } else {
        cell.alignment = { horizontal: "right", vertical: "middle" };
        cell.numFmt = "R$ #,##0.00";
      }
    }
  });

  const endP = Math.max(5, 5 + linhasPorPncp.length - 1);
  const totP = 5 + linhasPorPncp.length;
  const rTotP = wsPncp.getRow(totP);
  wsPncp.mergeCells(totP, 1, totP, 4);
  rTotP.getCell(1).value = "TOTAIS POR ID PNCP";
  if (linhasPorPncp.length > 0) {
    rTotP.getCell(5).value = { formula: `SUM(E5:E${endP})`, result: linhasOrdenadas.length };
    rTotP.getCell(6).value = { formula: `SUM(F5:F${endP})`, result: totais.convenio };
    rTotP.getCell(7).value = { formula: `SUM(G5:G${endP})`, result: totais.recursosExtra };
    rTotP.getCell(8).value = { formula: `SUM(H5:H${endP})`, result: totais.fonte500 };
    rTotP.getCell(9).value = { formula: `SUM(I5:I${endP})`, result: totais.total };
  }
  rTotP.height = 22;
  for (let c = 1; c <= 9; c++) {
    const cell = rTotP.getCell(c);
    cell.font = { name: "Calibri", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: AZUL_ESCURO } };
    cell.border = borderThin;
    if (c >= 6) {
      cell.numFmt = "R$ #,##0.00";
      cell.alignment = { horizontal: "right", vertical: "middle" };
    } else {
      cell.alignment = { horizontal: "center", vertical: "middle" };
    }
  }

  const buffer = await wb.xlsx.writeBuffer();
  return Buffer.from(buffer);
}
