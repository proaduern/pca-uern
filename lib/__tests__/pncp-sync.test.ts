import { describe, expect, it } from "vitest";
import {
  extrairCodigosPncpDistintos,
  normalizarListaCodigosPncp,
} from "../agrupar-itens-consolidacao";

describe("Normalização e sincronização de IDs PNCP", () => {
  it("normaliza string com único ID ou múltiplos IDs removendo espaços e duplicatas", () => {
    expect(normalizarListaCodigosPncp(" 925543-167/2027 ")).toEqual(["925543-167/2027"]);
    expect(
      normalizarListaCodigosPncp("925543-163/2027, 925543-167/2027; 925543-163/2027"),
    ).toEqual(["925543-163/2027", "925543-167/2027"]);
    expect(normalizarListaCodigosPncp("")).toEqual([]);
    expect(normalizarListaCodigosPncp(null)).toEqual([]);
  });

  it("retorna apenas 1 ID quando codigosPncp, codigoPca e itensCodigos estão sincronizados", () => {
    const lista = normalizarListaCodigosPncp("925543-163/2027");
    const extraidos = extrairCodigosPncpDistintos({
      codigosPncp: lista,
      codigoPca: "925543-163/2027",
      itensCodigos: ["925543-163/2027", "925543-163/2027"],
    });
    expect(extraidos).toEqual(["925543-163/2027"]);
  });

  it("preserva múltiplos IDs legítimos quando explicitamente presentes em codigosPncp", () => {
    const extraidos = extrairCodigosPncpDistintos({
      codigosPncp: ["925543-176/2027", "925543-175/2027"],
      codigoPca: "925543-176/2027, 925543-175/2027",
      itensCodigos: ["925543-176/2027", "925543-175/2027"],
    });
    expect(extraidos).toEqual(["925543-176/2027", "925543-175/2027"]);
  });
});
