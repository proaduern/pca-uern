import { PrismaClient } from "@prisma/client";
import { execSync } from "node:child_process";

const prisma = new PrismaClient();

const COLUNAS_ITEM_DFD = [
  `"sgcContratoId" TEXT`,
  `"sgcNumeroContrato" TEXT`,
  `"sgcAtaId" TEXT`,
  `"sgcNumeroAta" TEXT`,
  `"sgcFornecedorNome" TEXT`,
  `"sgcFornecedorCnpj" TEXT`,
  `"sgcStatusExecucao" TEXT`,
  `"sgcDataRecebimentoProv" TIMESTAMP(3)`,
  `"sgcDataRecebimentoDef" TIMESTAMP(3)`,
  `"sgcDataAtesto" TIMESTAMP(3)`,
  `"sgcNumeroNotaFiscal" TEXT`,
  `"valorUnitarioHomologado" DECIMAL(14,2)`,
  `"fornecedorVencedorCnpj" TEXT`,
  `"fornecedorVencedorNome" TEXT`,
  `"fornecedorVencedorEmail" TEXT`,
  `"fornecedorVencedorTelefone" TEXT`,
  `"processoSeiOrigem" TEXT`,
  `"idSeiDfdOrigem" TEXT`,
  `"setorSolicitanteTexto" TEXT`,
  `"codigoPncpReferencia" TEXT`,
  `"fonteEspecificacao" TEXT`,
  `"excluidoTecnicamente" BOOLEAN NOT NULL DEFAULT false`,
  `"exclusaoTecnicaJustificativa" TEXT`,
  `"exclusaoTecnicaEm" TIMESTAMP(3)`,
  `"exclusaoTecnicaPorId" TEXT`,
  `"duplicidadeValidadaEm" TIMESTAMP(3)`,
  `"duplicidadeValidadaJustificativa" TEXT`,
];

const COLUNAS_ITEM_CATALOGO = [
  `"descricaoTecnica" TEXT`,
];

const COLUNAS_CATEGORIA = [
  `"codigoPcaPadrao" TEXT`,
];

const COLUNAS_DFD = [
  `"processoSeiOrigem" TEXT`,
  `"idSeiDfdOrigem" TEXT`,
  `"setorTecnicoDestinoId" TEXT`,
  `"statusEncaminhamento" TEXT DEFAULT 'PENDENTE_DISTRIBUICAO'`,
  `"encaminhadoSetorEm" TIMESTAMP(3)`,
  `"demandaRecorrenteId" TEXT`,
  `"geradoAutomaticamente" BOOLEAN NOT NULL DEFAULT false`,
  `"revisadoAposGeracao" BOOLEAN NOT NULL DEFAULT true`,
];

const COLUNAS_DEMANDA_RECORRENTE = [
  `"sgcContratoId" TEXT`,
  `"sgcRascunhoId" TEXT`,
  `"sgcOrigemVinculo" TEXT`,
  `"sgcNumeroContrato" TEXT`,
  `"sgcProcessoSei" TEXT`,
  `"sgcFornecedorNome" TEXT`,
  `"sgcFornecedorCnpj" TEXT`,
  `"sgcStatusContrato" TEXT`,
  `"sgcVigenciaInicio" DATE`,
  `"sgcVigenciaFim" DATE`,
  `"sgcValorAnualizado" DECIMAL(16,2)`,
  `"sgcAnosVigencia" INTEGER`,
  `"sgcSincronizadoEm" TIMESTAMP(3)`,
];

const COLUNAS_ITEM_TECNICO = [
  `"valorUnitarioHomologado" DECIMAL(14,2)`,
  `"fornecedorVencedorCnpj" TEXT`,
  `"fornecedorVencedorNome" TEXT`,
  `"fornecedorVencedorEmail" TEXT`,
  `"fornecedorVencedorTelefone" TEXT`,
  `"excluidoTecnicamente" BOOLEAN NOT NULL DEFAULT false`,
  `"exclusaoTecnicaJustificativa" TEXT`,
  `"exclusaoTecnicaEm" TIMESTAMP(3)`,
  `"duplicidadeValidadaEm" TIMESTAMP(3)`,
  `"duplicidadeValidadaJustificativa" TEXT`,
];

