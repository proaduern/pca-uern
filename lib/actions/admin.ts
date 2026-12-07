"use server";

import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { exigirAdmin, gerarHashSenha } from "@/lib/auth";
import {
  derivarCotaTipo,
  exigeCotaFixa,
  saldoPCAGeralParaAlocar,
  saldoPCAOPParaAlocar,
  type CotaTipo,
} from "@/lib/cota";
import { brl } from "@/lib/formato";
import { compilarLinhasPcaAno } from "@/lib/pca-consolidado";
import { normalizarListaCodigosPncp } from "@/lib/agrupar-itens-consolidacao";
import {
  recompilarItensEtpPreservandoEspecificacoesTx,
  sincronizarMovimentacaoCategoriaItemTx,
} from "@/lib/recategorizacao-admin";
import {
  ANO_MINIMO_GERACAO_RECORRENTES,
  gerarRascunhosRecorrentesParaPca,
} from "@/lib/demandas-recorrentes";
import type { ResultadoAcao } from "./tipos";

// ---------------------------------------------------------------------------
// Unidades
// ---------------------------------------------------------------------------

/**
 * Valida a alocação de cota OP/Geral-fechada de uma unidade contra o
 * subsaldo do PCA ativo. Só revalida o que está de fato AUMENTANDO em
 * relação ao que a unidade já tinha (reduzir, manter ou editar outros
 * campos nunca fica bloqueado por isso) — igual ao sistema original.
 */
async function validarAlocacaoCota(opts: {
  elegivelCotaOP: boolean;
  cotaOP: number;
  cotaGeral: number;
  cotaTipo: CotaTipo;
  cotaOPAnterior: number;
  cotaGeralAnterior: number;
  excludeUnidadeId: string | null;
}): Promise<string | null> {
  const {
    elegivelCotaOP,
    cotaOP,
    cotaGeral,
    cotaTipo,
    cotaOPAnterior,
    cotaGeralAnterior,
    excludeUnidadeId,
  } = opts;
  if (!exigeCotaFixa(elegivelCotaOP, cotaTipo)) return null;

  const aumentandoOP = cotaOP > 0 && cotaOP > cotaOPAnterior;
  const aumentandoGeral = cotaGeral > 0 && cotaGeral > cotaGeralAnterior;
  if (!aumentandoOP && !aumentandoGeral) return null;

  // Pode haver mais de um PCA ativo ao mesmo tempo (o do ano corrente ainda em
  // execução e o do ano seguinte já em coleta) — o teto orçamentário pra cota
  // fixa usa o mais recente, que é o que está de fato recebendo novas demandas.
  const pca = await prisma.pca.findFirst({
    where: { ativo: true },
    orderBy: { ano: "desc" },
  });
  if (!pca) {
    return "Cadastre um PCA ativo antes de atribuir cota OP ou cota Geral fechada a uma unidade.";
  }

  const unidades = (
    await prisma.unidade.findMany({
      select: {
        id: true,
        elegivelCotaOP: true,
        cotaOP: true,
        cotaGeral: true,
        cotaTipo: true,
      },
    })
  ).map((u) => ({
    ...u,
    cotaOP: Number(u.cotaOP),
    cotaGeral: Number(u.cotaGeral),
  }));

  if (aumentandoOP) {
    const disponivel = saldoPCAOPParaAlocar(
      Number(pca.cotaOP),
      unidades,
      excludeUnidadeId,
    );
    if (cotaOP > disponivel) {
      return `Cota OP informada (${brl(cotaOP)}) excede o subsaldo OP disponível no PCA (${brl(disponivel)} disponível, considerando o que esta unidade já tinha).`;
    }
  }
  if (aumentandoGeral) {
    const disponivel = saldoPCAGeralParaAlocar(
      { cotaGeral: Number(pca.cotaGeral), cotaOP: Number(pca.cotaOP) },
      unidades,
      excludeUnidadeId,
    );
    if (cotaGeral > disponivel) {
      return `Cota Geral informada (${brl(cotaGeral)}) excede o saldo geral disponível no PCA (${brl(disponivel)} disponível, considerando o que esta unidade já tinha).`;
    }
  }
  return null;
}

export async function criarUnidadeAction(
  formData: FormData,
): Promise<ResultadoAcao> {
  await exigirAdmin();
  const nome = String(formData.get("nome") ?? "").trim();
  const email = String(formData.get("email") ?? "")
    .trim()
    .toLowerCase();
  const elegivelCotaOP = formData.get("elegivelCotaOP") === "on";
  const cotaOP = Number(formData.get("cotaOP") ?? 0);
  const cotaGeral = Number(formData.get("cotaGeral") ?? 0);
  const cotaTipoManual = (String(formData.get("cotaTipo") ?? "") ||
    "FECHADA") as CotaTipo;
  const cotaTipo = derivarCotaTipo(elegivelCotaOP, cotaGeral, cotaTipoManual);
  const verCotaGeralPCA = formData.get("verCotaGeralPCA") === "on";
  const senhaInicial = String(formData.get("senhaInicial") ?? "");

  if (!nome || !email || !senhaInicial) {
    return { erro: "Preencha nome, email e senha inicial." };
  }
  if (!email.endsWith("@uern.br")) {
    return { erro: "O email da unidade precisa ser do domínio @uern.br." };
  }

  const erroCota = await validarAlocacaoCota({
    elegivelCotaOP,
    cotaOP,
    cotaGeral,
    cotaTipo,
    cotaOPAnterior: 0,
    cotaGeralAnterior: 0,
    excludeUnidadeId: null,
  });
  if (erroCota) return { erro: erroCota };

  const senhaHash = await gerarHashSenha(senhaInicial);

  try {
    await prisma.unidade.create({
      data: {
        nome,
        email,
        senhaHash,
        senhaTemporaria: true,
        elegivelCotaOP,
        cotaOP,
        cotaGeral,
        cotaTipo,
        verCotaGeralPCA,
      },
    });
  } catch (erro) {
    if (
      erro instanceof Prisma.PrismaClientKnownRequestError &&
      erro.code === "P2002"
    ) {
      return { erro: "Já existe uma unidade cadastrada com este e-mail." };
    }
    throw erro;
  }

  revalidatePath("/admin/unidades");
  return {};
}

export async function atualizarUnidadeAction(
  unidadeId: string,
  formData: FormData,
): Promise<ResultadoAcao> {
  await exigirAdmin();
  const unidadeExistente = await prisma.unidade.findUniqueOrThrow({
    where: { id: unidadeId },
  });

  const nome = String(formData.get("nome") ?? "").trim();
  const email = String(formData.get("email") ?? "")
    .trim()
    .toLowerCase();
  const elegivelCotaOP = formData.get("elegivelCotaOP") === "on";
  const cotaOP = Number(formData.get("cotaOP") ?? 0);
  const cotaGeral = Number(formData.get("cotaGeral") ?? 0);
  const cotaTipoManual = (String(formData.get("cotaTipo") ?? "") ||
    "FECHADA") as CotaTipo;
  const cotaTipo = derivarCotaTipo(elegivelCotaOP, cotaGeral, cotaTipoManual);
  const verCotaGeralPCA = formData.get("verCotaGeralPCA") === "on";
  const novaSenha = String(formData.get("novaSenha") ?? "");
  const responsavelNome =
    String(formData.get("responsavelNome") ?? "").trim() || null;
  const responsavelMatricula =
    String(formData.get("responsavelMatricula") ?? "").trim() || null;
  const responsavelTelefone =
    String(formData.get("responsavelTelefone") ?? "").trim() || null;

  if (!nome || !email) return { erro: "Preencha nome e email." };
  if (!email.endsWith("@uern.br")) {
    return { erro: "O email da unidade precisa ser do domínio @uern.br." };
  }

  const erroCota = await validarAlocacaoCota({
    elegivelCotaOP,
    cotaOP,
    cotaGeral,
    cotaTipo,
    cotaOPAnterior: Number(unidadeExistente.cotaOP),
    cotaGeralAnterior: Number(unidadeExistente.cotaGeral),
    excludeUnidadeId: unidadeId,
  });
  if (erroCota) return { erro: erroCota };

  const dados: Prisma.UnidadeUpdateInput = {
    nome,
    email,
    elegivelCotaOP,
    cotaOP,
    cotaGeral,
    cotaTipo,
    verCotaGeralPCA,
    responsavelNome,
    responsavelMatricula,
    responsavelTelefone,
  };
  if (novaSenha) {
    dados.senhaHash = await gerarHashSenha(novaSenha);
    dados.senhaTemporaria = true;
  }

  try {
    await prisma.unidade.update({ where: { id: unidadeId }, data: dados });
  } catch (erro) {
    if (
      erro instanceof Prisma.PrismaClientKnownRequestError &&
      erro.code === "P2002"
    ) {
      return { erro: "Já existe uma unidade cadastrada com este e-mail." };
    }
    throw erro;
  }

  revalidatePath("/admin/unidades");
  return {};
}

export async function excluirUnidadeAction(
  unidadeId: string,
): Promise<ResultadoAcao> {
  await exigirAdmin();
  const emUso = await prisma.dfd.count({ where: { unidadeId } });
  if (emUso > 0) {
    await prisma.unidade.update({
      where: { id: unidadeId },
      data: { ativa: false },
    });
  } else {
    await prisma.unidade.delete({ where: { id: unidadeId } });
  }
  revalidatePath("/admin/unidades");
  return {};
}

export async function redefinirSenhaUnidadeAction(
  unidadeId: string,
  formData: FormData,
): Promise<ResultadoAcao> {
  await exigirAdmin();
  const novaSenha = String(formData.get("novaSenha") ?? "");
  if (novaSenha.length < 8)
    return { erro: "A senha precisa ter pelo menos 8 caracteres." };
  const senhaHash = await gerarHashSenha(novaSenha);
  await prisma.unidade.update({
    where: { id: unidadeId },
    data: { senhaHash, senhaTemporaria: true },
  });
  revalidatePath("/admin/unidades");
  return {};
}

// ---------------------------------------------------------------------------
// Setores técnicos
// ---------------------------------------------------------------------------

async function dadosAcessoVinculavel(formData: FormData) {
  const vinculado = formData.get("vinculado") === "on";
  if (vinculado) {
    const unidadeId = String(formData.get("unidadeId") ?? "");
    if (!unidadeId)
      throw new Error("Selecione a unidade demandante a vincular.");
    return {
      vinculado: true as const,
      unidadeId,
      email: null,
      senhaHash: null,
    };
  }
  const email = String(formData.get("email") ?? "")
    .trim()
    .toLowerCase();
  const senhaInicial = String(formData.get("senhaInicial") ?? "");
  if (!email || !senhaInicial)
    throw new Error(
      "Preencha email e senha inicial (ou marque o vínculo com uma unidade).",
    );
  if (!email.endsWith("@uern.br"))
    throw new Error("O email precisa ser do domínio @uern.br.");
  const senhaHash = await gerarHashSenha(senhaInicial);
  return { vinculado: false as const, unidadeId: null, email, senhaHash };
}

export async function criarSetorTecnicoAction(formData: FormData): Promise<ResultadoAcao> {
  await exigirAdmin();
  const nome = String(formData.get("nome") ?? "").trim();
  if (!nome) return { erro: "Informe o nome do setor técnico." };
  try {
    const acesso = await dadosAcessoVinculavel(formData);
    await prisma.setorTecnico.create({
      data: { nome, ...acesso, senhaTemporaria: true },
    });
  } catch (err) {
    return { erro: err instanceof Error ? err.message : "Erro ao criar setor técnico." };
  }

  revalidatePath("/admin/setores-tecnicos");
  revalidatePath("/admin/categorias");
  revalidatePath("/admin/encaminhamento");
  return {};
}

export async function adicionarSetorTecnicoDaUnidadeAction(
  formData: FormData,
): Promise<ResultadoAcao> {
  await exigirAdmin();
  const unidadeId = String(formData.get("unidadeId") ?? "").trim();
  if (!unidadeId) return { erro: "Selecione a unidade/setor da UERN." };

  const unidade = await prisma.unidade.findUnique({
    where: { id: unidadeId },
  });
  if (!unidade) return { erro: "Unidade demandante não encontrada." };

  const existente = await prisma.setorTecnico.findFirst({
    where: { unidadeId: unidade.id },
  });

  if (existente) {
    if (existente.ativo) {
      return { erro: `A unidade "${unidade.nome}" já está cadastrada e ativa como Setor Técnico.` };
    }
    await prisma.setorTecnico.update({
      where: { id: existente.id },
      data: {
        ativo: true,
        nome: unidade.nome,
        vinculado: true,
      },
    });
  } else {
    // Verifica se há setor existente pelo mesmo nome
    const mesmoNome = await prisma.setorTecnico.findFirst({
      where: { nome: { equals: unidade.nome, mode: "insensitive" } },
    });
    if (mesmoNome) {
      await prisma.setorTecnico.update({
        where: { id: mesmoNome.id },
        data: {
          ativo: true,
          vinculado: true,
          unidadeId: unidade.id,
        },
      });
    } else {
      await prisma.setorTecnico.create({
        data: {
          nome: unidade.nome,
          vinculado: true,
          unidadeId: unidade.id,
          email: null,
          senhaHash: null,
          ativo: true,
          senhaTemporaria: false,
        },
      });
    }
  }

  revalidatePath("/admin/setores-tecnicos");
  revalidatePath("/admin/categorias");
  revalidatePath("/admin/encaminhamento");
  revalidatePath("/admin/unidades");
  revalidatePath("/etp-riscos");
  return {};
}

