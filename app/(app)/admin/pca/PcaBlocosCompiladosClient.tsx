"use client";

import { useMemo, useState } from "react";
import { brl } from "@/lib/formato";
import { totaisConsolidado, type LinhaCompiladaPca } from "@/lib/pca-consolidado";
import CodigoPncpLinhaCompiladaInput from "./CodigoPncpLinhaCompiladaInput";
import BarraExecucaoSgc from "@/app/(app)/BarraExecucaoSgc";

type FiltroPncp = "TODAS" | "COM_PNCP" | "SEM_PNCP";
type FiltroBloco = "TODOS" | "BLOCO_1" | "BLOCO_2" | "BLOCO_3";
type OrdenacaoPca =
  | "PADRAO"
  | "OBJETO_ASC"
  | "OBJETO_DESC"
  | "CATEGORIA_ASC"
  | "ORIGEM_ASC"
  | "RUBRICA_ASC"
  | "MODALIDADE_ASC"
  | "TOTAL_DESC"
  | "TOTAL_ASC"
  | "FONTE500_DESC"
  | "FONTE500_ASC"
  | "CONVENIO_DESC"
  | "PNCP_ASC"
  | "PNCP_DESC"
  | "PNCP_PENDENTES";

function extrairSequencialPncp(codigo: string | null | undefined): number {
  if (!codigo?.trim()) return Number.POSITIVE_INFINITY;
  const match = codigo.match(/-(\d+)\//) || codigo.match(/(\d+)/);
  return match ? Number(match[1]) : Number.POSITIVE_INFINITY - 1;
}

function filtrarEOrdenarLinhas(
  linhas: LinhaCompiladaPca[],
  busca: string,
  filtroPncp: FiltroPncp,
  ordenacao: OrdenacaoPca,
): LinhaCompiladaPca[] {
  const q = busca.trim().toLowerCase();
  const filtradas = linhas.filter((l) => {
    const temPncp = Boolean(l.codigoPncp?.trim());
    if (filtroPncp === "COM_PNCP" && !temPncp) return false;
    if (filtroPncp === "SEM_PNCP" && temPncp) return false;
    if (q) {
      const bate =
        l.objetoOuGrupoNome.toLowerCase().includes(q) ||
        l.categoriaBaseNome.toLowerCase().includes(q) ||
        l.classificacaoRubrica.toLowerCase().includes(q) ||
        l.modalidade.toLowerCase().includes(q) ||
        l.setorTecnicoNome.toLowerCase().includes(q) ||
        l.unidadeResumo.toLowerCase().includes(q) ||
        (l.codigoPncp ?? "").toLowerCase().includes(q);
      if (!bate) return false;
    }
    return true;
  });

  if (ordenacao === "PADRAO") return filtradas;

  return [...filtradas].sort((a, b) => {
    switch (ordenacao) {
      case "OBJETO_ASC":
        return a.objetoOuGrupoNome.localeCompare(b.objetoOuGrupoNome, "pt-BR");
      case "OBJETO_DESC":
        return b.objetoOuGrupoNome.localeCompare(a.objetoOuGrupoNome, "pt-BR");
      case "CATEGORIA_ASC":
        return (
          a.categoriaBaseNome.localeCompare(b.categoriaBaseNome, "pt-BR") ||
          a.objetoOuGrupoNome.localeCompare(b.objetoOuGrupoNome, "pt-BR")
        );
      case "ORIGEM_ASC":
        return (a.unidadeResumo || a.setorTecnicoNome).localeCompare(
          b.unidadeResumo || b.setorTecnicoNome,
          "pt-BR",
        );
      case "RUBRICA_ASC":
        return a.classificacaoRubrica.localeCompare(b.classificacaoRubrica, "pt-BR");
      case "MODALIDADE_ASC":
        return a.modalidade.localeCompare(b.modalidade, "pt-BR");
      case "TOTAL_DESC":
        return b.total - a.total;
      case "TOTAL_ASC":
        return a.total - b.total;
      case "FONTE500_DESC":
        return b.fonte500 - a.fonte500;
      case "FONTE500_ASC":
        return a.fonte500 - b.fonte500;
      case "CONVENIO_DESC":
        return b.convenio - a.convenio;
      case "PNCP_ASC":
        return (
          extrairSequencialPncp(a.codigoPncp) - extrairSequencialPncp(b.codigoPncp) ||
          a.objetoOuGrupoNome.localeCompare(b.objetoOuGrupoNome, "pt-BR")
        );
      case "PNCP_DESC": {
        const sA = extrairSequencialPncp(a.codigoPncp);
        const sB = extrairSequencialPncp(b.codigoPncp);
        if (sA === Number.POSITIVE_INFINITY && sB === Number.POSITIVE_INFINITY) return 0;
        if (sA === Number.POSITIVE_INFINITY) return 1;
        if (sB === Number.POSITIVE_INFINITY) return -1;
        return sB - sA;
      }
      case "PNCP_PENDENTES": {
        const pA = a.codigoPncp?.trim() ? 1 : 0;
        const pB = b.codigoPncp?.trim() ? 1 : 0;
        return pA - pB || a.objetoOuGrupoNome.localeCompare(b.objetoOuGrupoNome, "pt-BR");
      }
      default:
        return 0;
    }
  });
}

function TabelaBlocoCompilado({
  titulo,
  subtitulo,
  linhas,
  ano,
  mostrarColunaCategoriaBase = false,
  ordenacao,
  onAlternarOrdenacao,
}: {
  titulo: string;
  subtitulo: string;
  linhas: LinhaCompiladaPca[];
  ano: number;
  mostrarColunaCategoriaBase?: boolean;
  ordenacao: OrdenacaoPca;
  onAlternarOrdenacao: (asc: OrdenacaoPca, desc?: OrdenacaoPca) => void;
}) {
  if (linhas.length === 0) return null;
  const totaisBloco = totaisConsolidado(linhas);
  const comPncp = linhas.filter((l) => !!l.codigoPncp?.trim()).length;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-xs font-bold uppercase tracking-wide text-[#003366]">
            {titulo} ({linhas.length} {linhas.length === 1 ? "linha" : "linhas"})
          </h3>
          <p className="text-[11px] text-slate-500">{subtitulo}</p>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 font-medium text-slate-700">
            Subtotal: <strong>{brl(totaisBloco.total)}</strong>
          </span>
          <span
            className={`rounded-full px-2.5 py-0.5 font-semibold ${
              comPncp === linhas.length
                ? "bg-emerald-100 text-emerald-800"
                : "bg-amber-100 text-amber-800"
            }`}
          >
            {comPncp}/{linhas.length} com ID PNCP
          </span>
        </div>
      </div>

      <div className="max-h-[36rem] overflow-y-auto overflow-x-auto rounded-xl border border-slate-200">
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 bg-slate-100 text-left text-slate-600 shadow-xs">
            <tr>
              <th
                onClick={() => onAlternarOrdenacao("PADRAO")}
                className="cursor-pointer px-2.5 py-2 font-medium hover:text-slate-900"
              >
                #
              </th>
              <th
                onClick={() => onAlternarOrdenacao("RUBRICA_ASC")}
                className="cursor-pointer px-2.5 py-2 font-medium hover:text-slate-900"
              >
                Classificação / Rubrica ↕
              </th>
              <th
                onClick={() => onAlternarOrdenacao("MODALIDADE_ASC")}
                className="cursor-pointer px-2.5 py-2 font-medium hover:text-slate-900"
              >
                Modalidade ↕
              </th>
              {mostrarColunaCategoriaBase && (
                <th
                  onClick={() => onAlternarOrdenacao("CATEGORIA_ASC")}
                  className="cursor-pointer px-2.5 py-2 font-medium hover:text-slate-900"
                >
                  Categoria ↕
                </th>
              )}
              <th
                onClick={() => onAlternarOrdenacao("OBJETO_ASC", "OBJETO_DESC")}
                className="cursor-pointer px-2.5 py-2 font-medium hover:text-slate-900"
              >
                {mostrarColunaCategoriaBase
                  ? "Objeto / Demanda Compilada (1 Linha por DFD) ↕"
                  : "Categoria / Grupo Compilado ↕"}
              </th>
              <th
                onClick={() => onAlternarOrdenacao("ORIGEM_ASC")}
                className="cursor-pointer px-2.5 py-2 font-medium hover:text-slate-900"
              >
                Origem / Setor ↕
              </th>
              <th
                onClick={() => onAlternarOrdenacao("CONVENIO_DESC")}
                className="cursor-pointer px-2.5 py-2 text-right font-medium hover:text-slate-900 whitespace-nowrap"
              >
                Convênios ↕
              </th>
              <th className="px-2.5 py-2 text-right font-medium">Outras Fontes</th>
              <th
                onClick={() => onAlternarOrdenacao("FONTE500_DESC", "FONTE500_ASC")}
                className="cursor-pointer px-2.5 py-2 text-right font-medium hover:text-slate-900 whitespace-nowrap"
              >
                Fonte 500 ↕
              </th>
              <th
                onClick={() => onAlternarOrdenacao("TOTAL_DESC", "TOTAL_ASC")}
                className="cursor-pointer px-2.5 py-2 text-right font-medium hover:text-slate-900 whitespace-nowrap"
              >
                TOTAL ↕
              </th>
              <th
                onClick={() => onAlternarOrdenacao("PNCP_ASC", "PNCP_DESC")}
                className="cursor-pointer px-2.5 py-2 font-medium hover:text-slate-900 whitespace-nowrap"
              >
                ID do PNCP ({ano}) ↕
              </th>
              <th className="px-2.5 py-2 font-medium whitespace-nowrap">
                Execução (SGC)
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {linhas.map((l, idx) => (
              <tr
                key={l.chave}
                className={!l.codigoPncp?.trim() ? "bg-amber-50/40" : "hover:bg-slate-50"}
              >
                <td className="px-2.5 py-2 text-slate-400">{idx + 1}</td>
                <td className="px-2.5 py-2 text-[11px] text-slate-600 max-w-[14rem]">
                  {l.classificacaoRubrica}
                </td>
                <td className="px-2.5 py-2 text-slate-600 whitespace-nowrap">
                  <div>{l.modalidade}</div>
                  {l.execucaoSgc?.renovacaoStatus === "CONFIRMADA_PRORROGACAO" && (
                    <span
                      className={`mt-0.5 inline-block rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                        l.execucaoSgc.sgcStatusContrato &&
                        l.execucaoSgc.sgcStatusContrato !== "ATIVO"
                          ? "bg-red-100 text-red-800"
                          : "bg-emerald-100 text-emerald-800"
                      }`}
                    >
                      {l.execucaoSgc.sgcStatusContrato &&
                      l.execucaoSgc.sgcStatusContrato !== "ATIVO"
                        ? "Contrato encerrado SGC!"
                        : "Renovação confirmada"}
                    </span>
                  )}
                </td>
                {mostrarColunaCategoriaBase && (
                  <td className="px-2.5 py-2 text-slate-700 font-medium">
                    {l.categoriaBaseNome}
                  </td>
                )}
                <td className="px-2.5 py-2 font-semibold text-slate-900 max-w-[24rem]">
                  {l.objetoOuGrupoNome}
                </td>
                <td className="px-2.5 py-2 text-[11px] text-slate-600">
                  <div>
                    {l.qtdDfds} {l.qtdDfds === 1 ? "DFD" : "DFDs"} ({l.qtdItens}{" "}
                    {l.qtdItens === 1 ? "item" : "itens"})
                  </div>
                  <div className="text-slate-400">
                    {mostrarColunaCategoriaBase ? l.unidadeResumo : l.setorTecnicoNome}
                  </div>
                </td>
                <td className="px-2.5 py-2 text-right text-slate-600 whitespace-nowrap">
                  {brl(l.convenio)}
                </td>
                <td className="px-2.5 py-2 text-right text-slate-600 whitespace-nowrap">
                  {brl(l.recursosExtra)}
                </td>
                <td className="px-2.5 py-2 text-right text-slate-700 whitespace-nowrap">
                  {brl(l.fonte500)}
                </td>
                <td className="px-2.5 py-2 text-right font-bold text-slate-900 whitespace-nowrap">
                  {brl(l.total)}
                </td>
                <td className="px-2.5 py-2">
                  <CodigoPncpLinhaCompiladaInput
                    itensDfdIds={l.itensDfdIds}
                    categoriaIdPrincipal={l.categoriaIdPrincipal}
                    ehAgrupadoPorCategoria={l.ehAgrupadoPorCategoria}
                    valorInicial={l.codigoPncp ?? ""}
                    ano={ano}
                  />
                </td>
                <td className="px-2.5 py-2">
                  <BarraExecucaoSgc
                    compacto
                    dados={{
                      valorPlanejado: l.total,
                      valorAtestado: l.execucaoSgc?.valorAtestado ?? 0,
                      valorEmAteste: l.execucaoSgc?.valorEmAteste ?? 0,
                      valorPago: l.execucaoSgc?.valorPago ?? 0,
                      qtdMedicoes: l.execucaoSgc?.qtdMedicoes ?? 0,
                      qtdEntregas: l.execucaoSgc?.qtdEntregas ?? 0,
                      sgcNumeroContrato: l.execucaoSgc?.sgcNumeroContrato ?? null,
                      sgcStatusContrato: l.execucaoSgc?.sgcStatusContrato ?? null,
                      ultimaNf: l.execucaoSgc?.ultimaNf ?? null,
                    }}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function PcaBlocosCompiladosClient({
  ano,
  bloco1Materiais,
  bloco2ServicosAgrupados,
  bloco3PorDemanda,
}: {
  ano: number;
  bloco1Materiais: LinhaCompiladaPca[];
  bloco2ServicosAgrupados: LinhaCompiladaPca[];
  bloco3PorDemanda: LinhaCompiladaPca[];
}) {
  const [busca, setBusca] = useState("");
  const [filtroPncp, setFiltroPncp] = useState<FiltroPncp>("TODAS");
  const [filtroBloco, setFiltroBloco] = useState<FiltroBloco>("TODOS");
  const [ordenacao, setOrdenacao] = useState<OrdenacaoPca>("PADRAO");

  const todasLinhas = useMemo(
    () => [...bloco1Materiais, ...bloco2ServicosAgrupados, ...bloco3PorDemanda],
    [bloco1Materiais, bloco2ServicosAgrupados, bloco3PorDemanda],
  );

  const b1Filtrado = useMemo(
    () =>
      filtroBloco === "TODOS" || filtroBloco === "BLOCO_1"
        ? filtrarEOrdenarLinhas(bloco1Materiais, busca, filtroPncp, ordenacao)
        : [],
    [bloco1Materiais, busca, filtroPncp, filtroBloco, ordenacao],
  );

  const b2Filtrado = useMemo(
    () =>
      filtroBloco === "TODOS" || filtroBloco === "BLOCO_2"
        ? filtrarEOrdenarLinhas(bloco2ServicosAgrupados, busca, filtroPncp, ordenacao)
        : [],
    [bloco2ServicosAgrupados, busca, filtroPncp, filtroBloco, ordenacao],
  );

  const b3Filtrado = useMemo(
    () =>
      filtroBloco === "TODOS" || filtroBloco === "BLOCO_3"
        ? filtrarEOrdenarLinhas(bloco3PorDemanda, busca, filtroPncp, ordenacao)
        : [],
    [bloco3PorDemanda, busca, filtroPncp, filtroBloco, ordenacao],
  );

  const totalFiltradas = b1Filtrado.length + b2Filtrado.length + b3Filtrado.length;
  const somaFiltradas = useMemo(
    () =>
      [...b1Filtrado, ...b2Filtrado, ...b3Filtrado].reduce((acc, l) => acc + l.total, 0),
    [b1Filtrado, b2Filtrado, b3Filtrado],
  );

  function alternarOrdenacaoColuna(asc: OrdenacaoPca, desc?: OrdenacaoPca) {
    setOrdenacao((atual) => (desc && atual === asc ? desc : asc));
  }

  return (
    <div className="space-y-4">
      {/* Barra de Pesquisa, Filtro e Ordenação do PCA */}
      <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5">
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
          <div className="lg:col-span-2">
            <label className="mb-1 block text-[11px] font-semibold text-slate-600">
              Pesquisar nas linhas compiladas do PCA {ano}
            </label>
            <input
              type="search"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder="Buscar por categoria, objeto, rubrica, unidade, setor técnico ou ID PNCP..."
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs"
            />
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-semibold text-slate-600">
              Status do ID PNCP
            </label>
            <select
              value={filtroPncp}
              onChange={(e) => setFiltroPncp(e.target.value as FiltroPncp)}
              className="w-full rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="TODAS">Todas as linhas ({todasLinhas.length})</option>
              <option value="COM_PNCP">
                Com ID PNCP ({todasLinhas.filter((l) => !!l.codigoPncp?.trim()).length})
              </option>
              <option value="SEM_PNCP">
                Pendentes de ID PNCP ({todasLinhas.filter((l) => !l.codigoPncp?.trim()).length})
              </option>
            </select>
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-semibold text-slate-600">
              Bloco do PCA
            </label>
            <select
              value={filtroBloco}
              onChange={(e) => setFiltroBloco(e.target.value as FiltroBloco)}
              className="w-full rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="TODOS">Todos os 3 blocos ({todasLinhas.length})</option>
              <option value="BLOCO_1">Bloco I — Materiais ({bloco1Materiais.length})</option>
              <option value="BLOCO_2">
                Bloco II — Serviços Agrupados ({bloco2ServicosAgrupados.length})
              </option>
              <option value="BLOCO_3">
                Bloco III — Serviços por Objeto e Obras ({bloco3PorDemanda.length})
              </option>
            </select>
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-semibold text-slate-600">
              Ordenar linhas por
            </label>
            <select
              value={ordenacao}
              onChange={(e) => setOrdenacao(e.target.value as OrdenacaoPca)}
              className="w-full rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="PADRAO">Ordem padrão do bloco (#)</option>
              <option value="OBJETO_ASC">Objeto / Categoria (A → Z)</option>
              <option value="OBJETO_DESC">Objeto / Categoria (Z → A)</option>
              <option value="CATEGORIA_ASC">Categoria Base (A → Z)</option>
              <option value="ORIGEM_ASC">Origem / Setor (A → Z)</option>
              <option value="TOTAL_DESC">Valor Total (Maior → Menor)</option>
              <option value="TOTAL_ASC">Valor Total (Menor → Maior)</option>
              <option value="FONTE500_DESC">Valor Fonte 500 (Maior → Menor)</option>
              <option value="FONTE500_ASC">Valor Fonte 500 (Menor → Maior)</option>
              <option value="CONVENIO_DESC">Valor Convênios (Maior → Menor)</option>
              <option value="PNCP_ASC">ID do PNCP (Sequencial Crescente)</option>
              <option value="PNCP_DESC">ID do PNCP (Sequencial Decrescente)</option>
              <option value="PNCP_PENDENTES">Pendentes de ID PNCP primeiro</option>
              <option value="RUBRICA_ASC">Classificação / Rubrica (A → Z)</option>
              <option value="MODALIDADE_ASC">Modalidade (A → Z)</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <div>
            Exibindo <strong>{totalFiltradas}</strong> de <strong>{todasLinhas.length}</strong>{" "}
            linhas compiladas
            {(busca || filtroPncp !== "TODAS" || filtroBloco !== "TODOS" || ordenacao !== "PADRAO") && (
              <button
                type="button"
                onClick={() => {
                  setBusca("");
                  setFiltroPncp("TODAS");
                  setFiltroBloco("TODOS");
                  setOrdenacao("PADRAO");
                }}
                className="ml-2 text-[#003366] underline"
              >
                Limpar pesquisa/ordenação
              </button>
            )}
          </div>
          <div>
            Soma das linhas exibidas:{" "}
            <strong className="text-slate-900">{brl(somaFiltradas)}</strong>
          </div>
        </div>
      </div>

      {totalFiltradas === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-8 text-center text-xs text-slate-400">
          Nenhuma linha compilada do PCA {ano} corresponde aos filtros aplicados.
        </div>
      ) : (
        <>
          <TabelaBlocoCompilado
            titulo="Bloco I — Aquisições de Bens e Materiais (Agrupados por Categoria)"
            subtitulo="Todas as compras de bens e materiais dos DFDs são somadas em uma única linha por categoria."
            linhas={b1Filtrado}
            ano={ano}
            mostrarColunaCategoriaBase={false}
            ordenacao={ordenacao}
            onAlternarOrdenacao={alternarOrdenacaoColuna}
          />

          <TabelaBlocoCompilado
            titulo="Bloco II — Serviços Agrupados para Fins de PCA"
            subtitulo="Serviços agrupados em uma linha única (Serviços Gráficos, Serigráficos, Coffee Break, Tendas, Veste Talar, Cerimoniais, Locação de Palco/Estrutura de Eventos, Diagramação de E-book FACEM/Natal, Passagens Aéreas + Emissão de Bilhetes, Hospedagens + Agenciamento e Manutenção Predial)."
            linhas={b2Filtrado}
            ano={ano}
            mostrarColunaCategoriaBase={false}
            ordenacao={ordenacao}
            onAlternarOrdenacao={alternarOrdenacaoColuna}
          />

          <TabelaBlocoCompilado
            titulo="Bloco III — Serviços por Objeto e Obras (Separados por Demanda / DFD)"
            subtitulo="Cada DFD aprovado representa uma linha própria no PCA Consolidado (Obras e Reformas, Engenharia/Arquitetura, Serviços de TI, Locação de Imóvel, Mobília Planejada, Taxas/Associações, Concessões não Onerosas, Softwares, TV/Rádio, Eventos específicos, Estande GO!RN, Impressão/OMP/Periódicos e demais serviços por objeto)."
            linhas={b3Filtrado}
            ano={ano}
            mostrarColunaCategoriaBase={true}
            ordenacao={ordenacao}
            onAlternarOrdenacao={alternarOrdenacaoColuna}
          />
        </>
      )}
    </div>
  );
}
