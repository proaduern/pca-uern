import { describe, it, expect } from "vitest";
import {
  resolverModalidadeConsolidacao,
  calcularNovaVigenciaPosProrrogacao,
  validarElegibilidadeRenovacaoSgc,
  calcularDivergenciaValorPcaSgc,
  calcularPercentualExecucaoPca,
  renovacaoEstaResolvida,
  contratoRenovadoFoiEncerradoNoSgc,
} from "../renovacao-contratual";

describe("renovacao-contratual (Integração PCA ↔ SGC)", () => {
  describe("resolverModalidadeConsolidacao", () => {
    it("retorna RENOVACAO quando todos os itens são de renovação", () => {
      expect(resolverModalidadeConsolidacao(["RENOVACAO", "RENOVACAO"])).toBe("RENOVACAO");
    });

    it("retorna NOVA quando todos os itens são nova contratação", () => {
      expect(resolverModalidadeConsolidacao(["NOVA", null])).toBe("NOVA");
    });

    it("retorna DIVERSOS quando há mistura de NOVA e RENOVACAO", () => {
      expect(resolverModalidadeConsolidacao(["NOVA", "RENOVACAO"])).toBe("DIVERSOS");
    });

    it("retorna NOVA para lista vazia", () => {
      expect(resolverModalidadeConsolidacao([])).toBe("NOVA");
    });
  });

  describe("calcularNovaVigenciaPosProrrogacao", () => {
    it("soma corretamente 12 meses mantendo o dia", () => {
      const nova = calcularNovaVigenciaPosProrrogacao("2027-06-15T00:00:00.000Z", 12);
      expect(nova.toISOString().slice(0, 10)).toBe("2028-06-15");
    });

    it("ajusta fim de mês em anos não bissextos (31/01 + 1 mês -> 28/02)", () => {
      const nova = calcularNovaVigenciaPosProrrogacao("2027-01-31T00:00:00.000Z", 1);
      expect(nova.toISOString().slice(0, 10)).toBe("2027-02-28");
    });

    it("lança erro para data inválida", () => {
      expect(() => calcularNovaVigenciaPosProrrogacao("data-invalida", 12)).toThrow();
    });
  });

  describe("validarElegibilidadeRenovacaoSgc (Trava T3 — Art. 107 Lei 14.133/2021)", () => {
    it("permite contrato ATIVO dentro do limite decenal", () => {
      const res = validarElegibilidadeRenovacaoSgc({
        statusContrato: "ATIVO",
        anosVigenciaAcumulados: 3,
        prazoMeses: 12,
      });
      expect(res.valido).toBe(true);
    });

    it("bloqueia contrato ENCERRADO ou RESCINDIDO no SGC", () => {
      const res = validarElegibilidadeRenovacaoSgc({
        statusContrato: "RESCINDIDO",
        anosVigenciaAcumulados: 2,
        prazoMeses: 12,
      });
      expect(res.valido).toBe(false);
      if (!res.valido) {
        expect(res.erro).toContain("RESCINDIDO");
      }
    });

    it("bloqueia prorrogação que excede 10 anos acumulados", () => {
      const res = validarElegibilidadeRenovacaoSgc({
        statusContrato: "ATIVO",
        anosVigenciaAcumulados: 9.5,
        prazoMeses: 12,
      });
      expect(res.valido).toBe(false);
      if (!res.valido) {
        expect(res.erro).toContain("10 anos");
      }
    });

    it("permite exatamente 10 anos acumulados", () => {
      const res = validarElegibilidadeRenovacaoSgc({
        statusContrato: "ATIVO",
        anosVigenciaAcumulados: 9,
        prazoMeses: 12,
      });
      expect(res.valido).toBe(true);
    });
  });

  describe("calcularDivergenciaValorPcaSgc (±15%)", () => {
    it("não gera alerta quando divergência <= 15%", () => {
      const res = calcularDivergenciaValorPcaSgc(110000, 100000);
      expect(res.alertaDivergencia).toBe(false);
      expect(res.divergenciaPercentual).toBe(10);
    });

    it("gera alerta quando divergência > 15%", () => {
      const res = calcularDivergenciaValorPcaSgc(125000, 100000);
      expect(res.alertaDivergencia).toBe(true);
      expect(res.divergenciaPercentual).toBe(25);
    });
  });

  describe("calcularPercentualExecucaoPca (D2 Opção A)", () => {
    it("classifica corretamente ZERO, INICIAL, AVANCADA, PLENA e EXCEDIDA", () => {
      expect(calcularPercentualExecucaoPca(0, 100000).faixa).toBe("ZERO");
      expect(calcularPercentualExecucaoPca(25000, 100000)).toMatchObject({
        percentualReal: 25,
        percentualBarra: 25,
        faixa: "INICIAL",
      });
      expect(calcularPercentualExecucaoPca(70000, 100000)).toMatchObject({
        percentualReal: 70,
        percentualBarra: 70,
        faixa: "AVANCADA",
      });
      expect(calcularPercentualExecucaoPca(95000, 100000)).toMatchObject({
        percentualReal: 95,
        percentualBarra: 95,
        faixa: "PLENA",
      });
      expect(calcularPercentualExecucaoPca(118500, 100000)).toMatchObject({
        percentualReal: 118.5,
        percentualBarra: 100,
        acimaDoPlanejado: true,
        faixa: "EXCEDIDA",
      });
    });
  });

  describe("status resolvido e alerta T5", () => {
    it("reconhece renovação resolvida apenas quando CONFIRMADA_PRORROGACAO + contrato ATIVO", () => {
      expect(
        renovacaoEstaResolvida({
          renovacaoStatus: "CONFIRMADA_PRORROGACAO",
          sgcStatusContrato: "ATIVO",
        }),
      ).toBe(true);
      expect(
        renovacaoEstaResolvida({
          renovacaoStatus: "CONFIRMADA_PRORROGACAO",
          sgcStatusContrato: "ENCERRADO",
        }),
      ).toBe(false);
      expect(
        renovacaoEstaResolvida({
          renovacaoStatus: "NAO_PRORROGARA_NOVA_LICITACAO",
          sgcStatusContrato: "ATIVO",
        }),
      ).toBe(false);
    });

    it("dispara alerta T5 quando contrato renovado é rescindido/encerrado no SGC", () => {
      expect(
        contratoRenovadoFoiEncerradoNoSgc({
          renovacaoStatus: "CONFIRMADA_PRORROGACAO",
          sgcStatusContrato: "RESCINDIDO",
        }),
      ).toBe(true);
      expect(
        contratoRenovadoFoiEncerradoNoSgc({
          renovacaoStatus: "CONFIRMADA_PRORROGACAO",
          sgcStatusContrato: "ATIVO",
        }),
      ).toBe(false);
    });
  });
});