export async function alternarStatusSetorTecnicoAction(
  setorTecnicoId: string,
  ativo: boolean,
): Promise<ResultadoAcao> {
  await exigirAdmin();
  await prisma.setorTecnico.update({
    where: { id: setorTecnicoId },
    data: { ativo },
  });
  revalidatePath("/admin/setores-tecnicos");
  revalidatePath("/admin/categorias");
  revalidatePath("/admin/encaminhamento");
  revalidatePath("/admin/unidades");
  revalidatePath("/etp-riscos");
  return {};
}

export async function excluirSetorTecnicoAction(
  setorTecnicoId: string,
): Promise<ResultadoAcao> {
  await exigirAdmin();
  const setor = await prisma.setorTecnico.findUnique({
    where: { id: setorTecnicoId },
  });
  if (!setor) return { erro: "Setor técnico não encontrado." };

  const [consolidacoes, itensTecnicos] = await Promise.all([
    prisma.consolidacaoTecnica.count({ where: { setorTecnicoId } }),
    prisma.itemTecnico.count({ where: { criadoPorId: setorTecnicoId } }),
  ]);

  if (consolidacoes + itensTecnicos > 0) {
    await prisma.setorTecnico.update({
      where: { id: setorTecnicoId },
      data: { ativo: false },
    });
  } else {
    await prisma.$transaction([
      prisma.categoria.updateMany({
        where: { setorTecnicoId },
        data: { setorTecnicoId: null },
      }),
      prisma.dfd.updateMany({
        where: { setorTecnicoDestinoId: setorTecnicoId, statusEncaminhamento: "PENDENTE_DISTRIBUICAO" },
        data: { setorTecnicoDestinoId: null },
      }),
      prisma.setorTecnico.delete({ where: { id: setorTecnicoId } }),
    ]);
  }

  revalidatePath("/admin/setores-tecnicos");
  revalidatePath("/admin/categorias");
  revalidatePath("/admin/encaminhamento");
  revalidatePath("/admin/unidades");
  revalidatePath("/etp-riscos");
  return {};
}

export async function redefinirSenhaSetorTecnicoAction(
  setorTecnicoId: string,
  formData: FormData,
) {
  await exigirAdmin();
  const setor = await prisma.setorTecnico.findUniqueOrThrow({
    where: { id: setorTecnicoId },
  });
  if (setor.vinculado) {
    throw new Error(
      "Este acesso é vinculado a uma unidade — redefina a senha da unidade demandante.",
    );
  }
  const novaSenha = String(formData.get("novaSenha") ?? "");
  if (novaSenha.length < 8)
    throw new Error("A senha precisa ter pelo menos 8 caracteres.");
  const senhaHash = await gerarHashSenha(novaSenha);
  await prisma.setorTecnico.update({
    where: { id: setorTecnicoId },
    data: { senhaHash, senhaTemporaria: true },
  });
  revalidatePath("/admin/setores-tecnicos");
}

export async function atribuirSetorTecnicoCategoriaAction(
  categoriaId: string,
  setorTecnicoId: string | null,
) {
  await exigirAdmin();
  await prisma.categoria.update({
    where: { id: categoriaId },
    data: { setorTecnicoId },
  });
  revalidatePath("/admin/categorias");
}

// ---------------------------------------------------------------------------
// Unidade de Licitações e Contratos
// ---------------------------------------------------------------------------

export async function criarLicitacoesAction(formData: FormData) {
  await exigirAdmin();
  const nome = String(formData.get("nome") ?? "").trim();
  if (!nome) throw new Error("Informe o nome da unidade.");
  const acesso = await dadosAcessoVinculavel(formData);

  await prisma.licitacoes.create({
    data: { nome, ...acesso, senhaTemporaria: true },
  });

  revalidatePath("/admin/licitacoes");
}

export async function excluirLicitacoesAction(licitacoesId: string) {
  await exigirAdmin();
  await prisma.licitacoes.delete({ where: { id: licitacoesId } });
  revalidatePath("/admin/licitacoes");
}

export async function redefinirSenhaLicitacoesAction(
  licitacoesId: string,
  formData: FormData,
) {
  await exigirAdmin();
  const lic = await prisma.licitacoes.findUniqueOrThrow({
    where: { id: licitacoesId },
  });
  if (lic.vinculado) {
    throw new Error(
      "Este acesso é vinculado a uma unidade — redefina a senha da unidade demandante.",
    );
  }
  const novaSenha = String(formData.get("novaSenha") ?? "");
  if (novaSenha.length < 8)
    throw new Error("A senha precisa ter pelo menos 8 caracteres.");
  const senhaHash = await gerarHashSenha(novaSenha);
  await prisma.licitacoes.update({
    where: { id: licitacoesId },
    data: { senhaHash, senhaTemporaria: true },
  });
  revalidatePath("/admin/licitacoes");
}

// ---------------------------------------------------------------------------
// Subsetores vinculados a Licitações: Pesquisa de Preços, Planejamento,
// Agente de Contratação — mesmo esquema de vínculo do SetorTecnico/
// Licitacoes, mas ligados a um login de Licitações em vez de uma unidade, e
// representando um servidor responsável (nome/matrícula/função).
// ---------------------------------------------------------------------------

async function dadosAcessoVinculadoLicitacoes(formData: FormData) {
  const vinculado = formData.get("vinculado") === "on";
  if (vinculado) {
    const licitacoesId = String(formData.get("licitacoesId") ?? "");
    if (!licitacoesId) throw new Error("Selecione o login de Licitações a vincular.");
    return { vinculado: true as const, licitacoesId, email: null, senhaHash: null };
  }
  const email = String(formData.get("email") ?? "")
    .trim()
    .toLowerCase();
  const senhaInicial = String(formData.get("senhaInicial") ?? "");
  if (!email || !senhaInicial)
    throw new Error("Preencha email e senha inicial (ou marque o vínculo com um login de Licitações).");
  if (!email.endsWith("@uern.br")) throw new Error("O email precisa ser do domínio @uern.br.");
  const senhaHash = await gerarHashSenha(senhaInicial);
  return { vinculado: false as const, licitacoesId: null, email, senhaHash };
}

function dadosServidorAcesso(formData: FormData) {
  const nome = String(formData.get("nome") ?? "").trim();
  const matricula = String(formData.get("matricula") ?? "").trim();
  const funcao = String(formData.get("funcao") ?? "").trim();
  if (!nome || !matricula || !funcao) throw new Error("Informe nome, matrícula e função do servidor.");
  return { nome, matricula, funcao };
}

export async function criarPesquisaPrecosAction(formData: FormData) {
  await exigirAdmin();
  const servidor = dadosServidorAcesso(formData);
  const acesso = await dadosAcessoVinculadoLicitacoes(formData);
  await prisma.pesquisaPrecos.create({ data: { ...servidor, ...acesso, senhaTemporaria: true } });
  revalidatePath("/admin/pesquisa-precos");
}

export async function excluirPesquisaPrecosAction(pesquisaPrecosId: string) {
  await exigirAdmin();
  await prisma.pesquisaPrecos.delete({ where: { id: pesquisaPrecosId } });
  revalidatePath("/admin/pesquisa-precos");
}

export async function redefinirSenhaPesquisaPrecosAction(pesquisaPrecosId: string, formData: FormData) {
  await exigirAdmin();
  const pp = await prisma.pesquisaPrecos.findUniqueOrThrow({ where: { id: pesquisaPrecosId } });
  if (pp.vinculado) {
    throw new Error("Este acesso é vinculado a um login de Licitações — redefina a senha por lá.");
  }
  const novaSenha = String(formData.get("novaSenha") ?? "");
  if (novaSenha.length < 8) throw new Error("A senha precisa ter pelo menos 8 caracteres.");
  const senhaHash = await gerarHashSenha(novaSenha);
  await prisma.pesquisaPrecos.update({ where: { id: pesquisaPrecosId }, data: { senhaHash, senhaTemporaria: true } });
  revalidatePath("/admin/pesquisa-precos");
}

export async function criarPlanejamentoAction(formData: FormData) {
  await exigirAdmin();
  const servidor = dadosServidorAcesso(formData);
  const acesso = await dadosAcessoVinculadoLicitacoes(formData);
  await prisma.planejamento.create({ data: { ...servidor, ...acesso, senhaTemporaria: true } });
  revalidatePath("/admin/planejamento");
}

export async function excluirPlanejamentoAction(planejamentoId: string) {
  await exigirAdmin();
  await prisma.planejamento.delete({ where: { id: planejamentoId } });
  revalidatePath("/admin/planejamento");
}

export async function redefinirSenhaPlanejamentoAction(planejamentoId: string, formData: FormData) {
  await exigirAdmin();
  const pl = await prisma.planejamento.findUniqueOrThrow({ where: { id: planejamentoId } });
  if (pl.vinculado) {
    throw new Error("Este acesso é vinculado a um login de Licitações — redefina a senha por lá.");
  }
  const novaSenha = String(formData.get("novaSenha") ?? "");
  if (novaSenha.length < 8) throw new Error("A senha precisa ter pelo menos 8 caracteres.");
  const senhaHash = await gerarHashSenha(novaSenha);
  await prisma.planejamento.update({ where: { id: planejamentoId }, data: { senhaHash, senhaTemporaria: true } });
  revalidatePath("/admin/planejamento");
}

export async function criarAgenteContratacaoAction(formData: FormData) {
  await exigirAdmin();
  const servidor = dadosServidorAcesso(formData);
  const acesso = await dadosAcessoVinculadoLicitacoes(formData);
  await prisma.agenteContratacao.create({ data: { ...servidor, ...acesso, senhaTemporaria: true } });
  revalidatePath("/admin/agentes-contratacao");
}

export async function excluirAgenteContratacaoAction(agenteContratacaoId: string) {
  await exigirAdmin();
  await prisma.agenteContratacao.delete({ where: { id: agenteContratacaoId } });
  revalidatePath("/admin/agentes-contratacao");
}

export async function redefinirSenhaAgenteContratacaoAction(agenteContratacaoId: string, formData: FormData) {
  await exigirAdmin();
  const ac = await prisma.agenteContratacao.findUniqueOrThrow({ where: { id: agenteContratacaoId } });
  if (ac.vinculado) {
    throw new Error("Este acesso é vinculado a um login de Licitações — redefina a senha por lá.");
  }
  const novaSenha = String(formData.get("novaSenha") ?? "");
  if (novaSenha.length < 8) throw new Error("A senha precisa ter pelo menos 8 caracteres.");
  const senhaHash = await gerarHashSenha(novaSenha);
  await prisma.agenteContratacao.update({
    where: { id: agenteContratacaoId },
    data: { senhaHash, senhaTemporaria: true },
  });
  revalidatePath("/admin/agentes-contratacao");
}

// ---------------------------------------------------------------------------
// Código PCA (PNCP) por consolidação e por categoria
// ---------------------------------------------------------------------------

export async function salvarCodigoPcaAction(
  consolidacaoId: string,
  codigo: string,
) {
  await exigirAdmin();
  const limpo = codigo.trim() || null;
  const listaCodigos = normalizarListaCodigosPncp(limpo);
  const cons = await prisma.consolidacaoTecnica.update({
    where: { id: consolidacaoId },
    data: {
      codigoPca: limpo,
      codigosPncp: listaCodigos,
    },
    include: {
      categoria: { select: { id: true, tipo: true, consolidarPorObjeto: true } },
    },
  });
  if (cons.categoria.tipo === "MATERIAL" || !cons.categoria.consolidarPorObjeto) {
    await prisma.itemDfd.updateMany({
      where: { consolidacaoTecnicaId: consolidacaoId },
      data: { codigoPncpReferencia: limpo },
    });
  }
  if (limpo) {
    await prisma.categoria.update({
      where: { id: cons.categoriaId },
      data: { codigoPcaPadrao: limpo },
    });
  }
  revalidatePath("/admin/pca");
  revalidatePath("/admin/encaminhamento");
  revalidatePath("/etp-riscos");
  revalidatePath("/admin/categorias");
  revalidatePath(`/consolidacao/${cons.categoriaId}`);
}

export async function salvarCodigoPcaCategoriaAction(
  categoriaId: string,
  codigo: string,
) {
  await exigirAdmin();
  const limpo = codigo.trim() || null;
  const listaCodigos = normalizarListaCodigosPncp(limpo);
  await prisma.categoria.update({
    where: { id: categoriaId },
    data: { codigoPcaPadrao: limpo },
  });
  // Sincroniza consolidações abertas desta categoria que ainda estavam sem código
  if (limpo) {
    await prisma.consolidacaoTecnica.updateMany({
      where: { categoriaId, OR: [{ codigoPca: null }, { codigoPca: "" }] },
      data: { codigoPca: limpo, codigosPncp: listaCodigos },
    });
  }
  revalidatePath("/admin/pca");
  revalidatePath("/admin/encaminhamento");
  revalidatePath("/etp-riscos");
  revalidatePath("/admin/categorias");
  revalidatePath(`/consolidacao/${categoriaId}`);
}

