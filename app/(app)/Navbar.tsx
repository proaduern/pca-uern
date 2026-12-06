"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LogOut, User as UserIcon, ChevronDown, CalendarRange, Layers, Building2, RefreshCw } from "lucide-react";
import { logoutAction } from "@/lib/actions/auth";
import type { TipoSessao } from "@/lib/auth";

export type SubsistemaCodigo =
  | "PCA"
  | "ETP_RISCOS"
  | "PESQUISA_PRECOS"
  | "TERMO_REFERENCIA"
  | "LICITACOES_MINUTAS";

export const INFO_SUBSISTEMA: Record<
  SubsistemaCodigo,
  { sigla: string; nomeCurto: string; titulo: string; subtitulo: string; badge: string; rotaInicialAdmin: string }
> = {
  PCA: {
    sigla: "PCA",
    nomeCurto: "Subsistema PCA",
    titulo: "Subsistema PCA UERN",
    subtitulo: "Plano de Contratações Anual • PROAD",
    badge: "Subsistema 01 • PCA",
    rotaInicialAdmin: "/",
  },
  ETP_RISCOS: {
    sigla: "ETP",
    nomeCurto: "Subsistema ETP e Riscos",
    titulo: "Subsistema de ETP e Mapa de Riscos",
    subtitulo: "Consolidação Técnica, ETP e Mapa de Riscos",
    badge: "Subsistema 02 • Setor Técnico",
    rotaInicialAdmin: "/etp-riscos",
  },
  PESQUISA_PRECOS: {
    sigla: "PP",
    nomeCurto: "Pesquisa de Preços",
    titulo: "Subsistema de Pesquisa de Preços",
    subtitulo: "Cotação Referencial de Mercado",
    badge: "Subsistema 03 • Pesquisa",
    rotaInicialAdmin: "/pesquisa-precos",
  },
  TERMO_REFERENCIA: {
    sigla: "TR",
    nomeCurto: "Termo de Referência",
    titulo: "Subsistema de Termo de Referência (TR)",
    subtitulo: "Planejamento da Contratação (TR)",
    badge: "Subsistema 04 • Planejamento",
    rotaInicialAdmin: "/termo-referencia",
  },
  LICITACOES_MINUTAS: {
    sigla: "LIC",
    nomeCurto: "Licitações e Minutas",
    titulo: "Subsistema de Minutas, Fase Jurídica e Licitações",
    subtitulo: "Minutas, Fase Jurídica (PGE) e Homologação",
    badge: "Subsistema 05 • Licitações",
    rotaInicialAdmin: "/licitacoes",
  },
};

const ROTULO_POR_TIPO: Record<string, string> = {
  ADMIN: "PROAD",
  UNIDADE: "Unidade Demandante (PCA)",
  SETOR_INTERNO: "Setor Interno",
  SETOR_TECNICO: "Setor Técnico (ETP/Riscos)",
  LICITACOES: "Diretor de Licitações (DLC)",
  DIRETOR_LICITACOES: "Diretor de Licitações (DLC)",
  PESQUISA_PRECOS: "Pesquisa de Preços",
  PLANEJAMENTO: "Planejamento (TR)",
  AGENTE_CONTRATACAO: "Agente de Contratação",
  GESTOR_ATA: "Gestão de Atas (ARP)",
};

