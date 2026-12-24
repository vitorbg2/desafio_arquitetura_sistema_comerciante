export type TipoLancamento = 'credito' | 'debito';

export interface DadosNovoLancamento {
  tipo: TipoLancamento;
  valorCentavos: number;
  descricao: string | null;
}

export interface Lancamento {
  id: string;
  idComerciante: string;
  tipo: TipoLancamento;
  valorCentavos: number;
  descricao: string | null;
  dataLancamento: Date;
  dataCompetencia: string;
}

export interface EventoLancamentoCriado {
  id_evento: string;
  tipo_evento: 'lancamento.criado.v1';
  ocorrido_em: string;
  id_correlacao: string;
  dados: {
    id_lancamento: string;
    id_comerciante: string;
    tipo: TipoLancamento;
    valor_centavos: number;
    data_lancamento: string;
    data_competencia: string;
  };
}

export function montarEventoLancamentoCriado(
  lancamento: Lancamento,
  idEvento: string,
  idCorrelacao: string,
): EventoLancamentoCriado {
  const dataLancamentoIso = lancamento.dataLancamento.toISOString();
  return {
    id_evento: idEvento,
    tipo_evento: 'lancamento.criado.v1',
    ocorrido_em: dataLancamentoIso,
    id_correlacao: idCorrelacao,
    dados: {
      id_lancamento: lancamento.id,
      id_comerciante: lancamento.idComerciante,
      tipo: lancamento.tipo,
      valor_centavos: lancamento.valorCentavos,
      data_lancamento: dataLancamentoIso,
      data_competencia: lancamento.dataCompetencia,
    },
  };
}