export async function salvarCodigoPncpLinhaCompiladaAction(opts: {
  itensDfdIds: string[];
  categoriaIdPrincipal: string;
  ehAgrupadoPorCategoria: boolean;
  codigo: string;
}) {
  await exigirAdmin();
  const limpo = opts.codigo.trim() || null;
  const listaCodigos = normalizarListaCodigosPncp(limpo);

  if (opts.itensDfdIds.length > 0) {
    await prisma.itemDfd.updateMany({
      where: { id: { in: opts.itensDfdIds } },
      data: { codigoPncpReferencia: limpo },
    });

    const itensComConsolidacao = await prisma.itemDfd.findMany({
      where: {
        id: { in: opts.itensDfdIds },
        consolidacaoTecnicaId: { not: null },
      },
      select: { consolidacaoTecnicaId: true },
    });
    const consIds = [
      ...new Set(
        itensComConsolidacao
          .map((i) => i.consolidacaoTecnicaId)
          .filter((x): x is string => !!x),
      ),
    ];
    if (consIds.length > 0) {
      await prisma.consolidacaoTecnica.updateMany({
        where: { id: { in: consIds } },
        data: {
          codigoPca: limpo,
          codigosPncp: listaCodigos,
        },
      });
    }
  }

  if (opts.ehAgrupadoPorCategoria && opts.categoriaIdPrincipal) {
    await prisma.categoria.update({
      where: { id: opts.categoriaIdPrincipal },
      data: { codigoPcaPadrao: limpo },
    });
  }

  revalidatePath("/admin/pca");
  revalidatePath("/admin/encaminhamento");
  revalidatePath("/etp-riscos");
  if (opts.categoriaIdPrincipal) {
    revalidatePath(`/consolidacao/${opts.categoriaIdPrincipal}`);
  }
}

export async function aprovarTodosDfdsPendentesPcaAction(ano: number) {
  await exigirAdmin();
  const res = await prisma.dfd.updateMany({
    where: { ano, status: "AGUARDANDO_APROVACAO" },
    data: {
      status: "APROVADO",
      aprovadoEm: new Date(),
      reprovadoEm: null,
      motivoReprovacao: null,
    },
  });
  revalidatePath("/admin/pca");
  revalidatePath("/admin/demandas");
  revalidatePath("/");
  return { aprovados: res.count };
}

export async function salvarConsolidarPorObjetoAction(
  categoriaId: string,
  consolidarPorObjeto: boolean,
) {
  await exigirAdmin();
  await prisma.categoria.update({
    where: { id: categoriaId },
    data: { consolidarPorObjeto },
  });
  revalidatePath("/admin/categorias");
}

// ---------------------------------------------------------------------------
// Liberação de Cota Geral para unidades elegíveis à Cota OP
// ---------------------------------------------------------------------------

export async function salvarLiberadaCotaGeralOPAction(
  categoriaId: string,
  liberada: boolean,
) {
  await exigirAdmin();
  await prisma.categoria.update({
    where: { id: categoriaId },
    data: { liberadaCotaGeralParaOP: liberada },
  });
  revalidatePath("/admin/categorias");
}

export async function salvarLiberadoCotaGeralOPAction(
  itemId: string,
  liberado: boolean,
) {
  await exigirAdmin();
  await prisma.itemCatalogo.update({
    where: { id: itemId },
    data: { liberadoCotaGeralParaOP: liberado },
  });
  revalidatePath("/admin/catalogo");
}

// ---------------------------------------------------------------------------
// PCA
// ---------------------------------------------------------------------------

export async function criarOuAtualizarPcaAction(formData: FormData) {
  const sessao = await exigirAdmin();
  const ano = Number(formData.get("ano"));
  const cotaGeral = Number(formData.get("cotaGeral") ?? 0);
  const cotaOP = Number(formData.get("cotaOP") ?? 0);
  const dataAbertura = String(formData.get("dataAbertura") ?? "");
  const dataFechamento = String(formData.get("dataFechamento") ?? "");
  const gerarRecorrentesPresent = formData.get("gerarRecorrentes__present") === "1";
  const gerarRecorrentesRaw = formData.get("gerarRecorrentes");
  const deveGerarRecorrentes = gerarRecorrentesPresent
    ? gerarRecorrentesRaw === "on" ||
      gerarRecorrentesRaw === "true" ||
      gerarRecorrentesRaw === "1"
    : gerarRecorrentesRaw === null ||
      gerarRecorrentesRaw === "on" ||
      gerarRecorrentesRaw === "true" ||
      gerarRecorrentesRaw === "1";

  if (!ano || !dataAbertura || !dataFechamento) {
    throw new Error("Preencha ano, data de abertura e data de fechamento.");
  }
  if (cotaOP > cotaGeral) {
    throw new Error("A cota OP não pode ser maior que a cota geral do PCA.");
  }

  const pcaExistente = await prisma.pca.findUnique({
    where: { ano },
    select: { ano: true },
  });

  await prisma.pca.upsert({
    where: { ano },
    update: {
      cotaGeral,
      cotaOP,
      dataAbertura: new Date(dataAbertura),
      dataFechamento: new Date(dataFechamento),
    },
    create: {
      ano,
      cotaGeral,
      cotaOP,
      dataAbertura: new Date(dataAbertura),
      dataFechamento: new Date(dataFechamento),
    },
  });

  // Só gera rascunhos recorrentes automaticamente ao criar um NOVO PCA a partir de 2028
  if (!pcaExistente && ano >= ANO_MINIMO_GERACAO_RECORRENTES && deveGerarRecorrentes) {
    await gerarRascunhosRecorrentesParaPca(ano, sessao.id);
  }

  revalidatePath("/admin/pca");
  revalidatePath("/admin/recorrentes");
}

/**
 * Ativa este PCA para seleção por unidades e setores técnicos. Diferente do
 * legado de PCA único, mais de um PCA pode ficar ativo ao mesmo tempo — é o
 * caso comum de o PCA do ano corrente ainda estar em execução quando o do
 * ano seguinte já é aberto para coleta. Quando isso acontece, cada unidade
 * escolhe em qual está atuando (ver lib/pca-contexto.ts).
 */
export async function ativarPcaAction(ano: number) {
  await exigirAdmin();
  await prisma.pca.update({ where: { ano }, data: { ativo: true } });
  revalidatePath("/admin/pca");
}

/** Retira este PCA da lista de seleção — não afeta os DFDs já lançados nele. */
export async function desativarPcaAction(ano: number) {
  await exigirAdmin();
  await prisma.pca.update({ where: { ano }, data: { ativo: false } });
  revalidatePath("/admin/pca");
}

export async function toggleAberturaExtraAction(ano: number, ligado: boolean) {
  await exigirAdmin();
  await prisma.pca.update({
    where: { ano },
    data: { aberturaExtraGeral: ligado },
  });
  revalidatePath("/admin/pca");
}

export async function toggleConcluidoAction(ano: number, concluido: boolean) {
  await exigirAdmin();

  if (concluido) {
    // 1. Verifica se ainda existem DFDs aguardando aprovação da PROAD neste PCA
    const dfdsPendentesAprovacao = await prisma.dfd.count({
      where: { ano, status: "AGUARDANDO_APROVACAO" },
    });
    if (dfdsPendentesAprovacao > 0) {
      throw new Error(
        `Ainda existem ${dfdsPendentesAprovacao} DFD(s) primário(s) aguardando aprovação da PROAD no PCA ${ano}. Aprove ou reprove todos os DFDs antes de concluir o PCA.`,
      );
    }

    // 2. Verifica todas as linhas compiladas do PCA neste ano (exceto Fluxo Contínuo / Fora do PCA)
    const itensDoAno = await prisma.itemDfd.findMany({
      where: {
        excluidoTecnicamente: false,
        dfd: { ano, status: "APROVADO" },
        categoria: { fluxoContinuo: false, ignoraPCA: false },
      },
      include: {
        categoria: { include: { setorTecnico: { select: { nome: true } } } },
        dfd: { include: { unidade: { select: { nome: true } } } },
        consolidacaoTecnica: true,
      },
    });

    if (itensDoAno.length === 0) {
      throw new Error(
        "Nenhuma demanda de contratação aprovada vinculada a este PCA ainda — aprove os DFDs antes de concluir o PCA.",
      );
    }

    const linhasCompiladas = compilarLinhasPcaAno(
      itensDoAno.map((it) => ({
        id: it.id,
        dfdId: it.dfdId,
        dfdDescricaoSumaria: it.dfd.descricaoSumaria,
        dfdIdSeiOrigem: it.idSeiDfdOrigem ?? it.dfd.idSeiDfdOrigem,
        dfdProcessoSeiOrigem: it.processoSeiOrigem ?? it.dfd.processoSeiOrigem,
        dfdTipoDemanda: it.dfd.tipoDemanda,
        dfdStatus: it.dfd.status,
        unidadeNome: it.dfd.unidade.nome,
        categoriaId: it.categoriaId,
        categoriaNome: it.categoria.nome,
        categoriaTipo: it.categoria.tipo,
        categoriaClassificacaoRubrica: it.categoria.classificacaoRubrica,
        categoriaConsolidarPorObjeto: it.categoria.consolidarPorObjeto,
        categoriaCodigoPcaPadrao: it.categoria.codigoPcaPadrao,
        setorTecnicoId: it.categoria.setorTecnicoId,
        setorTecnicoNome: it.categoria.setorTecnico?.nome ?? "Sem setor vinculado",
        enquadramento: it.enquadramento,
        valorTotal: Number(it.valorTotal),
        codigoPncpReferencia: it.codigoPncpReferencia,
        consolidacaoCodigoPca: it.consolidacaoTecnica?.codigoPca ?? null,
      })),
    );

    const linhasSemPncp = linhasCompiladas.filter((l) => !l.codigoPncp?.trim());
    if (linhasSemPncp.length > 0) {
      const lista = linhasSemPncp.map((l) => l.objetoOuGrupoNome);
      throw new Error(
        `O PCA ${ano} só pode ser concluído e seguir para as demais fases (Setores Técnicos, DFD Consolidado, ETP, Mapa de Riscos e IMR) depois que TODOS os IDs do PNCP estiverem devidamente lançados na compilação do PCA. Faltam ${lista.length} linha(s) compilada(s) sem ID do PNCP: ${lista.slice(0, 6).join(", ")}${lista.length > 6 ? ` e mais ${lista.length - 6}...` : "."}`,
      );
    }
  }

  await prisma.pca.update({
    where: { ano },
    data: { concluido, concluidoEm: concluido ? new Date() : null },
  });
  revalidatePath("/admin/pca");
  revalidatePath("/consolidacao");
  revalidatePath("/");
}

export async function adicionarExcecaoPcaAction(formData: FormData) {
  await exigirAdmin();
  const ano = Number(formData.get("ano"));
  const unidadeId = String(formData.get("unidadeId") ?? "");
  if (!ano || !unidadeId) throw new Error("Selecione o PCA e a unidade.");
  await prisma.pcaExcecao.upsert({
    where: { pcaAno_unidadeId: { pcaAno: ano, unidadeId } },
    update: {},
    create: { pcaAno: ano, unidadeId },
  });
  revalidatePath("/admin/pca");
}

export async function removerExcecaoPcaAction(id: string) {
  await exigirAdmin();
  await prisma.pcaExcecao.delete({ where: { id } });
  revalidatePath("/admin/pca");
}

// ---------------------------------------------------------------------------
// Categorias e catálogo
// ---------------------------------------------------------------------------

/**
 * tipoBemPadrao só existe para decidir, de antemão, o roteamento de execução/
 * entrega (Patrimônio x Almoxarifado — ver lib/entrega.ts) de categorias de
 * material sem catálogo: sem um ItemCatalogo pra carregar seu próprio
 * tipoBem, a categoria precisa fixar isso. Fora desse caso o campo é
 * irrelevante e sempre gravado como null.
 */
function lerTipoBemPadrao(
  formData: FormData,
  tipo: "MATERIAL" | "SERVICO",
  semItem: boolean,
): { erro: string } | { tipoBemPadrao: "CONSUMO" | "PERMANENTE" | null } {
  if (tipo !== "MATERIAL" || !semItem) return { tipoBemPadrao: null };
  const tipoBemPadrao = String(formData.get("tipoBemPadrao") ?? "") as
    | "CONSUMO"
    | "PERMANENTE"
    | "";
  if (!tipoBemPadrao) {
    return {
      erro: "Categorias de material sem catálogo precisam indicar se são bem permanente ou de consumo.",
    };
  }
  return { tipoBemPadrao };
}