export default function Navbar({
  nome,
  tipo,
  subtitulo,
  pcaAtuacao,
  subsistemaAtivo = "PCA",
  perfisDisponiveis,
}: {
  nome: string;
  tipo: TipoSessao;
  subtitulo?: string | null;
  pcaAtuacao?: { ano: number; podeTrocar: boolean } | null;
  subsistemaAtivo?: SubsistemaCodigo;
  perfisDisponiveis?: string[];
}) {
  const router = useRouter();
  const [aberto, setAberto] = useState(false);
  const [alternandoPerfil, setAlternandoPerfil] = useState(false);
  const infoSub = INFO_SUBSISTEMA[subsistemaAtivo] ?? INFO_SUBSISTEMA.PCA;

  const listaPerfis = (Array.isArray(perfisDisponiveis) ? perfisDisponiveis : []).filter(
    (p) => p !== "EXECUCAO" && p !== "ENTREGA"
  );
  const possuiMultiplosPerfis = tipo !== "ADMIN" && listaPerfis.length > 1;

  function formatarRotulo(p: string): string {
    if (ROTULO_POR_TIPO[p]) return ROTULO_POR_TIPO[p];
    if (p.startsWith("SETOR_TECNICO:")) {
      const partes = p.split(":");
      return partes.length >= 3 ? partes.slice(2).join(":") : "Setor Técnico";
    }
    return p;
  }

  const valorSelectAtual =
    tipo === "LICITACOES" && listaPerfis.includes("DIRETOR_LICITACOES")
      ? "DIRETOR_LICITACOES"
      : tipo === "SETOR_TECNICO"
      ? (listaPerfis.find((p) => p.startsWith("SETOR_TECNICO:") || p === "SETOR_TECNICO") ?? "SETOR_TECNICO")
      : tipo;

  function trocarSubsistemaAdmin(novo: SubsistemaCodigo) {
    document.cookie = `proad_subsistema_ativo=${novo}; path=/; max-age=${60 * 60 * 8}; SameSite=Lax`;
    router.push(INFO_SUBSISTEMA[novo].rotaInicialAdmin);
    router.refresh();
  }

  async function handleAlternarPerfil(novoPerfil: string) {
    if (!novoPerfil || alternandoPerfil) return;
    setAlternandoPerfil(true);
    try {
      const res = await fetch("/api/auth/alternar-perfil", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ perfilAlvo: novoPerfil }),
      });
      const data = await res.json();
      if (!res.ok) {
        alert(data.error || "Não foi possível alternar de perfil.");
        setAlternandoPerfil(false);
        return;
      }
      window.location.href = data.redirectUrl || "/";
    } catch {
      alert("Erro de comunicação ao alternar perfil.");
      setAlternandoPerfil(false);
    }
  }

  return (
    <header className="sticky top-0 z-30 flex h-[54px] flex-shrink-0 items-center justify-between gap-4 border-b-[2.5px] border-[#009FDF] bg-[#353C7C] px-4 text-white shadow-md md:px-6">
      <div className="flex items-center gap-3.5 shrink-0">
        <Link href={tipo === "ADMIN" ? infoSub.rotaInicialAdmin : "/"} className="flex flex-col items-start leading-none group">
          <img
            src="/logo-uern-branca.png"
            alt="UERN"
            className="h-[19px] w-auto object-contain transition-opacity group-hover:opacity-90"
          />
          <span className="mt-1 text-[9px] font-bold uppercase tracking-[0.13em] text-[#C7E8FA] whitespace-nowrap">
            {infoSub.nomeCurto}
          </span>
        </Link>
        <div className="hidden h-7 w-px bg-white/20 xl:block" />
        <span className="hidden text-xs font-semibold text-white/90 whitespace-nowrap xl:inline-block">
          {infoSub.subtitulo}
        </span>
      </div>

      <div className="flex items-center gap-2.5 shrink-0">
        <a
          href="https://portal-proad.vercel.app/hub"
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/25 bg-white/10 px-2.5 text-[11.5px] font-bold text-white transition hover:bg-white/20 whitespace-nowrap"
          title="Voltar ao Painel Geral de Sistemas (Portal PROAD)"
        >
          <Building2 className="h-3.5 w-3.5 text-[#7DD3FC]" />
          <span className="hidden sm:inline">Portal PROAD</span>
        </a>

        {possuiMultiplosPerfis && (
          <div className="hidden md:flex h-8 items-center gap-1.5 rounded-lg border border-white/25 bg-[#1F294D]/70 px-2.5">
            <RefreshCw className={`h-3.5 w-3.5 text-[#7DD3FC] ${alternandoPerfil ? "animate-spin" : ""}`} />
            <span className="text-[11px] font-semibold text-white/75">Atuando como:</span>
            <select
              value={valorSelectAtual}
              disabled={alternandoPerfil}
              onChange={(e) => handleAlternarPerfil(e.target.value)}
              className="bg-transparent text-[11.5px] font-bold text-white focus:outline-none cursor-pointer disabled:opacity-50"
            >
              {listaPerfis.map((p) => (
                <option key={p} value={p} className="text-slate-900">
                  {formatarRotulo(p)}
                </option>
              ))}
            </select>
          </div>
        )}

        {tipo === "ADMIN" && (
          <div className="hidden lg:flex h-8 items-center gap-1.5 rounded-lg border border-white/25 bg-[#1F294D]/70 px-2.5">
            <Layers className="h-3.5 w-3.5 text-[#7DD3FC]" />
            <span className="text-[11px] font-semibold text-white/75">Subsistema:</span>
            <select
              value={subsistemaAtivo}
              onChange={(e) => trocarSubsistemaAdmin(e.target.value as SubsistemaCodigo)}
              className="bg-transparent text-[11.5px] font-bold text-white focus:outline-none cursor-pointer"
            >
              <option value="PCA" className="text-slate-900">01 • PCA (Coleta &amp; PNCP)</option>
              <option value="ETP_RISCOS" className="text-slate-900">02 • ETP e Mapa de Riscos</option>
              <option value="PESQUISA_PRECOS" className="text-slate-900">03 • Pesquisa de Preços</option>
              <option value="TERMO_REFERENCIA" className="text-slate-900">04 • Termo de Referência (TR)</option>
              <option value="LICITACOES_MINUTAS" className="text-slate-900">05 • Minutas, PGE e Licitações</option>
            </select>
          </div>
        )}

        {pcaAtuacao &&
          (pcaAtuacao.podeTrocar ? (
            <Link
              href="/selecionar-pca"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/25 bg-white/10 px-2.5 text-[11.5px] font-bold text-white transition hover:bg-white/20 whitespace-nowrap"
              title="Trocar o PCA em que você está atuando"
            >
              <CalendarRange className="h-3.5 w-3.5 text-[#7DD3FC]" />
              <span>PCA {pcaAtuacao.ano}</span>
              <ChevronDown className="h-3 w-3" />
            </Link>
          ) : (
            <span className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/20 bg-white/10 px-2.5 text-[11.5px] font-semibold text-white/90 whitespace-nowrap">
              <CalendarRange className="h-3.5 w-3.5 text-[#7DD3FC]" />
              <span>PCA {pcaAtuacao.ano}</span>
            </span>
          ))}

        <div className="relative">
          <button
            onClick={() => setAberto((v) => !v)}
            className="flex h-[34px] cursor-pointer items-center gap-2 rounded-lg border border-white/20 bg-white/10 pl-1.5 pr-2.5 text-left transition hover:bg-white/20"
          >
            <div className="flex h-6 w-6 items-center justify-center rounded-md bg-[#009FDF] text-white">
              <UserIcon className="h-3.5 w-3.5" />
            </div>
            <div className="hidden md:block leading-tight">
              <div className="max-w-[140px] truncate text-[11.5px] font-bold text-white">{nome}</div>
              <div className="max-w-[140px] truncate text-[9.5px] font-medium text-[#C7E8FA]">
                {subtitulo ? `${subtitulo} • ${ROTULO_POR_TIPO[tipo]}` : ROTULO_POR_TIPO[tipo]}
              </div>
            </div>
            <ChevronDown className="hidden h-3.5 w-3.5 text-white/75 md:block" />
          </button>

          {aberto && (
            <div
              onMouseLeave={() => setAberto(false)}
              className="absolute right-0 z-50 mt-2 w-72 rounded-2xl border border-slate-100 bg-white py-2 shadow-xl"
            >
              <div className="border-b border-slate-100 px-4 py-2.5">
                <p className="truncate text-xs font-semibold text-slate-800">{nome}</p>
                {subtitulo && (
                  <p className="mt-0.5 truncate text-[11px] text-slate-500">{subtitulo}</p>
                )}
                <span className="mt-1.5 inline-block rounded-md border border-blue-100 bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-blue-700">
                  {ROTULO_POR_TIPO[tipo]}
                </span>
              </div>

              {possuiMultiplosPerfis && (
                <div className="border-b border-slate-100 px-4 py-2.5">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">
                    Alternar Perfil de Atuação
                  </p>
                  <div className="space-y-1">
                    {listaPerfis.map((p) => {
                      const ativo = p === valorSelectAtual || (tipo === "SETOR_TECNICO" && p.startsWith("SETOR_TECNICO"));
                      return (
                        <button
                          key={p}
                          type="button"
                          disabled={ativo || alternandoPerfil}
                          onClick={() => handleAlternarPerfil(p)}
                          className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-semibold transition flex items-center justify-between ${
                            ativo
                              ? "bg-indigo-50 text-indigo-700 border border-indigo-200 cursor-default"
                              : "text-slate-700 hover:bg-slate-100 cursor-pointer"
                          }`}
                        >
                          <span>{formatarRotulo(p)}</span>
                          {ativo && <span className="text-[10px] font-bold text-indigo-600">Ativo</span>}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <form action={logoutAction} className="py-1">
                <button className="flex w-full cursor-pointer items-center space-x-2 px-4 py-2 text-left text-xs font-semibold text-red-600 hover:bg-red-50">
                  <LogOut className="h-4 w-4" />
                  <span>Encerrar Sessão</span>
                </button>
              </form>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
