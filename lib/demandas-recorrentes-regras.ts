import { categoriaVisivelPara } from "./visibilidade";
import type {
  Enquadramento,
  ModoRestricao,
  TipoBem,
  TipoDemanda,
  TipoItemDfd,
} from "@prisma/client";

/**
 * Trava de segurança explícita: rascunhos automáticos de demandas recorrentes
 * só podem ser gerados para novos PCAs a partir de 2028, mantendo o PCA 2027
 * completamente intocado e sem rascunhos soltos no sistema.
 */
export const ANO_MINIMO_GERACAO_RECORRENTES = 2028;

export function podeGerarRecorrentesNoPca(pca: {
  ano: number;
  concluido?: boolean;
}): { permitido: true } | { permitido: false; motivo: string } {
  if (pca.ano < ANO_MINIMO_GERACAO_RECORRENTES) {
    return {
      permitido: false,
      motivo: `A geração automática de demandas recorrentes está habilitada apenas a partir do PCA ${ANO_MINIMO_GERACAO_RECORRENTES} (o PCA ${pca.ano} permanece intocado).`,
    };
  }
  if (pca.concluido) {
    return {
      permitido: false,
      motivo: `O PCA ${pca.ano} já está concluído e não pode receber novos rascunhos automáticos.`,
    };
  }
  return { permitido: true };
}

export function ajustarDataParaAno(
  dataOriginal: Date | null | undefined,
  novoAno: number,
  tipoDemanda: TipoDemanda,
): Date {
  if (!dataOriginal || Number.isNaN(dataOriginal.getTime())) {
    return tipoDemanda === "RENOVACAO"
      ? new Date(Date.UTC(novoAno, 2, 1))
      : new Date(Date.UTC(novoAno, 5, 30));
  }
  const mes = dataOriginal.getUTCMonth();
  let dia = dataOriginal.getUTCDate();
  if (mes === 1 && dia === 29) {
    const bissexto = (novoAno % 4 === 0 && novoAno % 100 !== 0) || novoAno % 400 === 0;
    if (!bissexto) dia = 28;
  }
  return new Date(Date.UTC(novoAno, mes, dia));
}

export interface ItemOrigemReplicavel {
  categoriaId: string;
  tipo: TipoItemDfd;
  enquadramento: Enquadramento;
  itemCatalogoNome: string | null;
  itemNomeLivre: string | null;
  tipoBem: TipoBem | null;
  quantidade: unknown;
  valorUnit: unknown;
  valorTotal: unknown;
  correlacao: string;
  excluidoTecnicamente?: boolean;
}

/**
 * Ao replicar a lista de itens de um DFD base (ex.: Almoxarifado, Patrimônio,
 * Aquisição de Veículos), filtra estritamente pelos itens da categoria do
 * modelo recorrente e ignora eventuais itens excluídos tecnicamente.
 */
export function filtrarItensReplicaveisPorCategoria<T extends ItemOrigemReplicavel>(
  itens: T[],
  categoriaId: string,
): T[] {
  return itens.filter(
    (it) => it.categoriaId === categoriaId && !it.excluidoTecnicamente,
  );
}

export function verificarConflitoVisibilidadeRecorrente(
  categoria: {
    restricaoModo: ModoRestricao;
    unidadesRestritas: { id: string }[];
  },
  unidadeId: string,
): boolean {
  return !categoriaVisivelPara(categoria, unidadeId);
}

export function validarEnvioDfdRecorrente(dfd: {
  geradoAutomaticamente?: boolean | null;
  revisadoAposGeracao?: boolean | null;
}): string | null {
  if (dfd.geradoAutomaticamente && !dfd.revisadoAposGeracao) {
    return "Este DFD foi gerado automaticamente como demanda recorrente. Revise os dados, quantidades e valores estimados e clique em salvar ou em 'Confirmar conferência dos dados' antes de enviar para aprovação.";
  }
  return null;
}