export async function criarCategoriaAction(
  formData: FormData,
): Promise<ResultadoAcao> {
  await exigirAdmin();
  const nome = String(formData.get("nome") ?? "").trim();
  const tipo = (String(formData.get("tipo") ?? "") || "MATERIAL") as
    | "MATERIAL"
    | "SERVICO";
  const semItem = formData.get("semItem") === "on";
  const modoServico = (String(formData.get("modoServico") ?? "") ||
    "OBJETO") as "OBJETO" | "VALOR" | "ITENS";
  const classificacaoRubrica =
    String(formData.get("classificacaoRubrica") ?? "").trim() || null;

  if (!nome) return { erro: "Informe o nome da categoria." };
  const resultadoTipoBem = lerTipoBemPadrao(formData, tipo, semItem);
  if ("erro" in resultadoTipoBem) return { erro: resultadoTipoBem.erro };
  const { tipoBemPadrao } = resultadoTipoBem;

  // fluxoContinuo/dependeContrato/saldoAnualGlobal/ignoraPCA só fazem sentido
  // quando a categoria tem valor livre (material sem catálogo, ou serviço em
  // modo diferente de "objeto") — igual ao sistema original, que nem exibe
  // esses campos fora desse caso e sempre grava os valores-padrão abaixo.
  const precisaExtras =
    semItem || (tipo === "SERVICO" && modoServico !== "OBJETO");
  const fluxoContinuo = precisaExtras && formData.get("fluxoContinuo") === "on";
  const dependeContrato = precisaExtras
    ? formData.get("dependeContrato") === "on"
    : true;
  const ignoraPCA = precisaExtras && formData.get("ignoraPCA") === "on";
  const saldoAnualGlobalRaw = precisaExtras
    ? String(formData.get("saldoAnualGlobal") ?? "").trim()
    : "";
  const saldoAnualGlobal = saldoAnualGlobalRaw
    ? Number(saldoAnualGlobalRaw)
    : null;

  try {
    await prisma.categoria.create({
      data: {
        nome,
        tipo,
        semItem,
        modoServico,
        fluxoContinuo,
        dependeContrato,
        ignoraPCA,
        saldoAnualGlobal,
        classificacaoRubrica,
        tipoBemPadrao,
      },
    });
  } catch (erro) {
    if (
      erro instanceof Prisma.PrismaClientKnownRequestError &&
      erro.code === "P2002"
    ) {
      return { erro: "Já existe uma categoria cadastrada com este nome." };
    }
    throw erro;
  }

  revalidatePath("/admin/categorias");
  return {};
}

/**
 * Edição completa do cadastro de uma categoria (tipo, modo, flags, teto
 * anual, rubrica e tipo de bem padrão) — nome/mesclagem continua sendo só
 * via renomearOuMesclarCategoriaAction, que tem semântica própria. Só vale
 * daqui pra frente: DFDs e itens de catálogo já lançados guardam seus
 * próprios valores (nome, valor, tipoBem) e não são recalculados.
 */
export async function atualizarCategoriaAction(
  categoriaId: string,
  formData: FormData,
): Promise<ResultadoAcao> {
  await exigirAdmin();
  const categoriaExistente = await prisma.categoria.findUniqueOrThrow({
    where: { id: categoriaId },
  });

  const tipo = (String(formData.get("tipo") ?? "") || "MATERIAL") as
    | "MATERIAL"
    | "SERVICO";
  const semItem = formData.get("semItem") === "on";
  const modoServico = (String(formData.get("modoServico") ?? "") ||
    "OBJETO") as "OBJETO" | "VALOR" | "ITENS";
  const classificacaoRubrica =
    String(formData.get("classificacaoRubrica") ?? "").trim() || null;
  const resultadoTipoBem = lerTipoBemPadrao(formData, tipo, semItem);
  if ("erro" in resultadoTipoBem) return { erro: resultadoTipoBem.erro };
  const { tipoBemPadrao } = resultadoTipoBem;

  if (semItem && !categoriaExistente.semItem) {
    const temCatalogo = await prisma.itemCatalogo.count({
      where: { categoriaId },
    });
    if (temCatalogo > 0) {
      return {
        erro: 'Esta categoria tem itens de catálogo cadastrados; exclua-os antes de torná-la "sem catálogo".',
      };
    }
  }

  const precisaExtras =
    semItem || (tipo === "SERVICO" && modoServico !== "OBJETO");
  const fluxoContinuo = precisaExtras && formData.get("fluxoContinuo") === "on";
  const dependeContrato = precisaExtras
    ? formData.get("dependeContrato") === "on"
    : true;
  const ignoraPCA = precisaExtras && formData.get("ignoraPCA") === "on";
  const saldoAnualGlobalRaw = precisaExtras
    ? String(formData.get("saldoAnualGlobal") ?? "").trim()
    : "";
  const saldoAnualGlobal = saldoAnualGlobalRaw
    ? Number(saldoAnualGlobalRaw)
    : null;

  await prisma.categoria.update({
    where: { id: categoriaId },
    data: {
      tipo,
      semItem,
      modoServico,
      fluxoContinuo,
      dependeContrato,
      ignoraPCA,
      saldoAnualGlobal,
      classificacaoRubrica,
      tipoBemPadrao,
    },
  });

  revalidatePath("/admin/categorias");
  return {};
}

/**
 * Renomeia uma categoria; se o novo nome já pertencer a outra categoria,
 * mescla as duas (todo item de catálogo, item de DFD, item técnico e
 * consolidação da categoria atual passa a apontar para a categoria de
 * destino, e a categoria atual é removida) — equivalente ao
 * renomearCategoriaEmTudo do sistema original, adaptado ao esquema
 * relacional (aqui tudo referencia o id da categoria, não o nome, então
 * o "recadastro em cascata" do legado não é necessário).
 */
export async function renomearOuMesclarCategoriaAction(
  categoriaId: string,
  formData: FormData,
): Promise<ResultadoAcao> {
  await exigirAdmin();
  const novoNome = String(formData.get("novoNome") ?? "").trim();
  if (!novoNome) return { erro: "Informe o novo nome da categoria." };

  const existente = await prisma.categoria.findUnique({
    where: { nome: novoNome },
  });

  if (!existente || existente.id === categoriaId) {
    await prisma.categoria.update({
      where: { id: categoriaId },
      data: { nome: novoNome },
    });
    revalidatePath("/admin/categorias");
    return {};
  }

  try {
    await prisma.$transaction([
      prisma.itemCatalogo.updateMany({
        where: { categoriaId },
        data: { categoriaId: existente.id },
      }),
      prisma.itemDfd.updateMany({
        where: { categoriaId },
        data: { categoriaId: existente.id },
      }),
      prisma.itemTecnico.updateMany({
        where: { categoriaId },
        data: { categoriaId: existente.id },
      }),
      prisma.consolidacaoTecnica.updateMany({
        where: { categoriaId },
        data: { categoriaId: existente.id },
      }),
      prisma.categoria.delete({ where: { id: categoriaId } }),
    ]);
  } catch (erro) {
    if (
      erro instanceof Prisma.PrismaClientKnownRequestError &&
      erro.code === "P2002"
    ) {
      return {
        erro:
          "Não é possível mesclar: há um item de catálogo com o mesmo nome nas duas categorias. " +
          "Renomeie ou exclua o item duplicado antes de mesclar.",
      };
    }
    throw erro;
  }
  revalidatePath("/admin/categorias");
  return {};
}

export async function definirRestricaoCategoriaAction(
  categoriaId: string,
  formData: FormData,
): Promise<ResultadoAcao> {
  await exigirAdmin();
  const modo = (String(formData.get("modo") ?? "") || "TODAS") as
    | "TODAS"
    | "SOMENTE"
    | "EXCETO";
  const unidadeIds = formData.getAll("unidadeId").map(String);
  await prisma.categoria.update({
    where: { id: categoriaId },
    data: {
      restricaoModo: modo,
      unidadesRestritas: {
        set: modo === "TODAS" ? [] : unidadeIds.map((id) => ({ id })),
      },
    },
  });
  revalidatePath("/admin/categorias");
  return {};
}

export async function definirRestricaoItemCatalogoAction(
  itemId: string,
  formData: FormData,
): Promise<ResultadoAcao> {
  await exigirAdmin();
  const modoRaw = String(formData.get("modo") ?? "HERDA");
  const modo =
    modoRaw === "HERDA" ? null : (modoRaw as "TODAS" | "SOMENTE" | "EXCETO");
  const unidadeIds = formData.getAll("unidadeId").map(String);
  await prisma.itemCatalogo.update({
    where: { id: itemId },
    data: {
      restricaoModo: modo,
      unidadesRestritas: {
        set:
          modo === "SOMENTE" || modo === "EXCETO"
            ? unidadeIds.map((id) => ({ id }))
            : [],
      },
    },
  });
  revalidatePath("/admin/catalogo");
  return {};
}

export async function excluirCategoriaAction(
  categoriaId: string,
): Promise<ResultadoAcao> {
  await exigirAdmin();
  const emUso = await prisma.itemDfd.count({ where: { categoriaId } });
  if (emUso > 0) {
    return {
      erro: "Esta categoria está em uso em algum DFD e não pode ser excluída.",
    };
  }
  await prisma.categoria.delete({ where: { id: categoriaId } });
  revalidatePath("/admin/categorias");
  return {};
}

export async function criarItemCatalogoAction(
  formData: FormData,
): Promise<ResultadoAcao> {
  await exigirAdmin();
  const categoriaId = String(formData.get("categoriaId") ?? "");
  const item = String(formData.get("item") ?? "").trim();
  const descricaoTecnica = String(formData.get("descricaoTecnica") ?? "").trim() || null;
  const valor = Number(formData.get("valor") ?? 0);
  const tipoBem = (String(formData.get("tipoBem") ?? "") || "PERMANENTE") as
    | "CONSUMO"
    | "PERMANENTE";

  if (!categoriaId || !item || !(valor > 0)) {
    return {
      erro: "Preencha categoria, nome do item e um valor maior que zero.",
    };
  }

  try {
    await prisma.itemCatalogo.create({
      data: { categoriaId, item, descricaoTecnica, valor, tipoBem },
    });
  } catch (erro) {
    if (
      erro instanceof Prisma.PrismaClientKnownRequestError &&
      erro.code === "P2002"
    ) {
      return { erro: "Já existe um item com este nome nesta categoria." };
    }
    throw erro;
  }
  revalidatePath("/admin/catalogo");
  return {};
}

async function executarMesclagemItensCatalogoInterno(
  origemId: string,
  destinoId: string,
  opcoes?: { atualizarValoresDfd?: boolean; justificativa?: string },
): Promise<ResultadoAcao> {
  if (!origemId || !destinoId || origemId === destinoId) {
    return { erro: "Selecione um item de destino diferente do item de origem." };
  }

  const [origem, destino] = await Promise.all([
    prisma.itemCatalogo.findUnique({ where: { id: origemId }, include: { categoria: true } }),
    prisma.itemCatalogo.findUnique({ where: { id: destinoId }, include: { categoria: true } }),
  ]);

  if (!origem || !destino) {
    return { erro: "Item de origem ou de destino não encontrado no catálogo." };
  }

  const itensDfdAfetados = await prisma.itemDfd.findMany({
    where: {
      categoriaId: origem.categoriaId,
      OR: [{ itemCatalogoNome: origem.item }, { itemNomeLivre: origem.item }],
    },
  });

  const itensTecAfetados = await prisma.itemTecnico.findMany({
    where: {
      categoriaId: origem.categoriaId,
      item: origem.item,
    },
  });

  const motivoPadrao = `Padronização/mesclagem de catálogo pela PROAD: item original "${origem.item}" unificado ao item padronizado "${destino.item}".`;
  const observacaoExtra = opcoes?.justificativa?.trim();
  const motivoFinal = observacaoExtra ? `${motivoPadrao} Motivo/Obs.: ${observacaoExtra}` : motivoPadrao;
  const agora = new Date();

  // Agrupa os registros de ItemDfd por payload idêntico para executar poucos
  // updateMany em lote dentro da transação (evitando timeout P2028 quando um
  // item do catálogo está lançado em dezenas/centenas de DFDs).
  const gruposDfd = new Map<
    string,
    {
      ids: string[];
      data: Prisma.ItemDfdUncheckedUpdateManyInput;
    }
  >();

  for (const idfd of itensDfdAfetados) {
    const nomeOriginal =
      idfd.itemSubstituidoNome ?? idfd.itemCatalogoNome ?? idfd.itemNomeLivre ?? origem.item;
    const valorUnitOriginal = idfd.itemSubstituidoValorUnit ?? idfd.valorUnit ?? origem.valor;
    const tipoBemOriginal = idfd.itemSubstituidoTipoBem ?? idfd.tipoBem ?? origem.tipoBem;
    const limparNomeLivre = idfd.itemNomeLivre === origem.item;

    const novoValorUnit = opcoes?.atualizarValoresDfd ? destino.valor : undefined;
    const novoValorTotal =
      opcoes?.atualizarValoresDfd && idfd.quantidade != null
        ? Number(destino.valor) * Number(idfd.quantidade)
        : undefined;

    const chave = [
      nomeOriginal,
      valorUnitOriginal != null ? String(valorUnitOriginal) : "",
      tipoBemOriginal ?? "",
      limparNomeLivre ? "1" : "0",
      novoValorUnit != null ? String(novoValorUnit) : "",
      novoValorTotal != null ? String(novoValorTotal) : "",
    ].join("|");

    const existente = gruposDfd.get(chave);
    if (existente) {
      existente.ids.push(idfd.id);
    } else {
      gruposDfd.set(chave, {
        ids: [idfd.id],
        data: {
          categoriaId: destino.categoriaId,
          itemCatalogoNome: destino.item,
          ...(limparNomeLivre ? { itemNomeLivre: null } : {}),
          tipoBem: destino.tipoBem,
          ...(novoValorUnit !== undefined ? { valorUnit: novoValorUnit } : {}),
          ...(novoValorTotal !== undefined ? { valorTotal: novoValorTotal } : {}),
          itemSubstituidoNome: nomeOriginal,
          itemSubstituidoValorUnit: valorUnitOriginal,
          itemSubstituidoTipoBem: tipoBemOriginal,
          substituicaoJustificativa: motivoFinal,
          substituicaoEm: agora,
        },
      });
    }
  }

  const gruposTec = new Map<
    string,
    {
      ids: string[];
      data: Prisma.ItemTecnicoUncheckedUpdateManyInput;
    }
  >();

  for (const itec of itensTecAfetados) {
    const nomeOriginal = itec.itemSubstituidoNome ?? itec.item;
    const valorUnitOriginal = itec.itemSubstituidoValorUnit ?? itec.valorUnit;
    const tipoBemOriginal = itec.itemSubstituidoTipoBem ?? itec.tipoBem;
    const chave = [
      nomeOriginal,
      valorUnitOriginal != null ? String(valorUnitOriginal) : "",
      tipoBemOriginal ?? "",
    ].join("|");

    const existente = gruposTec.get(chave);
    if (existente) {
      existente.ids.push(itec.id);
    } else {
      gruposTec.set(chave, {
        ids: [itec.id],
        data: {
          categoriaId: destino.categoriaId,
          item: destino.item,
          tipoBem: destino.tipoBem,
          itemSubstituidoNome: nomeOriginal,
          itemSubstituidoValorUnit: valorUnitOriginal,
          itemSubstituidoTipoBem: tipoBemOriginal,
          substituicaoJustificativa: motivoFinal,
          substituicaoEm: agora,
        },
      });
    }
  }

  try {
    await prisma.$transaction(
      async (tx) => {
        for (const grupo of gruposDfd.values()) {
          await tx.itemDfd.updateMany({
            where: { id: { in: grupo.ids } },
            data: grupo.data,
          });
        }

        // Se a mesclagem mudou a categoria de itens já consolidados, sincroniza origem e destino preservando atos técnicos
        if (origem.categoriaId !== destino.categoriaId) {
          for (const idfd of itensDfdAfetados) {
            if (idfd.consolidacaoTecnicaId) {
              // Restaura categoriaId anterior temporariamente para o motor executar a sincronização completa origem→destino
              await tx.itemDfd.update({
                where: { id: idfd.id },
                data: { categoriaId: origem.categoriaId },
              });
              await sincronizarMovimentacaoCategoriaItemTx(tx, {
                itemDfdId: idfd.id,
                novaCategoriaId: destino.categoriaId,
                justificativa: motivoFinal,
                autorNome: "PROAD (Catálogo)",
              });
            }
          }
        }

        for (const grupo of gruposTec.values()) {
          await tx.itemTecnico.updateMany({
            where: { id: { in: grupo.ids } },
            data: grupo.data,
          });
        }

        await tx.solicitacaoAutorizacaoCotaGeral.updateMany({
          where: { itemCatalogoId: origem.id },
          data: { itemCatalogoId: destino.id, categoriaId: destino.categoriaId },
        });

        if (origem.liberadoCotaGeralParaOP && !destino.liberadoCotaGeralParaOP) {
          await tx.itemCatalogo.update({
            where: { id: destino.id },
            data: { liberadoCotaGeralParaOP: true },
          });
        }

        await tx.itemCatalogo.delete({ where: { id: origem.id } });

        // Recompila ItemEtp das consolidações afetadas para refletir o item unificado/valor atualizado
        const consIdsAfetadas = new Set<string>(
          itensDfdAfetados
            .map((i) => i.consolidacaoTecnicaId)
            .filter((cid): cid is string => Boolean(cid)),
        );
        for (const cid of consIdsAfetadas) {
          await recompilarItensEtpPreservandoEspecificacoesTx(tx, cid);
        }
      },
      { maxWait: 15000, timeout: 30000 },
    );
  } catch (erro) {
    console.error("[executarMesclagemItensCatalogoInterno]", erro);
    return {
      erro: "Não foi possível concluir a mesclagem dos itens no banco de dados. Tente novamente em instantes.",
    };
  }

  revalidatePath("/admin/catalogo");
  revalidatePath("/admin/pca");
  revalidatePath("/admin/consolidacao");
  for (const dfdId of new Set(itensDfdAfetados.map((i) => i.dfdId))) {
    revalidatePath(`/dfd/${dfdId}`);
  }
  return {};
}

