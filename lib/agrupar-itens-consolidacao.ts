export interface ItemOrigemParaAgrupamento {
  nome: string;
  quantidade: number | null;
  valorUnit: number | null;
  valorTotal: number;
  unidadeNome: string;
  enquadramento?: string | null;
  categoriaNome?: string | null;
  tipoBem?: "CONSUMO" | "PERMANENTE" | null;
}

export interface ItemAgrupadoConsolidacao {
  nome: string;
  quantidade: number;
  valorUnit: number | null;
  valorTotal: number;
  demandantesTexto: string;
  demandantes: Array<{ unidade: string; quantidade: number }>;
  enquadramentos: string[];
  categoriaNome: string | null;
  tipoBem: "CONSUMO" | "PERMANENTE" | null;
}

/**
 * Formata quantidade numérica sem casas decimais desnecessárias (ex.: 12 em vez de 12.00; 2,5 quando fracionado).
 */
export function formatarQuantidade(q: number): string {
  if (Number.isInteger(q)) return String(q);
  return q.toLocaleString("pt-BR", { maximumFractionDigits: 2 });
}

/**
 * Agrupa itens idênticos de uma Consolidação Técnica (DFDs + Inclusões Técnicas) em uma única
 * linha compilada com quantitativo total somado e coluna de rastreabilidade dos demandantes
 * no formato "Unidade A (12), Unidade B (8)".
 */
export function agruparItensConsolidacao(
  itens: ItemOrigemParaAgrupamento[],
): ItemAgrupadoConsolidacao[] {
  const mapa = new Map<
    string,
    {
      nome: string;
      quantidade: number;
      valorTotal: number;
      valorUnitRef: number | null;
      porUnidade: Map<string, number>;
      enquadramentos: Set<string>;
      categoriaNome: string | null;
      tipoBem: "CONSUMO" | "PERMANENTE" | null;
    }
  >();

  for (const it of itens) {
    const nomeLimpo = (it.nome || "(sem nome)").trim();
    const chave = nomeLimpo.toLowerCase().replace(/\s+/g, " ");
    const qtd = it.quantidade != null && !Number.isNaN(it.quantidade) ? Number(it.quantidade) : 1;
    const vTotal = Number(it.valorTotal || 0);
    const vUnit = it.valorUnit != null && !Number.isNaN(it.valorUnit) ? Number(it.valorUnit) : null;
    const unid = (it.unidadeNome || "Demandante").trim();

    let grupo = mapa.get(chave);
    if (!grupo) {
      grupo = {
        nome: nomeLimpo,
        quantidade: 0,
        valorTotal: 0,
        valorUnitRef: vUnit,
        porUnidade: new Map(),
        enquadramentos: new Set(),
        categoriaNome: it.categoriaNome ?? null,
        tipoBem: it.tipoBem ?? null,
      };
      mapa.set(chave, grupo);
    }

    grupo.quantidade += qtd;
    grupo.valorTotal += vTotal;
    if (grupo.valorUnitRef == null && vUnit != null) {
      grupo.valorUnitRef = vUnit;
    }
    if (!grupo.tipoBem && it.tipoBem) {
      grupo.tipoBem = it.tipoBem;
    }
    if (it.enquadramento) {
      grupo.enquadramentos.add(it.enquadramento);
    }
    grupo.porUnidade.set(unid, (grupo.porUnidade.get(unid) ?? 0) + qtd);
  }

  return [...mapa.values()]
    .map((g) => {
      const demandantes = [...g.porUnidade.entries()]
        .map(([unidade, quantidade]) => ({ unidade, quantidade }))
        .sort((a, b) => a.unidade.localeCompare(b.unidade, "pt-BR"));
      const demandantesTexto = demandantes
        .map((d) => `${d.unidade} (${formatarQuantidade(d.quantidade)})`)
        .join(", ");
      const valorTotalArred = Number(g.valorTotal.toFixed(2));
      const valorUnitFinal =
        g.quantidade > 0
          ? Number((valorTotalArred / g.quantidade).toFixed(2))
          : g.valorUnitRef;

      return {
        nome: g.nome,
        quantidade: Number(g.quantidade.toFixed(2)),
        valorUnit: valorUnitFinal,
        valorTotal: valorTotalArred,
        demandantesTexto,
        demandantes,
        enquadramentos: [...g.enquadramentos],
        categoriaNome: g.categoriaNome,
        tipoBem: g.tipoBem,
      };
    })
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
}

/**
 * Normaliza uma string de códigos PNCP (separados por vírgula, ponto-e-vírgula,
 * barra vertical ou quebra de linha) em um array único sem duplicatas nem vazios.
 */
export function normalizarListaCodigosPncp(raw?: string | null): string[] {
  if (!raw) return [];
  const set = new Set<string>();
  for (const part of raw.split(/[,;|\n]+/)) {
    const limpo = part.trim();
    if (limpo) set.add(limpo);
  }
  return [...set];
}

/**
 * Extrai e normaliza todos os IDs PNCP distintos de uma consolidação (unindo `codigosPncp`,
 * `codigoPca` separado por vírgula/ponto-e-vírgula, `itensDfd[].codigoPncpReferencia` e
 * fallback opcional de categoria quando agrupada).
 */
export function extrairCodigosPncpDistintos(params: {
  codigosPncp?: string[] | null;
  codigoPca?: string | null;
  itensCodigos?: Array<string | null | undefined>;
  fallbackCategoria?: string | null;
}): string[] {
  const set = new Set<string>();
  const addRaw = (raw?: string | null) => {
    for (const limpo of normalizarListaCodigosPncp(raw)) {
      set.add(limpo);
    }
  };
  for (const c of params.codigosPncp ?? []) addRaw(c);
  addRaw(params.codigoPca);
  for (const c of params.itensCodigos ?? []) addRaw(c);
  if (set.size === 0 && params.fallbackCategoria) {
    addRaw(params.fallbackCategoria);
  }
  return [...set];
}

/**
 * Resolve o título amigável de uma consolidação técnica (priorizando `tituloObjeto` explícito;
 * caso ausente em registros legados de categorias separadas por objeto, infere a partir da
 * descrição sumária do DFD de origem).
 */
export function resolverTituloConsolidacao(params: {
  tituloObjeto?: string | null;
  categoriaNome: string;
  consolidarPorObjeto?: boolean;
  itensDfd?: Array<{
    itemCatalogoNome?: string | null;
    itemNomeLivre?: string | null;
    dfd?: { descricaoSumaria?: string | null; unidade?: { nome?: string | null } | null } | null;
  }>;
}): string {
  if (params.tituloObjeto?.trim()) return params.tituloObjeto.trim();
  if (params.consolidarPorObjeto && params.itensDfd && params.itensDfd.length > 0) {
    const descricoes = [
      ...new Set(
        params.itensDfd
          .map((it) => it.dfd?.descricaoSumaria?.trim() || it.itemNomeLivre?.trim() || it.itemCatalogoNome?.trim())
          .filter(Boolean) as string[],
      ),
    ];
    if (descricoes.length === 1) return descricoes[0];
    if (descricoes.length > 1) return `${params.categoriaNome} (${descricoes.length} demandas agrupadas)`;
  }
  return params.categoriaNome;
}