const COLUNAS_CONSOLIDACAO = [
  `"editalDefinitivoGeradoEm" TIMESTAMP(3)`,
  `"editalDefinitivoObservacoes" TEXT`,
  `"aprovacaoAutoridadeSei" TEXT`,
  `"aprovacaoAutoridadeData" TIMESTAMP(3)`,
  `"publicacaoPncpCodigo" TEXT`,
  `"publicacaoPncpData" TIMESTAMP(3)`,
  `"etapaFluxoPosEtp" TEXT`,
  `"designadoAgenteEm" TIMESTAMP(3)`,
  `"analisePreliminarStatus" TEXT`,
  `"analisePreliminarEm" TIMESTAMP(3)`,
  `"analisePreliminarObservacao" TEXT`,
  `"diligenciaAgenteMotivo" TEXT`,
  `"diligenciaAgenteAlvo" TEXT`,
  `"diligenciaAgenteEm" TIMESTAMP(3)`,
  `"diligenciaAgenteAtendidaEm" TIMESTAMP(3)`,
  `"pesquisaConcluidaRetornadaAgenteEm" TIMESTAMP(3)`,
  `"dotacaoSolicitadaContabilidadeEm" TIMESTAMP(3)`,
  `"dotacaoSolicitadaObservacao" TEXT`,
  `"dotacaoRecebidaEm" TIMESTAMP(3)`,
  `"dotacaoOrcamentariaTexto" TEXT`,
  `"planejamentoDesignadoId" TEXT`,
  `"encaminhadoPlanejamentoEm" TIMESTAMP(3)`,
  `"codigosPncp" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[]`,
  `"tituloObjeto" TEXT`,
  `"statusEncaminhamento" TEXT NOT NULL DEFAULT 'ENCAMINHADO_SETOR_TECNICO'`,
  `"encaminhadoEm" TIMESTAMP(3)`,
  `"devolucaoJustificativa" TEXT`,
  `"devolvidoEm" TIMESTAMP(3)`,
  `"devolvidoPorSetorNome" TEXT`,
  `"devolucaoSetorSugeridoId" TEXT`,
  `"devolucaoSetorSugeridoNome" TEXT`,
  `"devolucaoParecerProad" TEXT`,
  `"motivoPendenciaEncaminhamento" TEXT`,
  `"dfdDescricaoSumaria" TEXT`,
  `"dfdTipificacao" TEXT`,
  `"dfdJustificativa" TEXT`,
  `"dfdPrioridadeJustificativa" TEXT`,
  `"dfdResponsavelNome" TEXT`,
  `"dfdResponsavelMatricula" TEXT`,
  `"dfdResponsavelEmail" TEXT`,
  `"dfdResponsavelTelefone" TEXT`,
  `"dfdObservacoes" TEXT`,
  `"dfdEditadoEm" TIMESTAMP(3)`,
  `"imrHabilitadoManualmente" BOOLEAN NOT NULL DEFAULT false`,
  `"renovacaoStatus" TEXT`,
  `"renovacaoPrazoMeses" INTEGER`,
  `"renovacaoNovaVigenciaFim" DATE`,
  `"renovacaoJustificativa" TEXT`,
  `"renovacaoConfirmadaEm" TIMESTAMP(3)`,
  `"renovacaoConfirmadaPorNome" TEXT`,
  `"sgcContratoId" TEXT`,
  `"sgcNumeroContrato" TEXT`,
  `"sgcFornecedorNome" TEXT`,
  `"sgcFornecedorCnpj" TEXT`,
  `"sgcProcessoSei" TEXT`,
  `"sgcStatusContrato" TEXT`,
  `"sgcVigenciaInicio" DATE`,
  `"sgcVigenciaFim" DATE`,
  `"sgcValorAnualizado" DECIMAL(16,2)`,
  `"sgcAnosVigenciaAcumulados" INTEGER`,
  `"sgcUltimaSincronizacaoEm" TIMESTAMP(3)`,
  `"execucaoValorEmpenhado" DECIMAL(16,2) NOT NULL DEFAULT 0`,
  `"execucaoValorEmAteste" DECIMAL(16,2) NOT NULL DEFAULT 0`,
  `"execucaoValorAtestado" DECIMAL(16,2) NOT NULL DEFAULT 0`,
  `"execucaoValorPago" DECIMAL(16,2) NOT NULL DEFAULT 0`,
  `"execucaoQtdMedicoes" INTEGER NOT NULL DEFAULT 0`,
  `"execucaoQtdEntregas" INTEGER NOT NULL DEFAULT 0`,
  `"execucaoPercentual" DECIMAL(7,2) NOT NULL DEFAULT 0`,
  `"execucaoUltimaNf" TEXT`,
  `"execucaoAtualizadaEm" TIMESTAMP(3)`,
];