export async function mesclarItemCatalogoAction(
  origemId: string,
  formData: FormData,
): Promise<ResultadoAcao> {
  await exigirAdmin();
  const destinoId = String(formData.get("destinoId") ?? "").trim();
  const atualizarValoresDfd = formData.get("atualizarValoresDfd") === "on";
  const justificativa = String(formData.get("justificativa") ?? "").trim();

  return executarMesclagemItensCatalogoInterno(origemId, destinoId, {
    atualizarValoresDfd,
    justificativa,
  });
}

export async function atualizarItemCatalogoAction(
  itemId: string,
  formData: FormData,
): Promise<ResultadoAcao> {
  await exigirAdmin();
  const categoriaId = String(formData.get("categoriaId") ?? "");
  const item = String(formData.get("item") ?? "").trim();
  const temCampoDescricao = formData.has("descricaoTecnica");
  const descricaoTecnica = temCampoDescricao
    ? String(formData.get("descricaoTecnica") ?? "").trim() || null
    : undefined;
  const valor = Number(formData.get("valor") ?? 0);
  const tipoBem = (String(formData.get("tipoBem") ?? "") || "PERMANENTE") as
    | "CONSUMO"
    | "PERMANENTE";

  if (!categoriaId || !item || !(valor > 0)) {
    return {
      erro: "Preencha categoria, nome do item e um valor maior que zero.",
    };
  }

  const atual = await prisma.itemCatalogo.findUnique({ where: { id: itemId } });
  if (!atual) return { erro: "Item não encontrado no catálogo." };

  const colisao = await prisma.itemCatalogo.findFirst({
    where: {
      categoriaId,
      item,
      id: { not: itemId },
    },
  });

  if (colisao) {
    return executarMesclagemItensCatalogoInterno(itemId, colisao.id, {
      atualizarValoresDfd: false,
      justificativa: "Renomeação no catálogo para item já existente (mesclagem automática).",
    });
  }

  const mudouNome = atual.item !== item;
  const mudouTipo = atual.tipoBem !== tipoBem;
  const mudouCategoria = atual.categoriaId !== categoriaId;
  const atualizarValoresDfd = formData.get("atualizarValoresDfd") === "on";
  const mudouValor = Math.abs(Number(atual.valor) - valor) > 0.001;

  const precisaPropagarDfd = mudouNome || mudouTipo || mudouCategoria || atualizarValoresDfd;

  const dfdItens = precisaPropagarDfd
    ? await prisma.itemDfd.findMany({
        where: {
          categoriaId: atual.categoriaId,
          OR: [{ itemCatalogoNome: atual.item }, { itemNomeLivre: atual.item }],
        },
      })
    : [];

  const agora = new Date();
  const gruposDfd = new Map<
    string,
    {
      ids: string[];
      data: Prisma.ItemDfdUncheckedUpdateManyInput;
    }
  >();

  for (const idfd of dfdItens) {
    const limparNomeLivre = idfd.itemNomeLivre === atual.item;
    const alterouValorEsteItem =
      atualizarValoresDfd &&
      (idfd.valorUnit == null || Math.abs(Number(idfd.valorUnit) - valor) > 0.001);
    const precisaAuditoria = mudouNome || alterouValorEsteItem;

    const nomeOriginal = precisaAuditoria
      ? idfd.itemSubstituidoNome ?? idfd.itemCatalogoNome ?? idfd.itemNomeLivre ?? atual.item
      : undefined;
    const valorUnitOriginal = precisaAuditoria
      ? idfd.itemSubstituidoValorUnit ?? idfd.valorUnit
      : undefined;
    const tipoBemOriginal = precisaAuditoria
      ? idfd.itemSubstituidoTipoBem ?? idfd.tipoBem
      : undefined;
    const justificativaFinal = precisaAuditoria
      ? idfd.substituicaoJustificativa ??
        `Padronização no catálogo pela PROAD: "${atual.item}" → "${item}"${alterouValorEsteItem ? ` (valor unitário padronizado para ${brl(valor)})` : ""}.`
      : undefined;

    const novoValorUnit = alterouValorEsteItem ? valor : undefined;
    const novoValorTotal =
      alterouValorEsteItem && idfd.quantidade != null
        ? Math.round(valor * Number(idfd.quantidade) * 100) / 100
        : undefined;

    const chave = [
      limparNomeLivre ? "1" : "0",
      nomeOriginal ?? "",
      valorUnitOriginal != null ? String(valorUnitOriginal) : "",
      tipoBemOriginal ?? "",
      justificativaFinal ?? "",
      novoValorUnit != null ? String(novoValorUnit) : "",
      novoValorTotal != null ? String(novoValorTotal) : "",
    ].join("|");

    const existente = gruposDfd.get(chave);
    if (existente) {
      existente.ids.push(idfd.id);
    } else {
      gruposDfd.set(chave, {
        ids: [idfd.id],
        data: {
          categoriaId,
          itemCatalogoNome: item,
          ...(limparNomeLivre ? { itemNomeLivre: null } : {}),
          tipoBem,
          ...(novoValorUnit !== undefined ? { valorUnit: novoValorUnit } : {}),
          ...(novoValorTotal !== undefined ? { valorTotal: novoValorTotal } : {}),
          ...(precisaAuditoria
            ? {
                itemSubstituidoNome: nomeOriginal,
                itemSubstituidoValorUnit: valorUnitOriginal,
                itemSubstituidoTipoBem: tipoBemOriginal,
                substituicaoJustificativa: justificativaFinal,
                substituicaoEm: agora,
              }
            : {}),
        },
      });
    }
  }

  try {
    await prisma.$transaction(
      async (tx) => {
        await tx.itemCatalogo.update({
          where: { id: itemId },
          data: {
            categoriaId,
            item,
            valor,
            tipoBem,
            ...(descricaoTecnica !== undefined ? { descricaoTecnica } : {}),
          },
        });

        for (const grupo of gruposDfd.values()) {
          await tx.itemDfd.updateMany({
            where: { id: { in: grupo.ids } },
            data: grupo.data,
          });
        }

        if (mudouCategoria) {
          for (const idfd of dfdItens) {
            if (idfd.consolidacaoTecnicaId) {
              await tx.itemDfd.update({
                where: { id: idfd.id },
                data: { categoriaId: atual.categoriaId },
              });
              await sincronizarMovimentacaoCategoriaItemTx(tx, {
                itemDfdId: idfd.id,
                novaCategoriaId: categoriaId,
                justificativa: `Alteração de categoria do item "${item}" no Catálogo pela PROAD.`,
                autorNome: "PROAD (Catálogo)",
              });
            }
          }
        }

        // Recompila ItemEtp das consolidações afetadas para manter ETP e PCA 100% sincronizados
        if (precisaPropagarDfd || (mudouValor && atualizarValoresDfd)) {
          const consIdsAfetadas = new Set<string>(
            dfdItens
              .map((i) => i.consolidacaoTecnicaId)
              .filter((cid): cid is string => Boolean(cid)),
          );
          for (const cid of consIdsAfetadas) {
            await recompilarItensEtpPreservandoEspecificacoesTx(tx, cid);
          }
        }
      },
      { maxWait: 15000, timeout: 30000 },
    );
  } catch (erro) {
    console.error("[atualizarItemCatalogoAction]", erro);
    return {
      erro: "Não foi possível salvar a alteração do item no catálogo. Tente novamente em instantes.",
    };
  }

  revalidatePath("/admin/catalogo");
  if (precisaPropagarDfd) {
    revalidatePath("/admin/pca");
    revalidatePath("/admin/consolidacao");
    for (const dfdId of new Set(dfdItens.map((i) => i.dfdId))) {
      revalidatePath(`/dfd/${dfdId}`);
    }
  }
  return {};
}

export async function converterTipoBemCategoriaCatalogoAction(
  categoriaId: string,
  novoTipoBem: "CONSUMO" | "PERMANENTE",
): Promise<ResultadoAcao> {
  await exigirAdmin();
  if (!categoriaId) return { erro: "Selecione uma categoria." };

  await prisma.$transaction([
    prisma.itemCatalogo.updateMany({
      where: { categoriaId },
      data: { tipoBem: novoTipoBem },
    }),
    prisma.itemDfd.updateMany({
      where: { categoriaId },
      data: { tipoBem: novoTipoBem },
    }),
  ]);

  revalidatePath("/admin/catalogo");
  return {};
}

export async function excluirItemCatalogoAction(
  itemId: string,
): Promise<ResultadoAcao> {
  await exigirAdmin();
  const itemCat = await prisma.itemCatalogo.findUnique({ where: { id: itemId } });
  if (!itemCat) return {};

  const emUsoDfd = await prisma.itemDfd.count({
    where: {
      categoriaId: itemCat.categoriaId,
      OR: [{ itemCatalogoNome: itemCat.item }, { itemNomeLivre: itemCat.item }],
    },
  });

  if (emUsoDfd > 0) {
    return {
      erro: `Este item está lançado em ${emUsoDfd} item(ns) de DFD. Utilize o botão "Mesclar" para transferir os lançamentos para outro item do catálogo antes de excluí-lo.`,
    };
  }

  await prisma.$transaction([
    prisma.solicitacaoAutorizacaoCotaGeral.updateMany({
      where: { itemCatalogoId: itemId },
      data: { itemCatalogoId: null },
    }),
    prisma.itemCatalogo.delete({ where: { id: itemId } }),
  ]);
  revalidatePath("/admin/catalogo");
  return {};
}

// ---------------------------------------------------------------------------
// Tipificações e prioridades
// ---------------------------------------------------------------------------

export async function criarTipificacaoAction(formData: FormData) {
  await exigirAdmin();
  const nome = String(formData.get("nome") ?? "").trim();
  if (!nome) throw new Error("Informe o nome da tipificação.");
  await prisma.tipificacao.create({ data: { nome } });
  revalidatePath("/admin/parametros");
}

