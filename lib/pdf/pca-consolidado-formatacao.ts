import type { LinhaConsolidado } from "@/lib/pca-consolidado";

export function normalizarRubricaExibicao(rub: string | null | undefined): string {
  const s = String(rub ?? "").trim();
  if (!s) return "—";
  if (/^5\.3\.9\.0\.39\b/.test(s)) {
    return "3.3.9.0.39 - Outros Serviços Terceiros - Pessoa Jurídica";
  }
  if (s === "3.3.9.0.39 - Outros Serviços de Terceiros - Pessoa Jurídica") {
    return "3.3.9.0.39 - Outros Serviços Terceiros - Pessoa Jurídica";
  }
  return s;
}

export function chaveOrdenacaoRubrica(rub: string): string {
  const s = normalizarRubricaExibicao(rub);
  if (/^3\.3\.9\.?0\.30/i.test(s)) return `01_${s}`;
  if (/^3\.3\.9\.?0\.33/i.test(s)) return `02_${s}`;
  if (/^3\.3\.9\.?0\.37/i.test(s) && /Man\.?\s*Predial/i.test(s)) return `03_${s}`;
  if (/^3\.3\.9\.?0\.39/i.test(s)) return `04_${s}`;
  if (/^3\.3\.9\.?0\.37/i.test(s)) return `05_${s}`;
  if (/^3?3\.90\.36/i.test(s)) return `06_${s}`;
  if (/^4\.4\.9\.?0\.51/i.test(s)) return `07_${s}`;
  if (/^4\.4\.9\.?0\.52/i.test(s)) return `08_${s}`;
  return `99_${s}`;
}

export interface LinhaConsolidadoOrdenada extends LinhaConsolidado {
  rubricaExibicao: string;
}

export function ordenarLinhasConsolidadoOficial(
  linhas: LinhaConsolidado[],
): LinhaConsolidadoOrdenada[] {
  return linhas
    .map((l) => ({
      ...l,
      rubricaExibicao: normalizarRubricaExibicao(l.classificacaoRubrica),
    }))
    .sort((a, b) => {
      const oa = chaveOrdenacaoRubrica(a.rubricaExibicao);
      const ob = chaveOrdenacaoRubrica(b.rubricaExibicao);
      if (oa !== ob) return oa.localeCompare(ob, "pt-BR");
      return a.categoriaNome.localeCompare(b.categoriaNome, "pt-BR");
    });
}

export interface LinhaConsolidadoPorIdPncp {
  codigoPncp: string;
  rubrica: string;
  modalidade: string;
  descricao: string;
  qtdLinhas: number;
  convenio: number;
  recursosExtra: number;
  fonte500: number;
  total: number;
}

function extrairOrdemIdPncp(id: string): number {
  const m = String(id || "").match(/(\d+)-(\d+)\/(\d+)/);
  if (!m) return 999999;
  return Number(m[2]);
}

export function agruparConsolidadoPorIdPncp(
  linhasOrdenadas: LinhaConsolidadoOrdenada[],
): LinhaConsolidadoPorIdPncp[] {
  const mapa = new Map<
    string,
    {
      codigoPncp: string;
      rubricas: Set<string>;
      modalidades: Set<string>;
      descricoes: string[];
      qtdLinhas: number;
      convenio: number;
      recursosExtra: number;
      fonte500: number;
      total: number;
    }
  >();

  for (const l of linhasOrdenadas) {
    const chave = l.codigoPncp?.trim() || "SEM ID PNCP";
    let g = mapa.get(chave);
    if (!g) {
      g = {
        codigoPncp: chave,
        rubricas: new Set(),
        modalidades: new Set(),
        descricoes: [],
        qtdLinhas: 0,
        convenio: 0,
        recursosExtra: 0,
        fonte500: 0,
        total: 0,
      };
      mapa.set(chave, g);
    }
    g.rubricas.add(l.rubricaExibicao);
    g.modalidades.add(l.modalidade);
    g.descricoes.push(l.categoriaNome);
    g.qtdLinhas += 1;
    g.convenio += l.convenio;
    g.recursosExtra += l.recursosExtra;
    g.fonte500 += l.fonte500;
    g.total += l.total;
  }

  return [...mapa.values()]
    .map((g) => ({
      codigoPncp: g.codigoPncp,
      rubrica: [...g.rubricas].join(" / "),
      modalidade: g.modalidades.size === 1 ? [...g.modalidades][0] : "Diversos",
      descricao:
        g.descricoes.length === 1
          ? g.descricoes[0]
          : `${g.descricoes[0]} (+${g.descricoes.length - 1} demanda(s) vinculadas ao mesmo ID PNCP)`,
      qtdLinhas: g.qtdLinhas,
      convenio: Math.round(g.convenio * 100) / 100,
      recursosExtra: Math.round(g.recursosExtra * 100) / 100,
      fonte500: Math.round(g.fonte500 * 100) / 100,
      total: Math.round(g.total * 100) / 100,
    }))
    .sort((a, b) => extrairOrdemIdPncp(a.codigoPncp) - extrairOrdemIdPncp(b.codigoPncp));
}
