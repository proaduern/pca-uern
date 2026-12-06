import fs from "node:fs";
import path from "node:path";
import { Document, Font, Image, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import { brl } from "@/lib/formato";
import { totaisConsolidado, type LinhaConsolidado } from "@/lib/pca-consolidado";
import {
  agruparConsolidadoPorIdPncp,
  ordenarLinhasConsolidadoOficial,
} from "@/lib/pdf/pca-consolidado-formatacao";
import type { DadosAutenticacaoPdf } from "./autenticacao";
import { RodapeAutenticacaoPdf } from "./rodape-autenticacao";

Font.registerHyphenationCallback((word) => [word]);

function carregarLogoUernBrancaDataUri(): string | null {
  try {
    const caminho = path.join(process.cwd(), "public", "logo-uern-branca.png");
    if (!fs.existsSync(caminho)) return null;
    const base64 = fs.readFileSync(caminho).toString("base64");
    return `data:image/png;base64,${base64}`;
  } catch {
    return null;
  }
}

const s = StyleSheet.create({
  page: {
    paddingTop: 22,
    paddingHorizontal: 20,
    paddingBottom: 46,
    fontSize: 6.5,
    fontFamily: "Helvetica",
    color: "#0f172a",
  },
  banner: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#353C7C",
    borderBottomWidth: 2.5,
    borderBottomColor: "#009FDF",
    paddingVertical: 8,
    paddingHorizontal: 12,
    marginBottom: 8,
  },
  logoCol: {
    width: 90,
    alignItems: "flex-start",
    justifyContent: "center",
    borderRightWidth: 1,
    borderRightColor: "rgba(255,255,255,0.28)",
    paddingRight: 10,
    marginRight: 10,
  },
  logoImg: {
    width: 66,
    height: 18,
  },
  logoSub: {
    fontSize: 5.2,
    color: "#C7E8FA",
    marginTop: 2.5,
    letterSpacing: 0.6,
    fontWeight: 700,
  },
  bannerTextCol: {
    flex: 1,
    alignItems: "center",
  },
  bannerOrgao: {
    fontSize: 8.5,
    fontWeight: 700,
    color: "#FFFFFF",
    letterSpacing: 0.4,
  },
  bannerTitulo: {
    fontSize: 10,
    fontWeight: 700,
    color: "#FFFFFF",
    marginTop: 2,
  },
  bannerMeta: {
    fontSize: 6.2,
    color: "#DBEAFE",
    marginTop: 2,
  },
  table: {
    borderWidth: 0.7,
    borderColor: "#1F294D",
  },
  thead: {
    flexDirection: "row",
    backgroundColor: "#1F4E78",
    borderBottomWidth: 0.8,
    borderBottomColor: "#1F294D",
  },
  th: {
    paddingVertical: 4,
    paddingHorizontal: 3,
    fontSize: 6.3,
    fontWeight: 700,
    color: "#FFFFFF",
    textAlign: "center",
    borderRightWidth: 0.5,
    borderRightColor: "#3B6C96",
  },
  tr: {
    flexDirection: "row",
  },
  trAlt: {
    backgroundColor: "#F8FAFC",
  },
  td: {
    paddingVertical: 2.8,
    paddingHorizontal: 3,
    fontSize: 6.2,
    borderRightWidth: 0.5,
    borderRightColor: "#CBD5E1",
    justifyContent: "center",
  },
  tdTotal: {
    backgroundColor: "#D9E2F3",
    fontWeight: 700,
  },
  cRub: { width: "16%" },
  cMod: { width: "10.5%", textAlign: "center" },
  cSub: { width: "25%" },
  cConv: { width: "9.5%", textAlign: "right" },
  cOut: { width: "8.5%", textAlign: "right" },
  cF500: { width: "10.5%", textAlign: "right" },
  cTot: { width: "10.5%", textAlign: "right" },
  cPncp: { width: "9.5%", textAlign: "center", borderRightWidth: 0 },
  totalRow: {
    flexDirection: "row",
    backgroundColor: "#1F4E78",
  },
  totalCell: {
    paddingVertical: 4,
    paddingHorizontal: 3,
    fontSize: 6.6,
    fontWeight: 700,
    color: "#FFFFFF",
    borderRightWidth: 0.5,
    borderRightColor: "#3B6C96",
  },
  resumoWrap: {
    marginTop: 10,
    alignItems: "center",
  },
  resumoBox: {
    width: 340,
    borderWidth: 0.8,
    borderColor: "#1F294D",
  },
  resumoTopBar: {
    height: 5,
    backgroundColor: "#353C7C",
  },
  resumoRow1: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderBottomWidth: 0.5,
    borderBottomColor: "#CBD5E1",
    backgroundColor: "#F8FAFC",
  },
  resumoRow2: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingVertical: 4.5,
    paddingHorizontal: 8,
    backgroundColor: "#E8EEF7",
  },
  resumoLabel: { fontSize: 7, fontWeight: 700, color: "#0f172a" },
  resumoVal: { fontSize: 7.5, fontWeight: 700, color: "#1F294D" },
  footerBlock: {
    marginTop: 14,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-end",
  },
  pubLinks: { width: "58%" },
  pubLine: { fontSize: 6.3, color: "#334155", marginBottom: 2 },
  pubUrl: { fontSize: 6.3, color: "#1D4ED8", marginBottom: 5 },
  sigBox: { width: "38%", alignItems: "center" },
  sigLine: { width: 170, borderTopWidth: 0.7, borderTopColor: "#64748B", marginBottom: 3 },
  sigName: { fontSize: 7.5, fontWeight: 700, color: "#0f172a" },
  sigRole: { fontSize: 6.5, color: "#475569" },
  pageNumber: {
    position: "absolute",
    bottom: 26,
    left: 0,
    right: 0,
    textAlign: "center",
    fontSize: 6.2,
    color: "#475569",
  },
});

