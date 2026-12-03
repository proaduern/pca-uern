import { prisma } from "@/lib/prisma";
import { criarItemCatalogoAction } from "@/lib/actions/admin";
import { importarItensCatalogoAction } from "@/lib/actions/importacao";
import FormularioSimples from "../FormularioSimples";
import ImportarPlanilhaForm from "../ImportarPlanilhaForm";
import CatalogoTabelaClient from "./CatalogoTabelaClient";
import { exigirAdminNaPagina } from "@/lib/auth";

export default async function CatalogoPage() {
  await exigirAdminNaPagina();
  const [itens, categorias, unidades, usoPorCatalogoNome, usoPorNomeLivre] = await Promise.all([
    prisma.itemCatalogo.findMany({
      include: { categoria: true, unidadesRestritas: { select: { id: true } } },
      orderBy: [{ categoria: { nome: "asc" } }, { item: "asc" }],
    }),
    prisma.categoria.findMany({
      where: { semItem: false },
      orderBy: { nome: "asc" },
    }),
    prisma.unidade.findMany({
      where: { ativa: true },
      orderBy: { nome: "asc" },
    }),
    prisma.itemDfd.groupBy({
      by: ["categoriaId", "itemCatalogoNome"],
      where: { itemCatalogoNome: { not: null } },
      _count: { _all: true },
    }),
    prisma.itemDfd.groupBy({
      by: ["categoriaId", "itemNomeLivre"],
      where: { itemCatalogoNome: null, itemNomeLivre: { not: null } },
      _count: { _all: true },
    }),
  ]);

  const mapaUso = new Map<string, number>();
  for (const g of usoPorCatalogoNome) {
    if (!g.itemCatalogoNome) continue;
    const chave = `${g.categoriaId}::${g.itemCatalogoNome}`;
    mapaUso.set(chave, (mapaUso.get(chave) ?? 0) + g._count._all);
  }
  for (const g of usoPorNomeLivre) {
    if (!g.itemNomeLivre) continue;
    const chave = `${g.categoriaId}::${g.itemNomeLivre}`;
    mapaUso.set(chave, (mapaUso.get(chave) ?? 0) + g._count._all);
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-lg font-semibold text-slate-900">Catálogo de itens</h1>
        <p className="text-sm text-slate-500">
          Gerencie, filtre e unifique itens do catálogo. Itens já lançados em DFDs não podem ser
          excluídos diretamente — utilize a opção <strong>Mesclar</strong> para transferi-los com
          rastreabilidade completa no DFD primário e na linha do tempo.
        </p>
      </div>

      <FormularioSimples
        action={criarItemCatalogoAction}
        titulo="Novo item de catálogo"
        campos={[
          {
            name: "categoriaId",
            label: "Categoria",
            required: true,
            options: categorias.map((c) => ({ value: c.id, label: c.nome })),
          },
          { name: "item", label: "Nome do item", required: true },
          {
            name: "valor",
            label: "Valor unitário (R$)",
            type: "number",
            step: "0.01",
            required: true,
          },
          {
            name: "tipoBem",
            label: "Tipo de bem",
            options: [
              { value: "PERMANENTE", label: "Permanente" },
              { value: "CONSUMO", label: "Consumo" },
            ],
          },
          {
            name: "descricaoTecnica",
            label: "Descrição / Especificação técnica detalhada (opcional — aparece no ETP/TR e sob clique no DFD)",
            textarea: true,
            placeholder: "Ex.: Dimensões, material de fabricação, requisitos mínimos, garantia técnica...",
          },
        ]}
      />

      <ImportarPlanilhaForm
        action={importarItensCatalogoAction}
        titulo="Importar itens de catálogo em lote (planilha)"
        colunas={[
          "categoria (nome exato já cadastrado)",
          "item",
          "valor",
          "tipoBem (PERMANENTE/CONSUMO)",
        ]}
        modeloHref="/modelos/catalogo.csv"
      />

      <CatalogoTabelaClient
        itens={itens.map((it) => ({
          id: it.id,
          categoriaId: it.categoriaId,
          categoriaNome: it.categoria.nome,
          item: it.item,
          descricaoTecnica: it.descricaoTecnica ?? null,
          valor: Number(it.valor),
          tipoBem: it.tipoBem,
          liberadoCotaGeralParaOP: it.liberadoCotaGeralParaOP,
          restricaoModo: it.restricaoModo ?? "HERDA",
          unidadesRestritasIds: it.unidadesRestritas.map((u) => u.id),
          usoDfdCount: mapaUso.get(`${it.categoriaId}::${it.item}`) ?? 0,
        }))}
        categorias={categorias.map((c) => ({ id: c.id, nome: c.nome }))}
        unidades={unidades.map((u) => ({ id: u.id, nome: u.nome }))}
      />
    </div>
  );
}
