import type { DadosNovoLancamento, Lancamento } from '../dominio/lancamento';

export interface ParametrosRegistrarLancamento {
  idComerciante: string;
  chaveIdempotencia: string;
  dados: DadosNovoLancamento;
  idCorrelacao: string;
}

export interface ResultadoRegistrarLancamento {
  lancamento: Lancamento;
  criado: boolean;
}

export interface ParametrosPersistirLancamento {
  idLancamento: string;
  idEvento: string;
  idComerciante: string;
  chaveIdempotencia: string;
  hashRequisicao: string;
  dados: DadosNovoLancamento;
  idCorrelacao: string;
}

export interface ParametrosConsultarLancamentos {
  idComerciante: string;
  pagina: number;
  limite: number;
}

export interface ResultadoConsultarLancamentos {
  itens: Lancamento[];
  proximaPagina: number | null;
}

export interface RepositorioLancamentos {
  registrarComOutbox(
    parametros: ParametrosPersistirLancamento,
  ): Promise<ResultadoRegistrarLancamento>;
  consultar(parametros: ParametrosConsultarLancamentos): Promise<ResultadoConsultarLancamentos>;
}