export function PcaConsolidadoDocumento({
  ano,
  linhas,
  autenticacao,
  autoridadeNome = "Cicília Raquel Maia Leite",
  autoridadeCargo = "Presidente da FUERN",
}: {
  ano: number;
  linhas: LinhaConsolidado[];
  autenticacao?: DadosAutenticacaoPdf;
  autoridadeNome?: string;
  autoridadeCargo?: string;
}) {
  const linhasOrdenadas = ordenarLinhasConsolidadoOficial(linhas);
  const linhasPncp = agruparConsolidadoPorIdPncp(linhasOrdenadas);
  const totais = totaisConsolidado(linhasOrdenadas);
  const logoUri = carregarLogoUernBrancaDataUri();

  const grupos: Array<{ rubrica: string; itens: typeof linhasOrdenadas }> = [];
  for (const l of linhasOrdenadas) {
    if (grupos.length === 0 || grupos[grupos.length - 1].rubrica !== l.rubricaExibicao) {
      grupos.push({ rubrica: l.rubricaExibicao, itens: [l] });
    } else {
      grupos[grupos.length - 1].itens.push(l);
    }
  }

  return (
    <Document title={`PCA ${ano} Consolidado — UERN`}>
      <Page size="A4" orientation="portrait" style={s.page}>
        <View style={s.banner} fixed>
          <View style={s.logoCol}>
            {logoUri ? (
              <Image src={logoUri} style={s.logoImg} />
            ) : (
              <Text style={{ fontSize: 13, fontWeight: 700, color: "#FFFFFF" }}>UERN</Text>
            )}
            <Text style={s.logoSub}>SUBSISTEMA PCA</Text>
          </View>
          <View style={s.bannerTextCol}>
            <Text style={s.bannerOrgao}>
              FUNDAÇÃO UNIVERSIDADE DO ESTADO DO RIO GRANDE DO NORTE
            </Text>
            <Text style={s.bannerTitulo}>PLANO DE CONTRATAÇÕES ANUAIS – PCA {ano}</Text>
            <Text style={s.bannerMeta}>
              Consolidado Oficial • {linhasOrdenadas.length} demandas compiladas •{" "}
              {linhasPncp.length} IDs PNCP distintos • Pró-Reitoria de Administração (PROAD)
            </Text>
          </View>
        </View>

        <View style={s.table}>
          <View style={s.thead} fixed>
            <Text style={[s.th, s.cRub]}>Classificação / Rubrica Geral</Text>
            <Text style={[s.th, s.cMod]}>Modalidade</Text>
            <Text style={[s.th, s.cSub]}>Subclassificação</Text>
            <Text style={[s.th, s.cConv]}>Convênios</Text>
            <Text style={[s.th, s.cOut]}>Outras fontes</Text>
            <Text style={[s.th, s.cF500]}>Fonte 500</Text>
            <Text style={[s.th, s.cTot]}>TOTAL</Text>
            <Text style={[s.th, s.cPncp]}>ID PNCP</Text>
          </View>

          {grupos.flatMap((grp, gIdx) =>
            grp.itens.map((l, idx) => {
              const isFirst = idx === 0;
              const isLast = idx === grp.itens.length - 1;
              const pncpLimpo = (l.codigoPncp || "—")
                .split(/\s*\|\s*/)
                .map((p) => p.trim())
                .filter(Boolean)
                .join("\n");

              return (
                <View
                  key={`${gIdx}-${idx}`}
                  style={[
                    s.tr,
                    {
                      borderBottomWidth: isLast ? 0.8 : 0.45,
                      borderBottomColor: isLast ? "#64748B" : "#CBD5E1",
                    },
                  ]}
                  wrap={false}
                >
                  <Text
                    style={[
                      s.td,
                      s.cRub,
                      {
                        backgroundColor: "#FFFFFF",
                        fontWeight: 700,
                        color: "#1F294D",
                        fontSize: 5.9,
                        textAlign: "center",
                      },
                    ]}
                  >
                    {isFirst ? grp.rubrica : ""}
                  </Text>
                  <Text style={[s.td, s.cMod, idx % 2 === 1 ? s.trAlt : {}]}>
                    {l.modalidade}
                  </Text>
                  <Text style={[s.td, s.cSub, idx % 2 === 1 ? s.trAlt : {}]}>
                    {l.categoriaNome}
                  </Text>
                  <Text style={[s.td, s.cConv, idx % 2 === 1 ? s.trAlt : {}]}>
                    {brl(l.convenio)}
                  </Text>
                  <Text style={[s.td, s.cOut, idx % 2 === 1 ? s.trAlt : {}]}>
                    {brl(l.recursosExtra)}
                  </Text>
                  <Text style={[s.td, s.cF500, idx % 2 === 1 ? s.trAlt : {}]}>
                    {brl(l.fonte500)}
                  </Text>
                  <Text style={[s.td, s.cTot, s.tdTotal]}>{brl(l.total)}</Text>
                  <Text
                    style={[
                      s.td,
                      s.cPncp,
                      idx % 2 === 1 ? s.trAlt : {},
                      { fontSize: 5.6, fontWeight: 700 },
                    ]}
                  >
                    {pncpLimpo}
                  </Text>
                </View>
              );
            }),
          )}

          <View style={s.totalRow} wrap={false}>
            <Text style={[s.totalCell, { width: "51.5%", textAlign: "center" }]}>TOTAIS</Text>
            <Text style={[s.totalCell, s.cConv]}>{brl(totais.convenio)}</Text>
            <Text style={[s.totalCell, s.cOut]}>{brl(totais.recursosExtra)}</Text>
            <Text style={[s.totalCell, s.cF500]}>{brl(totais.fonte500)}</Text>
            <Text style={[s.totalCell, s.cTot]}>{brl(totais.total)}</Text>
            <Text style={[s.totalCell, s.cPncp]}>{linhasPncp.length} IDs</Text>
          </View>
        </View>

        <View style={s.resumoWrap} wrap={false}>
          <View style={s.resumoBox}>
            <View style={s.resumoTopBar} />
            <View style={s.resumoRow1}>
              <Text style={s.resumoLabel}>PCA FONTE 500</Text>
              <Text style={s.resumoVal}>{brl(totais.fonte500)}</Text>
            </View>
            <View style={s.resumoRow2}>
              <Text style={s.resumoLabel}>
                PCA TOTAL (500 + CONVÊNIOS + OUTRAS FONTES)
              </Text>
              <Text style={s.resumoVal}>{brl(totais.total)}</Text>
            </View>
          </View>
        </View>

        <View style={s.footerBlock} wrap={false}>
          <View style={s.pubLinks}>
            <Text style={s.pubLine}>
              Publicado no Portal Nacional de Contratações Públicas (PNCP). Link de Acesso:
            </Text>
            <Text style={s.pubUrl}>
              https://pncp.gov.br/app/pca/08258295000102/{ano}
            </Text>
            <Text style={s.pubLine}>
              Publicado no Portal da Instituição. Link de Acesso:
            </Text>
            <Text style={s.pubUrl}>
              https://portal.uern.br/acessoainformacao/planejamento/
            </Text>
          </View>
          <View style={s.sigBox}>
            <View style={s.sigLine} />
            <Text style={s.sigName}>{autoridadeNome}</Text>
            <Text style={s.sigRole}>{autoridadeCargo}</Text>
          </View>
        </View>

        <Text
          style={s.pageNumber}
          fixed
          render={({ pageNumber, totalPages }) =>
            `Página ${pageNumber} de ${totalPages} • Gerado pelo Subsistema PCA — PROAD/UERN`
          }
        />

        <RodapeAutenticacaoPdf autenticacao={autenticacao} />
      </Page>
    </Document>
  );
}
