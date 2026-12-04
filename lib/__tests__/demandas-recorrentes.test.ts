import { describe, expect, it } from "vitest";
import {
  ANO_MINIMO_GERACAO_RECORRENTES,
  ajustarDataParaAno,
  filtrarItensReplicaveisPorCategoria,
  podeGerarRecorrentesNoPca,
  validarEnvioDfdRecorrente,
  verificarConflitoVisibilidadeRecorrente,
  type ItemOrigemReplicavel,
} from "../demandas-recorrentes-regras";

describe("Demandas Recorrentes — Regras Puras", () => {
  it("bloqueia geração automática para PCA 2027 ou anteriores e para PCAs concluídos", () => {
    expect(ANO_MINIMO_GERACAO_RECORRENTES).toBe(2028);

    const r2027 = podeGerarRecorrentesNoPca({ ano: 2027, concluido: false });
    expect(r2027.permitido).toBe(false);

    const r2028Concluido = podeGerarRecorrentesNoPca({ ano: 2028, concluido: true });
    expect(r2028Concluido.permitido).toBe(false);

    const r2028Aberto = podeGerarRecorrentesNoPca({ ano: 2028, concluido: false });
    expect(r2028Aberto.permitido).toBe(true);

    const r2029Aberto = podeGerarRecorrentesNoPca({ ano: 2029, concluido: false });
    expect(r2029Aberto.permitido).toBe(true);
  });

  it("ajusta datas para o novo exercício respeitando anos bissextos e fallback seguro", () => {
    const d1 = ajustarDataParaAno(new Date(Date.UTC(2027, 4, 15)), 2028, "RENOVACAO");
    expect(d1.getUTCFullYear()).toBe(2028);
    expect(d1.getUTCMonth()).toBe(4);
    expect(d1.getUTCDate()).toBe(15);

    // 29/02/2028 -> 28/02/2029 (2029 não é bissexto)
    const d2 = ajustarDataParaAno(new Date(Date.UTC(2028, 1, 29)), 2029, "NOVA");
    expect(d2.getUTCFullYear()).toBe(2029);
    expect(d2.getUTCMonth()).toBe(1);
    expect(d2.getUTCDate()).toBe(28);

    // Sem data original: gera data válida dentro do novo ano
    const d3 = ajustarDataParaAno(null, 2028, "NOVA");
    expect(d3.getUTCFullYear()).toBe(2028);
  });

  it("filtra estritamente itens replicáveis pela categoria do modelo e ignora excluídos tecnicamente", () => {
    const itensOrigem: ItemOrigemReplicavel[] = [
      {
        categoriaId: "cat-limpeza",
        tipo: "MATERIAL",
        enquadramento: "GERAL",
        itemCatalogoNome: "Detergente 5L",
        itemNomeLivre: null,
        tipoBem: "CONSUMO",
        quantidade: 50,
        valorUnit: 12,
        valorTotal: 600,
        correlacao: "Rotina",
        excluidoTecnicamente: false,
      },
      {
        categoriaId: "cat-limpeza",
        tipo: "MATERIAL",
        enquadramento: "GERAL",
        itemCatalogoNome: "Item excluído tecnicamente",
        itemNomeLivre: null,
        tipoBem: "CONSUMO",
        quantidade: 5,
        valorUnit: 10,
        valorTotal: 50,
        correlacao: "Rotina",
        excluidoTecnicamente: true,
      },
      {
        categoriaId: "cat-lab-consumo",
        tipo: "MATERIAL",
        enquadramento: "GERAL",
        itemCatalogoNome: "Luva cirúrgica misturada na planilha",
        itemNomeLivre: null,
        tipoBem: "CONSUMO",
        quantidade: 10,
        valorUnit: 25,
        valorTotal: 250,
        correlacao: "Rotina",
        excluidoTecnicamente: false,
      },
    ];

    const filtrados = filtrarItensReplicaveisPorCategoria(itensOrigem, "cat-limpeza");
    expect(filtrados).toHaveLength(1);
    expect(filtrados[0].itemCatalogoNome).toBe("Detergente 5L");
  });

  it("detecta conflitos de visibilidade entre a unidade demandante e a categoria", () => {
    const catSomentePrae = {
      restricaoModo: "SOMENTE" as const,
      unidadesRestritas: [{ id: "u-prae" }],
    };
    expect(verificarConflitoVisibilidadeRecorrente(catSomentePrae, "u-prae")).toBe(false);
    expect(verificarConflitoVisibilidadeRecorrente(catSomentePrae, "u-das")).toBe(true);

    const catTodas = {
      restricaoModo: "TODAS" as const,
      unidadesRestritas: [],
    };
    expect(verificarConflitoVisibilidadeRecorrente(catTodas, "u-das")).toBe(false);
  });

  it("bloqueia envio de DFD gerado automaticamente antes da conferência e libera após revisão", () => {
    const bloqueio = validarEnvioDfdRecorrente({
      geradoAutomaticamente: true,
      revisadoAposGeracao: false,
    });
    expect(bloqueio).toContain("demanda recorrente");

    expect(
      validarEnvioDfdRecorrente({
        geradoAutomaticamente: true,
        revisadoAposGeracao: true,
      }),
    ).toBeNull();

    expect(
      validarEnvioDfdRecorrente({
        geradoAutomaticamente: false,
        revisadoAposGeracao: false,
      }),
    ).toBeNull();
  });
});