export async function atualizarTipificacaoAction(
  id: string,
  formData: FormData,
): Promise<ResultadoAcao> {
  await exigirAdmin();
  const nome = String(formData.get("nome") ?? "").trim();
  if (!nome) return { erro: "Informe o nome da tipificação." };
  try {
    await prisma.tipificacao.update({
      where: { id },
      data: { nome },
    });
  } catch (erro) {
    if (
      erro instanceof Prisma.PrismaClientKnownRequestError &&
      erro.code === "P2002"
    ) {
      return { erro: "Já existe uma tipificação cadastrada com este nome." };
    }
    throw erro;
  }
  revalidatePath("/admin/parametros");
  revalidatePath("/admin/demandas");
  return {};
}

export async function excluirTipificacaoAction(id: string) {
  await exigirAdmin();
  await prisma.tipificacao.delete({ where: { id } });
  revalidatePath("/admin/parametros");
}

export async function criarPrioridadeAction(formData: FormData) {
  await exigirAdmin();
  const frase = String(formData.get("frase") ?? "").trim();
  const nivel = String(formData.get("nivel") ?? "MEDIA") as
    | "ALTISSIMA"
    | "ALTA"
    | "MEDIA"
    | "BAIXA";
  if (!frase) throw new Error("Informe a frase de prioridade.");
  await prisma.prioridade.create({ data: { frase, nivel } });
  revalidatePath("/admin/parametros");
}

export async function atualizarPrioridadeAction(
  id: string,
  formData: FormData,
): Promise<ResultadoAcao> {
  await exigirAdmin();
  const frase = String(formData.get("frase") ?? "").trim();
  const nivel = String(formData.get("nivel") ?? "MEDIA") as
    | "ALTISSIMA"
    | "ALTA"
    | "MEDIA"
    | "BAIXA";
  if (!frase) return { erro: "Informe a frase de prioridade." };
  if (!["ALTISSIMA", "ALTA", "MEDIA", "BAIXA"].includes(nivel)) {
    return { erro: "Selecione um nível de prioridade válido." };
  }
  try {
    await prisma.prioridade.update({
      where: { id },
      data: { frase, nivel },
    });
  } catch (erro) {
    if (
      erro instanceof Prisma.PrismaClientKnownRequestError &&
      erro.code === "P2002"
    ) {
      return { erro: "Já existe uma prioridade cadastrada com esta frase." };
    }
    throw erro;
  }
  revalidatePath("/admin/parametros");
  revalidatePath("/admin/demandas");
  revalidatePath("/");
  return {};
}

export async function excluirPrioridadeAction(id: string) {
  await exigirAdmin();
  await prisma.prioridade.delete({ where: { id } });
  revalidatePath("/admin/parametros");
}

// ---------------------------------------------------------------------------
// Aprovação de DFD
// ---------------------------------------------------------------------------

export async function aprovarDfdAction(dfdId: string): Promise<ResultadoAcao> {
  await exigirAdmin();
  const dfd = await prisma.dfd.findUniqueOrThrow({ where: { id: dfdId } });
  if (dfd.status !== "AGUARDANDO_APROVACAO") {
    return { erro: "Este DFD não está aguardando aprovação." };
  }
  await prisma.dfd.update({
    where: { id: dfdId },
    data: {
      status: "APROVADO",
      aprovadoEm: new Date(),
      reprovadoEm: null,
      motivoReprovacao: null,
    },
  });
  revalidatePath("/");
  revalidatePath("/admin/demandas");
  return {};
}

export async function reprovarDfdAction(
  dfdId: string,
  formData: FormData,
): Promise<ResultadoAcao> {
  await exigirAdmin();
  const motivo = String(formData.get("motivo") ?? "").trim();
  if (!motivo) return { erro: "Informe o motivo da reprovação." };
  const dfd = await prisma.dfd.findUniqueOrThrow({ where: { id: dfdId } });
  if (dfd.status !== "AGUARDANDO_APROVACAO") {
    return { erro: "Este DFD não está aguardando aprovação." };
  }
  await prisma.dfd.update({
    where: { id: dfdId },
    data: {
      status: "REPROVADO",
      reprovadoEm: new Date(),
      motivoReprovacao: motivo,
    },
  });
  revalidatePath("/");
  revalidatePath("/admin/demandas");
  return {};
}

export async function aprovarSelecionadosAction(
  dfdIds: string[],
): Promise<ResultadoAcao> {
  await exigirAdmin();
  if (dfdIds.length === 0) return { erro: "Selecione ao menos um DFD." };
  await prisma.dfd.updateMany({
    where: { id: { in: dfdIds }, status: "AGUARDANDO_APROVACAO" },
    data: {
      status: "APROVADO",
      aprovadoEm: new Date(),
      reprovadoEm: null,
      motivoReprovacao: null,
    },
  });
  revalidatePath("/");
  revalidatePath("/admin/demandas");
  return {};
}

/**
 * Desfazer a aprovação de um DFD cujos itens já foram consolidados pelo
 * Setor Técnico precisa desfazer também essa consolidação — senão o item
 * continua contando no PCA/licitação mesmo sem DFD aprovado por trás. Só
 * fazemos isso automaticamente enquanto a consolidação ainda não avançou
 * (nenhum ETP/Riscos/Pesquisa/TR/Minuta iniciado, nenhum status de
 * licitação registrado): a partir daí pode já existir um certame real em
 * andamento, e desfazer silenciosamente seria perigoso — bloqueamos e
 * pedimos intervenção manual do setor responsável.
 */
export async function desfazerAprovacaoDfdAction(
  dfdId: string,
): Promise<ResultadoAcao> {
  await exigirAdmin();
  const dfd = await prisma.dfd.findUniqueOrThrow({
    where: { id: dfdId },
    include: {
      itens: {
        where: { consolidacaoTecnicaId: { not: null } },
        include: {
          consolidacaoTecnica: {
            include: {
              categoria: true,
              estudoTecnicoPreliminar: true,
              analiseRiscos: true,
              pesquisaDePrecos: true,
              termoReferencia: true,
              minutaEdital: true,
              statusLicitacao: true,
            },
          },
        },
      },
    },
  });
  if (dfd.status !== "APROVADO") {
    return { erro: "Este DFD não está aprovado no momento." };
  }

  const consolidacoes = new Map<
    string,
    NonNullable<(typeof dfd.itens)[number]["consolidacaoTecnica"]>
  >();
  for (const item of dfd.itens) {
    if (item.consolidacaoTecnica) {
      consolidacoes.set(item.consolidacaoTecnica.id, item.consolidacaoTecnica);
    }
  }

  for (const consolidacao of consolidacoes.values()) {
    const avancou =
      !!consolidacao.estudoTecnicoPreliminar ||
      !!consolidacao.analiseRiscos ||
      !!consolidacao.pesquisaDePrecos ||
      !!consolidacao.termoReferencia ||
      !!consolidacao.minutaEdital ||
      consolidacao.statusLicitacao.length > 0;
    if (avancou) {
      return {
        erro: `Não é possível desfazer a aprovação: um item deste DFD já está na consolidação da categoria "${consolidacao.categoria.nome}" (processo SEI ${consolidacao.processoSEI}), que já avançou no fluxo (ETP, Riscos, Pesquisa de Preços, TR, Minuta ou status de licitação já registrado). Peça ao setor responsável para reverter isso manualmente antes de desfazer a aprovação.`,
      };
    }
  }

  await prisma.$transaction(async (tx) => {
    for (const consolidacao of consolidacoes.values()) {
      await tx.itemDfd.updateMany({
        where: { dfdId, consolidacaoTecnicaId: consolidacao.id },
        data: { consolidacaoTecnicaId: null },
      });
      const [itensDfdRestantes, itensTecnicosRestantes] = await Promise.all([
        tx.itemDfd.count({ where: { consolidacaoTecnicaId: consolidacao.id } }),
        tx.itemTecnico.count({ where: { consolidacaoTecnicaId: consolidacao.id } }),
      ]);
      if (itensDfdRestantes === 0 && itensTecnicosRestantes === 0) {
        await tx.consolidacaoTecnica.delete({ where: { id: consolidacao.id } });
      }
    }
    await tx.dfd.update({
      where: { id: dfdId },
      data: {
        status: "AGUARDANDO_APROVACAO",
        aprovadoEm: null,
        statusEncaminhamento: "PENDENTE_DISTRIBUICAO",
        setorTecnicoDestinoId: null,
        encaminhadoSetorEm: null,
      },
    });
  });

  revalidatePath("/");
  revalidatePath("/admin/demandas");
  revalidatePath("/admin/encaminhamento");
  return {};
}

// ---------------------------------------------------------------------------
// Encaminhamento Intermediário da PROAD para o Setor Técnico
// ---------------------------------------------------------------------------

export async function encaminharDfdAction(
  dfdId: string,
  setorTecnicoDestinoId: string,
): Promise<ResultadoAcao> {
  await exigirAdmin();
  if (!dfdId || !setorTecnicoDestinoId) {
    return { erro: "DFD e Setor Técnico de destino são obrigatórios." };
  }
  const dfd = await prisma.dfd.findUnique({ where: { id: dfdId } });
  if (!dfd) return { erro: "DFD não encontrado." };
  if (dfd.status !== "APROVADO") {
    return { erro: "Apenas DFDs aprovados podem ser encaminhados aos setores técnicos." };
  }
  const setor = await prisma.setorTecnico.findUnique({ where: { id: setorTecnicoDestinoId } });
  if (!setor || !setor.ativo) {
    return { erro: "Setor técnico de destino inválido ou inativo." };
  }

  await prisma.dfd.update({
    where: { id: dfdId },
    data: {
      setorTecnicoDestinoId,
      statusEncaminhamento: "ENCAMINHADO_SETOR_TECNICO",
      encaminhadoSetorEm: new Date(),
    },
  });

  revalidatePath("/");
  revalidatePath("/admin/demandas");
  revalidatePath("/admin/encaminhamento");
  revalidatePath("/etp-riscos");
  return {};
}

export async function encaminharLoteDfdsAction(
  itens: { dfdId: string; setorTecnicoDestinoId: string }[],
): Promise<ResultadoAcao> {
  await exigirAdmin();
  if (!itens || itens.length === 0) {
    return { erro: "Selecione ao menos um DFD para encaminhar." };
  }

  const agora = new Date();
  await Promise.all(
    itens.map((item) =>
      prisma.dfd.update({
        where: { id: item.dfdId, status: "APROVADO" },
        data: {
          setorTecnicoDestinoId: item.setorTecnicoDestinoId,
          statusEncaminhamento: "ENCAMINHADO_SETOR_TECNICO",
          encaminhadoSetorEm: agora,
        },
      }),
    ),
  );

  revalidatePath("/");
  revalidatePath("/admin/demandas");
  revalidatePath("/admin/encaminhamento");
  revalidatePath("/etp-riscos");
  return {};
}

export async function encaminharTodasPadraoAction(
  ano?: number,
): Promise<ResultadoAcao & { totalEncaminhados?: number }> {
  await exigirAdmin();

  const dfds = await prisma.dfd.findMany({
    where: {
      status: "APROVADO",
      statusEncaminhamento: "PENDENTE_DISTRIBUICAO",
      ...(ano ? { ano } : {}),
    },
    include: {
      itens: {
        take: 1,
        include: {
          categoria: {
            select: {
              setorTecnicoId: true,
            },
          },
        },
      },
    },
  });

  if (dfds.length === 0) {
    return { erro: "Nenhum DFD aprovado aguardando encaminhamento." };
  }

  const setorPadraoGeral = await prisma.setorTecnico.findFirst({
    where: { ativo: true },
    orderBy: { nome: "asc" },
  });

  const agora = new Date();
  let encaminhados = 0;

  for (const dfd of dfds) {
    const catSetorId = dfd.itens[0]?.categoria?.setorTecnicoId ?? setorPadraoGeral?.id;
    if (catSetorId) {
      await prisma.dfd.update({
        where: { id: dfd.id },
        data: {
          setorTecnicoDestinoId: catSetorId,
          statusEncaminhamento: "ENCAMINHADO_SETOR_TECNICO",
          encaminhadoSetorEm: agora,
        },
      });
      encaminhados++;
    }
  }

  revalidatePath("/");
  revalidatePath("/admin/demandas");
  revalidatePath("/admin/encaminhamento");
  revalidatePath("/etp-riscos");
  return { totalEncaminhados: encaminhados };
}

export async function reverterEncaminhamentoDfdAction(
  dfdId: string,
): Promise<ResultadoAcao> {
  await exigirAdmin();
  const dfd = await prisma.dfd.findUnique({
    where: { id: dfdId },
    include: { itens: { select: { consolidacaoTecnicaId: true } } },
  });
  if (!dfd) return { erro: "DFD não encontrado." };

  const jaConsolidado = dfd.itens.some((it) => it.consolidacaoTecnicaId !== null);
  if (jaConsolidado) {
    return {
      erro: "Não é possível reverter o encaminhamento: os itens deste DFD já foram consolidados pelo Setor Técnico.",
    };
  }

  await prisma.dfd.update({
    where: { id: dfdId },
    data: {
      statusEncaminhamento: "PENDENTE_DISTRIBUICAO",
      setorTecnicoDestinoId: null,
      encaminhadoSetorEm: null,
    },
  });

  revalidatePath("/");
  revalidatePath("/admin/demandas");
  revalidatePath("/admin/encaminhamento");
  revalidatePath("/etp-riscos");
  return {};
}