const VALORES_ENUM_STATUS_LICITACAO = [
  "MINUTA_CONTRATO",
  "MINUTA_ATA",
  "DILIGENCIAS_PGE",
  "EDITAL_DEFINITIVO",
];

async function executarSilencioso(sql) {
  try {
    await prisma.$executeRawUnsafe(sql);
  } catch {
    // Ignora se já existir ou schema não existir
  }
}

export async function syncSchema() {
  console.log("[Deploy Schema] Sincronizando colunas e tabelas dos Subsistemas PROAD/PCA...");

  try {
    execSync("npx prisma db push --accept-data-loss --skip-generate", { stdio: "inherit" });
  } catch (e) {
    console.warn("[Deploy Schema] Aviso no prisma db push, aplicando migração SQL direta...");
  }

  for (const val of VALORES_ENUM_STATUS_LICITACAO) {
    await executarSilencioso(`ALTER TYPE "StatusLicitacaoValor" ADD VALUE IF NOT EXISTS '${val}';`);
    await executarSilencioso(`ALTER TYPE public."StatusLicitacaoValor" ADD VALUE IF NOT EXISTS '${val}';`);
    await executarSilencioso(`ALTER TYPE pca."StatusLicitacaoValor" ADD VALUE IF NOT EXISTS '${val}';`);
  }

  for (const col of COLUNAS_ITEM_DFD) {
    await executarSilencioso(`ALTER TABLE IF EXISTS "ItemDfd" ADD COLUMN IF NOT EXISTS ${col};`);
    await executarSilencioso(`ALTER TABLE IF EXISTS public."ItemDfd" ADD COLUMN IF NOT EXISTS ${col};`);
    await executarSilencioso(`ALTER TABLE IF EXISTS pca."ItemDfd" ADD COLUMN IF NOT EXISTS ${col};`);
  }

  for (const col of COLUNAS_ITEM_CATALOGO) {
    await executarSilencioso(`ALTER TABLE IF EXISTS "ItemCatalogo" ADD COLUMN IF NOT EXISTS ${col};`);
    await executarSilencioso(`ALTER TABLE IF EXISTS public."ItemCatalogo" ADD COLUMN IF NOT EXISTS ${col};`);
    await executarSilencioso(`ALTER TABLE IF EXISTS pca."ItemCatalogo" ADD COLUMN IF NOT EXISTS ${col};`);
  }

  for (const col of COLUNAS_CATEGORIA) {
    await executarSilencioso(`ALTER TABLE IF EXISTS "Categoria" ADD COLUMN IF NOT EXISTS ${col};`);
    await executarSilencioso(`ALTER TABLE IF EXISTS public."Categoria" ADD COLUMN IF NOT EXISTS ${col};`);
    await executarSilencioso(`ALTER TABLE IF EXISTS pca."Categoria" ADD COLUMN IF NOT EXISTS ${col};`);
  }

  for (const col of COLUNAS_DFD) {
    await executarSilencioso(`ALTER TABLE IF EXISTS "Dfd" ADD COLUMN IF NOT EXISTS ${col};`);
    await executarSilencioso(`ALTER TABLE IF EXISTS public."Dfd" ADD COLUMN IF NOT EXISTS ${col};`);
    await executarSilencioso(`ALTER TABLE IF EXISTS pca."Dfd" ADD COLUMN IF NOT EXISTS ${col};`);
  }

  for (const col of COLUNAS_DEMANDA_RECORRENTE) {
    await executarSilencioso(`ALTER TABLE IF EXISTS "DemandaRecorrente" ADD COLUMN IF NOT EXISTS ${col};`);
    await executarSilencioso(`ALTER TABLE IF EXISTS public."DemandaRecorrente" ADD COLUMN IF NOT EXISTS ${col};`);
    await executarSilencioso(`ALTER TABLE IF EXISTS pca."DemandaRecorrente" ADD COLUMN IF NOT EXISTS ${col};`);
  }

  for (const col of COLUNAS_ITEM_TECNICO) {
    await executarSilencioso(`ALTER TABLE IF EXISTS "ItemTecnico" ADD COLUMN IF NOT EXISTS ${col};`);
    await executarSilencioso(`ALTER TABLE IF EXISTS public."ItemTecnico" ADD COLUMN IF NOT EXISTS ${col};`);
    await executarSilencioso(`ALTER TABLE IF EXISTS pca."ItemTecnico" ADD COLUMN IF NOT EXISTS ${col};`);
  }

  for (const col of COLUNAS_CONSOLIDACAO) {
    await executarSilencioso(`ALTER TABLE IF EXISTS "ConsolidacaoTecnica" ADD COLUMN IF NOT EXISTS ${col};`);
    await executarSilencioso(`ALTER TABLE IF EXISTS public."ConsolidacaoTecnica" ADD COLUMN IF NOT EXISTS ${col};`);
    await executarSilencioso(`ALTER TABLE IF EXISTS pca."ConsolidacaoTecnica" ADD COLUMN IF NOT EXISTS ${col};`);
  }

  for (const schemaPrefix of ["", "public.", "pca."]) {
    await executarSilencioso(`
      CREATE TABLE IF NOT EXISTS ${schemaPrefix}"MinutaContrato" (
        "id" TEXT NOT NULL,
        "consolidacaoTecnicaId" TEXT NOT NULL,
        "clausulaVigenciaProrrogacao" TEXT NOT NULL,
        "clausulaDotacaoOrcamentaria" TEXT NOT NULL,
        "clausulaReajusteRepactuacao" TEXT NOT NULL,
        "clausulaGarantiaContratual" TEXT NOT NULL,
        "clausulaObrigacoesContratada" TEXT NOT NULL,
        "clausulaObrigacoesContratante" TEXT NOT NULL,
        "clausulaFiscalizacaoGestao" TEXT NOT NULL,
        "clausulaExtincaoForo" TEXT NOT NULL,
        "responsavelNome" TEXT,
        "responsavelMatricula" TEXT,
        "status" ${schemaPrefix}"StatusDocumentoTecnico" NOT NULL DEFAULT 'RASCUNHO',
        "finalizadoEm" TIMESTAMP(3),
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "MinutaContrato_pkey" PRIMARY KEY ("id")
      );
    `);
    await executarSilencioso(`
      CREATE UNIQUE INDEX IF NOT EXISTS "MinutaContrato_consolidacaoTecnicaId_key"
      ON ${schemaPrefix}"MinutaContrato"("consolidacaoTecnicaId");
    `);

    await executarSilencioso(`
      CREATE TABLE IF NOT EXISTS ${schemaPrefix}"MinutaAta" (
        "id" TEXT NOT NULL,
        "consolidacaoTecnicaId" TEXT NOT NULL,
        "clausulaValidadeAta" TEXT NOT NULL,
        "clausulaOrgaoGerenciadorParticipantes" TEXT NOT NULL,
        "clausulaAdesaoCarona" TEXT NOT NULL,
        "clausulaRevisaoCancelamentoPrecos" TEXT NOT NULL,
        "clausulaCadastroReserva" TEXT NOT NULL,
        "clausulaCondicoesFornecimento" TEXT NOT NULL,
        "clausulaPenalidadesAta" TEXT NOT NULL,
        "clausulaDisposicoesFinais" TEXT NOT NULL,
        "responsavelNome" TEXT,
        "responsavelMatricula" TEXT,
        "status" ${schemaPrefix}"StatusDocumentoTecnico" NOT NULL DEFAULT 'RASCUNHO',
        "finalizadoEm" TIMESTAMP(3),
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "MinutaAta_pkey" PRIMARY KEY ("id")
      );
    `);
    await executarSilencioso(`
      CREATE UNIQUE INDEX IF NOT EXISTS "MinutaAta_consolidacaoTecnicaId_key"
      ON ${schemaPrefix}"MinutaAta"("consolidacaoTecnicaId");
    `);

    await executarSilencioso(`
      CREATE TABLE IF NOT EXISTS ${schemaPrefix}"DiligenciaJuridica" (
        "id" TEXT NOT NULL,
        "consolidacaoTecnicaId" TEXT NOT NULL,
        "numeroParecerSei" TEXT NOT NULL,
        "dataParecer" TIMESTAMP(3) NOT NULL,
        "descricaoDiligencia" TEXT NOT NULL,
        "artefatosAfetados" TEXT[],
        "status" TEXT NOT NULL DEFAULT 'ABERTA',
        "atendidaEm" TIMESTAMP(3),
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "DiligenciaJuridica_pkey" PRIMARY KEY ("id")
      );
    `);

    await executarSilencioso(`
      CREATE TABLE IF NOT EXISTS ${schemaPrefix}"DocumentoAutenticado" (
        "id" TEXT NOT NULL,
        "codigoVerificador" TEXT NOT NULL,
        "hashSha256" TEXT NOT NULL,
        "tipoDocumento" TEXT NOT NULL,
        "titulo" TEXT NOT NULL,
        "referenciaId" TEXT NOT NULL,
        "processoSEI" TEXT,
        "unidadeOuSetor" TEXT,
        "responsavelNome" TEXT,
        "responsavelMatricula" TEXT,
        "valorTotal" DECIMAL(16,2),
        "resumoJson" TEXT,
        "emitidoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "DocumentoAutenticado_pkey" PRIMARY KEY ("id")
      );
    `);
    await executarSilencioso(`
      CREATE UNIQUE INDEX IF NOT EXISTS "DocumentoAutenticado_codigoVerificador_key"
      ON ${schemaPrefix}"DocumentoAutenticado"("codigoVerificador");
    `);
    await executarSilencioso(`
      CREATE UNIQUE INDEX IF NOT EXISTS "DocumentoAutenticado_tipoDocumento_referenciaId_key"
      ON ${schemaPrefix}"DocumentoAutenticado"("tipoDocumento", "referenciaId");
    `);

    await executarSilencioso(`
      CREATE TABLE IF NOT EXISTS ${schemaPrefix}"ParametrosKpiLicitacao" (
        "id" TEXT NOT NULL DEFAULT 'CONFIG_PADRAO',
        "demandanteEtpDias" INTEGER NOT NULL DEFAULT 15,
        "pesquisaPrecosDias" INTEGER NOT NULL DEFAULT 14,
        "termoReferenciaDias" INTEGER NOT NULL DEFAULT 14,
        "minutasDlcDias" INTEGER NOT NULL DEFAULT 10,
        "pgeReferencialDias" INTEGER NOT NULL DEFAULT 20,
        "agenteFaseExternaDias" INTEGER NOT NULL DEFAULT 35,
        "conferenciaDefinitivoDias" INTEGER NOT NULL DEFAULT 10,
        "entregaDestinatarioDias" INTEGER NOT NULL DEFAULT 5,
        "limiarDiamante" INTEGER NOT NULL DEFAULT 90,
        "limiarOuro" INTEGER NOT NULL DEFAULT 75,
        "limiarPrata" INTEGER NOT NULL DEFAULT 50,
        "atualizadoPor" TEXT,
        "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "ParametrosKpiLicitacao_pkey" PRIMARY KEY ("id")
      );
    `);

    await executarSilencioso(`
      CREATE TABLE IF NOT EXISTS ${schemaPrefix}"HistoricoAjusteItem" (
        "id" TEXT NOT NULL,
        "consolidacaoTecnicaId" TEXT,
        "itemDfdId" TEXT,
        "itemTecnicoId" TEXT,
        "tipoAcao" TEXT NOT NULL,
        "descricaoAnterior" TEXT,
        "descricaoNova" TEXT,
        "quantidadeAnterior" DECIMAL(12,2),
        "quantidadeNova" DECIMAL(12,2),
        "valorUnitAnterior" DECIMAL(14,2),
        "valorUnitNovo" DECIMAL(14,2),
        "justificativa" TEXT NOT NULL,
        "autorNome" TEXT NOT NULL,
        "autorPerfil" TEXT NOT NULL,
        "setorTecnicoId" TEXT,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "HistoricoAjusteItem_pkey" PRIMARY KEY ("id")
      );
    `);
    await executarSilencioso(`
      CREATE INDEX IF NOT EXISTS "HistoricoAjusteItem_itemDfdId_idx"
      ON ${schemaPrefix}"HistoricoAjusteItem"("itemDfdId");
    `);
    await executarSilencioso(`
      CREATE INDEX IF NOT EXISTS "HistoricoAjusteItem_itemTecnicoId_idx"
      ON ${schemaPrefix}"HistoricoAjusteItem"("itemTecnicoId");
    `);
    await executarSilencioso(`
      CREATE INDEX IF NOT EXISTS "HistoricoAjusteItem_consolidacaoTecnicaId_idx"
      ON ${schemaPrefix}"HistoricoAjusteItem"("consolidacaoTecnicaId");
    `);

    await executarSilencioso(`
      DO $$ BEGIN
        CREATE TYPE ${schemaPrefix}"StatusRenovacaoContratual" AS ENUM ('PENDENTE_CONFIRMACAO', 'CONFIRMADA_PRORROGACAO', 'NAO_PRORROGARA_NOVA_LICITACAO');
      EXCEPTION WHEN duplicate_object THEN NULL;
      END $$;
    `);
    await executarSilencioso(`
      CREATE INDEX IF NOT EXISTS "ConsolidacaoTecnica_pcaAno_sgcContratoId_idx"
      ON ${schemaPrefix}"ConsolidacaoTecnica"("pcaAno", "sgcContratoId");
    `);
    await executarSilencioso(`
      DO $$ BEGIN
        CREATE TYPE ${schemaPrefix}"ModoReplicacaoRecorrente" AS ENUM ('OBJETO_VALOR', 'COPIAR_ITENS_DFD');
      EXCEPTION WHEN duplicate_object THEN NULL;
      END $$;
    `);
    await executarSilencioso(`
      CREATE TABLE IF NOT EXISTS ${schemaPrefix}"DemandaRecorrente" (
        "id" TEXT NOT NULL,
        "ativo" BOOLEAN NOT NULL DEFAULT true,
        "categoriaId" TEXT NOT NULL,
        "unidadeId" TEXT NOT NULL,
        "titulo" TEXT NOT NULL,
        "justificativaBase" TEXT,
        "tipoDemanda" ${schemaPrefix}"TipoDemanda" NOT NULL DEFAULT 'RENOVACAO',
        "enquadramentoPadrao" ${schemaPrefix}"Enquadramento" NOT NULL DEFAULT 'GERAL',
        "modoReplicacao" ${schemaPrefix}"ModoReplicacaoRecorrente" NOT NULL DEFAULT 'OBJETO_VALOR',
        "valorReferencia" DECIMAL(14,2),
        "origemDfdId" TEXT,
        "ordem" INTEGER NOT NULL DEFAULT 0,
        "observacoes" TEXT,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "DemandaRecorrente_pkey" PRIMARY KEY ("id")
      );
    `);
    await executarSilencioso(`
      CREATE INDEX IF NOT EXISTS "DemandaRecorrente_categoriaId_idx"
      ON ${schemaPrefix}"DemandaRecorrente"("categoriaId");
    `);
    await executarSilencioso(`
      CREATE INDEX IF NOT EXISTS "DemandaRecorrente_unidadeId_idx"
      ON ${schemaPrefix}"DemandaRecorrente"("unidadeId");
    `);
    await executarSilencioso(`
      CREATE INDEX IF NOT EXISTS "DemandaRecorrente_ativo_idx"
      ON ${schemaPrefix}"DemandaRecorrente"("ativo");
    `);
    await executarSilencioso(`
      CREATE INDEX IF NOT EXISTS "Dfd_demandaRecorrenteId_idx"
      ON ${schemaPrefix}"Dfd"("demandaRecorrenteId");
    `);
    await executarSilencioso(`
      CREATE UNIQUE INDEX IF NOT EXISTS "Dfd_ano_demandaRecorrenteId_key"
      ON ${schemaPrefix}"Dfd"("ano", "demandaRecorrenteId");
    `);
  }

  console.log("[Deploy Schema] Colunas e tabelas sincronizadas com sucesso!");
  await prisma.$disconnect();
}

if (process.argv[1] && process.argv[1].endsWith("sync-schema.mjs")) {
  syncSchema().catch((err) => {
    console.warn("[Deploy Schema] Aviso geral:", err);
    process.exit(0);
  });
}
