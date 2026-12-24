import { randomUUID } from 'node:crypto';
import type { EventoLancamento } from '../../src/dominio/evento-lancamento';

export function criarEventoLancamento(
  alteracoes: Partial<Omit<EventoLancamento, 'dados'>> & {
    dados?: Partial<EventoLancamento['dados']>;
  } = {},
): EventoLancamento {
  const idEvento = randomUUID();
  return {
    id_evento: idEvento,
    tipo_evento: 'lancamento.criado.v1',
    ocorrido_em: '2026-12-24T12:00:00.000Z',
    id_correlacao: randomUUID(),
    ...alteracoes,
    dados: {
      id_lancamento: randomUUID(),
      id_comerciante: '11111111-1111-4111-8111-111111111111',
      tipo: 'credito',
      valor_centavos: 1000,
      data_lancamento: '2026-12-24T12:00:00.000Z',
      data_competencia: '2026-12-24',
      ...alteracoes.dados,
    },
  };
}