// ---------------------------------------------------------------------------
// Encaminhamento por Demanda / Categoria Compilada do PCA (Blocos I, II e III)
// ---------------------------------------------------------------------------

export interface PayloadEncaminharDemandaCompilada {
  pcaAno: number;
  consolidacaoId?: string | null;
  categoriaId: string;
  tituloObjeto: string;
  codigosPncp: string[];
  processoSeiSugerido?: string | null;
  itensDfdIds: string[];
  setorTecnicoDestinoId: string;
}

async function executarEncaminhamentoDemandaCompilada(
  payload: PayloadEncaminharDemandaCompilada,
): Promise<{ erro?: string; consolidacaoId?: string }> {
  const {
    pcaAno,
    consolidacaoId,
    categoriaId,
    tituloObjeto,
    codigosPncp,
    processoSeiSugerido,
    itensDfdIds,
    setorTecnicoDestinoId,
  } = payload;

  if (!setorTecnicoDestinoId) {
    return { erro: "Selecione um Setor Técnico de destino." };
  }

  const setor = await prisma.setorTecnico.findUnique({
    where: { id: setorTecnicoDestinoId },
  });
  if (!setor || !setor.ativo) {
    return { erro: "Setor técnico de destino inválido ou inativo." };
  }

  const codigosLimpos = [...new Set(codigosPncp.map((c) => c.trim()).filter(Boolean))];
  const codigoPcaTexto = codigosLimpos.length > 0 ? codigosLimpos.join(", ") : null;
  const agora = new Date();

  // Caso 1: Já existe ConsolidacaoTecnica (ex.: devolvida pelo setor ou reencaminhada) -> ATUALIZA sem duplicar!
  if (consolidacaoId) {
    const existente = await prisma.consolidacaoTecnica.findUnique({
      where: { id: consolidacaoId },
      select: { id: true, tituloObjeto: true, codigosPncp: true, codigoPca: true },
    });
    if (!existente) {
      return { erro: "Demanda/consolidação não encontrada." };
    }

    const codigosUnidos = [
      ...new Set([
        ...(existente.codigosPncp ?? []),
        ...(existente.codigoPca ? existente.codigoPca.split(/[,;]+/).map((s) => s.trim()) : []),
        ...codigosLimpos,
      ].filter(Boolean)),
    ];

    await prisma.consolidacaoTecnica.update({
      where: { id: consolidacaoId },
      data: {
        setorTecnicoId: setorTecnicoDestinoId,
        statusEncaminhamento: "ENCAMINHADO_SETOR_TECNICO",
        encaminhadoEm: agora,
        devolucaoJustificativa: null,
        devolvidoEm: null,
        devolvidoPorSetorNome: null,
        devolucaoSetorSugeridoId: null,
        devolucaoSetorSugeridoNome: null,
        devolucaoParecerProad: null,
        motivoPendenciaEncaminhamento: null,
        tituloObjeto: existente.tituloObjeto || tituloObjeto || null,
        codigosPncp: codigosUnidos,
        codigoPca: codigosUnidos.length > 0 ? codigosUnidos.join(", ") : existente.codigoPca,
      },
    });

    if (itensDfdIds.length > 0) {
      await prisma.itemDfd.updateMany({
        where: { id: { in: itensDfdIds }, consolidacaoTecnicaId: null },
        data: { consolidacaoTecnicaId: consolidacaoId },
      });
    }

    return { consolidacaoId };
  }

  // Caso 2: Demanda compilada pendente (ainda sem ConsolidacaoTecnica)
  if (itensDfdIds.length === 0) {
    return { erro: "Nenhum item pendente encontrado para encaminhar nesta demanda." };
  }

  // Guarda de idempotência: busca itens que ainda não foram vinculados a nenhuma consolidação
  const itensBanco = await prisma.itemDfd.findMany({
    where: {
      id: { in: itensDfdIds },
      dfd: { status: "APROVADO", ano: pcaAno },
    },
    select: { id: true, dfdId: true, consolidacaoTecnicaId: true },
  });

  const idsSemConsolidacao = itensBanco
    .filter((i) => !i.consolidacaoTecnicaId)
    .map((i) => i.id);

  // Se todos os itens já tiverem sido vinculados à mesma consolidação (ex.: duplo clique), apenas atualiza
  if (idsSemConsolidacao.length === 0) {
    const consExistentes = [
      ...new Set(itensBanco.map((i) => i.consolidacaoTecnicaId).filter(Boolean) as string[]),
    ];
    if (consExistentes.length === 1) {
      await prisma.consolidacaoTecnica.update({
        where: { id: consExistentes[0] },
        data: {
          setorTecnicoId: setorTecnicoDestinoId,
          statusEncaminhamento: "ENCAMINHADO_SETOR_TECNICO",
          encaminhadoEm: agora,
          devolucaoJustificativa: null,
          devolvidoEm: null,
          devolvidoPorSetorNome: null,
          devolucaoSetorSugeridoId: null,
          devolucaoSetorSugeridoNome: null,
          devolucaoParecerProad: null,
        },
      });
      return { consolidacaoId: consExistentes[0] };
    }
    return { erro: "Os itens desta demanda já foram encaminhados anteriormente. Atualize a página." };
  }

  const prazoConclusao = new Date(agora.getTime() + 90 * 24 * 60 * 60 * 1000);
  const totalExistentesAno = await prisma.consolidacaoTecnica.count({
    where: { pcaAno },
  });
  const seq = String(totalExistentesAno + 1).padStart(3, "0");
  const procSei = processoSeiSugerido?.trim() || `04410001.000${seq}/${pcaAno}-PCA`;

  const nova = await prisma.consolidacaoTecnica.create({
    data: {
      categoriaId,
      setorTecnicoId: setorTecnicoDestinoId,
      pcaAno,
      processoSEI: procSei,
      dataETP: agora,
      prioridade: "MEDIA",
      tipoContratacao: "ATA",
      dataEsperadaConclusao: prazoConclusao,
      codigoPca: codigoPcaTexto,
      codigosPncp: codigosLimpos,
      tituloObjeto: tituloObjeto.trim() || null,
      statusEncaminhamento: "ENCAMINHADO_SETOR_TECNICO",
      encaminhadoEm: agora,
    },
  });

  await prisma.itemDfd.updateMany({
    where: { id: { in: idsSemConsolidacao } },
    data: { consolidacaoTecnicaId: nova.id },
  });

  const dfdIdsAfetados = [...new Set(itensBanco.map((i) => i.dfdId))];
  if (dfdIdsAfetados.length > 0) {
    await prisma.dfd.updateMany({
      where: {
        id: { in: dfdIdsAfetados },
        statusEncaminhamento: "PENDENTE_DISTRIBUICAO",
      },
      data: {
        statusEncaminhamento: "ENCAMINHADO_SETOR_TECNICO",
        encaminhadoSetorEm: agora,
      },
    });
  }

  return { consolidacaoId: nova.id };
}

export async function encaminharDemandaCompiladaAction(
  payload: PayloadEncaminharDemandaCompilada,
): Promise<ResultadoAcao> {
  await exigirAdmin();
  const res = await executarEncaminhamentoDemandaCompilada(payload);
  if (res.erro) return { erro: res.erro };

  revalidatePath("/");
  revalidatePath("/admin/encaminhamento");
  revalidatePath("/admin/pca");
  revalidatePath("/consolidacao");
  revalidatePath("/etp-riscos");
  return {};
}

export async function encaminharLoteDemandasCompiladasAction(
  lista: PayloadEncaminharDemandaCompilada[],
): Promise<ResultadoAcao & { totalEncaminhadas?: number }> {
  await exigirAdmin();
  if (!lista || lista.length === 0) {
    return { erro: "Selecione ao menos uma demanda compilada para encaminhar." };
  }

  let total = 0;
  for (const item of lista) {
    const res = await executarEncaminhamentoDemandaCompilada(item);
    if (!res.erro) total++;
  }

  revalidatePath("/");
  revalidatePath("/admin/encaminhamento");
  revalidatePath("/admin/pca");
  revalidatePath("/consolidacao");
  revalidatePath("/etp-riscos");
  return { totalEncaminhadas: total };
}

export async function redirecionarConsolidacaoSetorAction(
  consolidacaoId: string,
  novoSetorTecnicoId: string,
): Promise<ResultadoAcao> {
  await exigirAdmin();
  if (!consolidacaoId || !novoSetorTecnicoId) {
    return { erro: "Consolidação e Setor Técnico são obrigatórios." };
  }
  const setor = await prisma.setorTecnico.findUnique({ where: { id: novoSetorTecnicoId } });
  if (!setor || !setor.ativo) {
    return { erro: "Setor técnico inválido ou inativo." };
  }
  await prisma.consolidacaoTecnica.update({
    where: { id: consolidacaoId },
    data: {
      setorTecnicoId: novoSetorTecnicoId,
      statusEncaminhamento: "ENCAMINHADO_SETOR_TECNICO",
      encaminhadoEm: new Date(),
      devolucaoJustificativa: null,
      devolvidoEm: null,
      devolvidoPorSetorNome: null,
      devolucaoSetorSugeridoId: null,
      devolucaoSetorSugeridoNome: null,
      devolucaoParecerProad: null,
      motivoPendenciaEncaminhamento: null,
    },
  });

  revalidatePath("/");
  revalidatePath("/admin/encaminhamento");
  revalidatePath("/consolidacao");
  revalidatePath("/etp-riscos");
  return {};
}

export async function indeferirContestacaoCompetenciaAction(
  consolidacaoId: string,
  parecerProad: string,
): Promise<ResultadoAcao> {
  await exigirAdmin();
  const parecerLimpo = parecerProad.trim();
  if (parecerLimpo.length < 5) {
    return {
      erro: "Informe um breve parecer da PROAD (mínimo 5 caracteres) explicando a manutenção no setor técnico.",
    };
  }
  const cons = await prisma.consolidacaoTecnica.findUnique({ where: { id: consolidacaoId } });
  if (!cons) return { erro: "Demanda/consolidação não encontrada." };

  await prisma.consolidacaoTecnica.update({
    where: { id: consolidacaoId },
    data: {
      statusEncaminhamento: "ENCAMINHADO_SETOR_TECNICO",
      encaminhadoEm: new Date(),
      devolucaoParecerProad: parecerLimpo,
      devolucaoJustificativa: null,
      devolvidoEm: null,
      devolvidoPorSetorNome: null,
      devolucaoSetorSugeridoId: null,
      devolucaoSetorSugeridoNome: null,
    },
  });

  revalidatePath("/");
  revalidatePath("/admin/encaminhamento");
  revalidatePath("/consolidacao");
  revalidatePath("/etp-riscos");
  return {};
}

export async function reverterEncaminhamentoConsolidacaoAction(
  consolidacaoId: string,
): Promise<ResultadoAcao> {
  await exigirAdmin();
  const cons = await prisma.consolidacaoTecnica.findUnique({
    where: { id: consolidacaoId },
    include: {
      estudoTecnicoPreliminar: { select: { status: true } },
      _count: { select: { statusLicitacao: true, processosExecucao: true } },
    },
  });
  if (!cons) return { erro: "Demanda/consolidação não encontrada." };

  if (
    cons.estudoTecnicoPreliminar?.status === "FINALIZADO" ||
    cons._count.statusLicitacao > 0 ||
    cons._count.processosExecucao > 0
  ) {
    return {
      erro: "Não é possível reverter: esta demanda já possui ETP finalizado ou avançou para Licitação/Execução.",
    };
  }

  await prisma.consolidacaoTecnica.update({
    where: { id: consolidacaoId },
    data: {
      statusEncaminhamento: "PENDENTE_ENCAMINHAMENTO",
      encaminhadoEm: null,
      motivoPendenciaEncaminhamento:
        "Revertida manualmente pela PROAD para revisão — todos os atos técnicos foram preservados.",
    },
  });

  revalidatePath("/");
  revalidatePath("/admin/encaminhamento");
  revalidatePath("/consolidacao");
  revalidatePath("/etp-riscos");
  return {};
}

// ---------------------------------------------------------------------------
// Unidade de Execução (Fase 4)
// ---------------------------------------------------------------------------

export async function criarAcessoExecucaoAction(formData: FormData) {
  await exigirAdmin();
  const nome = String(formData.get("nome") ?? "").trim();
  if (!nome) throw new Error("Informe o nome da unidade.");
  const subperfil = String(formData.get("subperfil") ?? "") as
    | "OBRAS"
    | "SERVICOS"
    | "MATERIAIS_PATRIMONIO";
  if (!["OBRAS", "SERVICOS", "MATERIAIS_PATRIMONIO"].includes(subperfil)) {
    throw new Error("Selecione o subperfil.");
  }
  const acesso = await dadosAcessoVinculavel(formData);

  await prisma.acessoExecucao.create({
    data: { nome, subperfil, ...acesso, senhaTemporaria: true },
  });

  revalidatePath("/admin/execucao");
}

export async function excluirAcessoExecucaoAction(id: string) {
  await exigirAdmin();
  await prisma.acessoExecucao.delete({ where: { id } });
  revalidatePath("/admin/execucao");
}

export async function redefinirSenhaAcessoExecucaoAction(
  id: string,
  formData: FormData,
) {
  await exigirAdmin();
  const acesso = await prisma.acessoExecucao.findUniqueOrThrow({
    where: { id },
  });
  if (acesso.vinculado) {
    throw new Error(
      "Este acesso é vinculado a uma unidade — redefina a senha da unidade demandante.",
    );
  }
  const novaSenha = String(formData.get("novaSenha") ?? "");
  if (novaSenha.length < 8)
    throw new Error("A senha precisa ter pelo menos 8 caracteres.");
  const senhaHash = await gerarHashSenha(novaSenha);
  await prisma.acessoExecucao.update({
    where: { id },
    data: { senhaHash, senhaTemporaria: true },
  });
  revalidatePath("/admin/execucao");
}

/** Exceção de roteamento por categoria: null/"" remove a exceção e volta ao padrão calculado por nome. */
export async function definirExcecaoExecucaoAction(
  categoriaId: string,
  subperfil: string,
) {
  await exigirAdmin();
  const valor = ["OBRAS", "SERVICOS", "MATERIAIS_PATRIMONIO"].includes(
    subperfil,
  )
    ? (subperfil as "OBRAS" | "SERVICOS" | "MATERIAIS_PATRIMONIO")
    : null;
  await prisma.categoria.update({
    where: { id: categoriaId },
    data: { subperfilExecucaoOverride: valor },
  });
  revalidatePath("/admin/execucao");
}

// ---------------------------------------------------------------------------
// Unidade de Entrega de Bens (Fase 4)
// ---------------------------------------------------------------------------

export async function criarAcessoEntregaAction(formData: FormData) {
  await exigirAdmin();
  const nome = String(formData.get("nome") ?? "").trim();
  if (!nome) throw new Error("Informe o nome da unidade.");
  const subperfil = String(formData.get("subperfil") ?? "") as
    | "PATRIMONIO"
    | "ALMOXARIFADO";
  if (!["PATRIMONIO", "ALMOXARIFADO"].includes(subperfil)) {
    throw new Error("Selecione o subperfil.");
  }
  const acesso = await dadosAcessoVinculavel(formData);

  await prisma.acessoEntrega.create({
    data: { nome, subperfil, ...acesso, senhaTemporaria: true },
  });

  revalidatePath("/admin/entrega");
}

export async function excluirAcessoEntregaAction(id: string) {
  await exigirAdmin();
  await prisma.acessoEntrega.delete({ where: { id } });
  revalidatePath("/admin/entrega");
}

export async function redefinirSenhaAcessoEntregaAction(
  id: string,
  formData: FormData,
) {
  await exigirAdmin();
  const acesso = await prisma.acessoEntrega.findUniqueOrThrow({
    where: { id },
  });
  if (acesso.vinculado) {
    throw new Error(
      "Este acesso é vinculado a uma unidade — redefina a senha da unidade demandante.",
    );
  }
  const novaSenha = String(formData.get("novaSenha") ?? "");
  if (novaSenha.length < 8)
    throw new Error("A senha precisa ter pelo menos 8 caracteres.");
  const senhaHash = await gerarHashSenha(novaSenha);
  await prisma.acessoEntrega.update({
    where: { id },
    data: { senhaHash, senhaTemporaria: true },
  });
  revalidatePath("/admin/entrega");
}

// autorizarEntregaSelecionadosAction e ratificarContestacaoAction (ambas de
// competência da PROAD, mas parte do fluxo de Entrega) ficam em
// lib/actions/entrega.ts, junto com o resto do domínio de Entrega.

// ---------------------------------------------------------------------------
// Unidade Gestora de Ata (Fase 5)
// ---------------------------------------------------------------------------

export async function criarAcessoGestorAtaAction(formData: FormData) {
  await exigirAdmin();
  const nome = String(formData.get("nome") ?? "").trim();
  if (!nome) throw new Error("Informe o nome da unidade.");
  const acesso = await dadosAcessoVinculavel(formData);

  await prisma.acessoGestorAta.create({
    data: { nome, ...acesso, senhaTemporaria: true },
  });

  revalidatePath("/admin/gestor-ata");
}

export async function excluirAcessoGestorAtaAction(id: string) {
  await exigirAdmin();
  await prisma.acessoGestorAta.delete({ where: { id } });
  revalidatePath("/admin/gestor-ata");
}

export async function redefinirSenhaAcessoGestorAtaAction(
  id: string,
  formData: FormData,
) {
  await exigirAdmin();
  const acesso = await prisma.acessoGestorAta.findUniqueOrThrow({
    where: { id },
  });
  if (acesso.vinculado) {
    throw new Error(
      "Este acesso é vinculado a uma unidade — redefina a senha da unidade demandante.",
    );
  }
  const novaSenha = String(formData.get("novaSenha") ?? "");
  if (novaSenha.length < 8)
    throw new Error("A senha precisa ter pelo menos 8 caracteres.");
  const senhaHash = await gerarHashSenha(novaSenha);
  await prisma.acessoGestorAta.update({
    where: { id },
    data: { senhaHash, senhaTemporaria: true },
  });
  revalidatePath("/admin/gestor-ata");
}

/**
 * Autoriza a execução de uma Ata de Registro de Preços solicitada pela
 * Unidade Gestora de Ata: encaminha automaticamente para a Execução (novo
 * status REMETIDO_EXECUCAO na Licitação), sem exigir ação manual da Unidade
 * de Licitações — igual ao autorizarExecucaoAta do sistema original.
 */
export async function autorizarExecucaoAtaAction(consolidacaoId: string) {
  await exigirAdmin();
  const consolidacao = await prisma.consolidacaoTecnica.findUniqueOrThrow({
    where: { id: consolidacaoId },
  });
  if (!consolidacao.solicitacaoExecucaoAtaEm || consolidacao.ataAutorizadaEm) {
    throw new Error(
      "Não há solicitação de execução de ata pendente para este processo.",
    );
  }

  await prisma.$transaction([
    prisma.consolidacaoTecnica.update({
      where: { id: consolidacaoId },
      data: { ataAutorizadaEm: new Date() },
    }),
    prisma.statusLicitacao.create({
      data: { consolidacaoId, status: "REMETIDO_EXECUCAO" },
    }),
  ]);

  revalidatePath("/admin/gestor-ata");
}

// ---------------------------------------------------------------------------
// Usuários de Unidades
// ---------------------------------------------------------------------------

export async function criarUsuarioUnidadeAction(
  formData: FormData,
): Promise<ResultadoAcao> {
  await exigirAdmin();
  const nome = String(formData.get("nome") ?? "").trim();
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const matricula = String(formData.get("matricula") ?? "").trim() || null;
  const cargo = String(formData.get("cargo") ?? "").trim() || null;
  const telefone = String(formData.get("telefone") ?? "").trim() || null;
  const unidadeId = String(formData.get("unidadeId") ?? "").trim();
  const senhaInicial = String(formData.get("senhaInicial") ?? "");

  const podeCriarDfd = formData.get("podeCriarDfd") === "on";
  const podeEditarDfd = formData.get("podeEditarDfd") === "on";
  const podeEnviarDfd = formData.get("podeEnviarDfd") === "on";
  const podeExcluirDfd = formData.get("podeExcluirDfd") === "on";
  const podeSolicitarCatalogo = formData.get("podeSolicitarCatalogo") === "on";
  const podeSolicitarCotaGeral = formData.get("podeSolicitarCotaGeral") === "on";
  const podeConfirmarEntrega = formData.get("podeConfirmarEntrega") === "on";
  const podeGerenciarSetores = formData.get("podeGerenciarSetores") === "on";
  const podeEditarDadosUnidade = formData.get("podeEditarDadosUnidade") === "on";

  if (!nome || !email || !unidadeId || !senhaInicial) {
    return { erro: "Preencha nome, email, unidade vinculada e senha inicial." };
  }
  if (!email.endsWith("@uern.br")) {
    return { erro: "O email do usuário precisa ser do domínio @uern.br." };
  }
  if (senhaInicial.length < 8) {
    return { erro: "A senha inicial precisa ter pelo menos 8 caracteres." };
  }

  const unidade = await prisma.unidade.findUnique({ where: { id: unidadeId } });
  if (!unidade) return { erro: "Unidade demandante não encontrada." };

  const senhaHash = await gerarHashSenha(senhaInicial);
  const setoresTecnicosAdicionais = formData
    .getAll("setoresTecnicosAdicionais")
    .map(String)
    .filter(Boolean);

  try {
    await prisma.usuario.create({
      data: {
        nome,
        email,
        senhaHash,
        senhaTemporaria: true,
        matricula,
        cargo,
        telefone,
        role: "UNIDADE",
        unidadeId,
        podeCriarDfd,
        podeEditarDfd,
        podeEnviarDfd,
        podeExcluirDfd,
        podeSolicitarCatalogo,
        podeSolicitarCotaGeral,
        podeConfirmarEntrega,
        podeGerenciarSetores,
        podeEditarDadosUnidade,
        setoresTecnicosAdicionais: {
          connect: setoresTecnicosAdicionais.map((id) => ({ id })),
        },
      },
    });
  } catch (erro) {
    if (erro instanceof Prisma.PrismaClientKnownRequestError && erro.code === "P2002") {
      return { erro: "Já existe um usuário cadastrado com este e-mail." };
    }
    throw erro;
  }

  revalidatePath("/admin/usuarios");
  revalidatePath("/admin/unidades");
  return {};
}

export async function atualizarUsuarioUnidadeAction(
  usuarioId: string,
  formData: FormData,
): Promise<ResultadoAcao> {
  await exigirAdmin();
  const nome = String(formData.get("nome") ?? "").trim();
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const matricula = String(formData.get("matricula") ?? "").trim() || null;
  const cargo = String(formData.get("cargo") ?? "").trim() || null;
  const telefone = String(formData.get("telefone") ?? "").trim() || null;
  const unidadeId = String(formData.get("unidadeId") ?? "").trim();
  const ativo = formData.get("ativo") === "on";

  const podeCriarDfd = formData.get("podeCriarDfd") === "on";
  const podeEditarDfd = formData.get("podeEditarDfd") === "on";
  const podeEnviarDfd = formData.get("podeEnviarDfd") === "on";
  const podeExcluirDfd = formData.get("podeExcluirDfd") === "on";
  const podeSolicitarCatalogo = formData.get("podeSolicitarCatalogo") === "on";
  const podeSolicitarCotaGeral = formData.get("podeSolicitarCotaGeral") === "on";
  const podeConfirmarEntrega = formData.get("podeConfirmarEntrega") === "on";
  const podeGerenciarSetores = formData.get("podeGerenciarSetores") === "on";
  const podeEditarDadosUnidade = formData.get("podeEditarDadosUnidade") === "on";

  if (!nome || !email || !unidadeId) {
    return { erro: "Preencha nome, email e unidade vinculada." };
  }
  if (!email.endsWith("@uern.br")) {
    return { erro: "O email do usuário precisa ser do domínio @uern.br." };
  }

  const setoresTecnicosAdicionais = formData
    .getAll("setoresTecnicosAdicionais")
    .map(String)
    .filter(Boolean);

  try {
    await prisma.usuario.update({
      where: { id: usuarioId },
      data: {
        nome,
        email,
        matricula,
        cargo,
        telefone,
        unidadeId,
        ativo,
        podeCriarDfd,
        podeEditarDfd,
        podeEnviarDfd,
        podeExcluirDfd,
        podeSolicitarCatalogo,
        podeSolicitarCotaGeral,
        podeConfirmarEntrega,
        podeGerenciarSetores,
        podeEditarDadosUnidade,
        setoresTecnicosAdicionais: {
          set: setoresTecnicosAdicionais.map((id) => ({ id })),
        },
      },
    });
  } catch (erro) {
    if (erro instanceof Prisma.PrismaClientKnownRequestError && erro.code === "P2002") {
      return { erro: "Já existe outro usuário com este e-mail." };
    }
    throw erro;
  }

  revalidatePath("/admin/usuarios");
  revalidatePath("/admin/unidades");
  return {};
}

export async function redefinirSenhaUsuarioAction(
  usuarioId: string,
  formData: FormData,
): Promise<ResultadoAcao> {
  await exigirAdmin();
  const novaSenha = String(formData.get("novaSenha") ?? "");
  if (novaSenha.length < 8) {
    return { erro: "A senha precisa ter pelo menos 8 caracteres." };
  }
  const senhaHash = await gerarHashSenha(novaSenha);
  await prisma.usuario.update({
    where: { id: usuarioId },
    data: { senhaHash, senhaTemporaria: true },
  });
  revalidatePath("/admin/usuarios");
  revalidatePath("/admin/unidades");
  return {};
}

export async function alternarStatusUsuarioAction(
  usuarioId: string,
  ativo: boolean,
): Promise<ResultadoAcao> {
  await exigirAdmin();
  await prisma.usuario.update({
    where: { id: usuarioId },
    data: { ativo },
  });
  revalidatePath("/admin/usuarios");
  revalidatePath("/admin/unidades");
  return {};
}

export async function excluirUsuarioAction(
  id: string,
): Promise<ResultadoAcao> {
  await exigirAdmin();
  const u = await prisma.usuario.findUnique({ where: { id } });
  if (!u) return { erro: "Usuário não encontrado." };
  if (u.role === "ADMIN") {
    return { erro: "Não é possível excluir um usuário administrador PROAD por esta ação." };
  }
  await prisma.usuario.delete({ where: { id } });
  revalidatePath("/admin/usuarios");
  revalidatePath("/admin/unidades");
  return {};
}
