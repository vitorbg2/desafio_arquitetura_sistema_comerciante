import { describe, expect, it } from 'vitest';
import { montarEventoLancamentoCriado } from '../../src/dominio/lancamento';

describe('montagem do evento de lançamento criado', () => {
  it('monta o envelope com os dados do lançamento e sem descrição', () => {
    const dataLancamento = new Date('2026-12-24T12:00:00.123Z');
    const evento = montarEventoLancamentoCriado(
      {
        id: '8a0f6f0e-5d1a-4e1e-9d55-2a1c0b7e4f10',
        idComerciante: '11111111-1111-4111-8111-111111111111',
        tipo: 'credito',
        valorCentavos: 15000,
        descricao: 'Venda #123',
        dataLancamento,
        dataCompetencia: '2026-12-24',
      },
      '22222222-2222-4222-8222-222222222222',
      '33333333-3333-4333-8333-333333333333',
    );

    expect(evento).toEqual({
      id_evento: '22222222-2222-4222-8222-222222222222',
      tipo_evento: 'lancamento.criado.v1',
      ocorrido_em: '2026-12-24T12:00:00.123Z',
      id_correlacao: '33333333-3333-4333-8333-333333333333',
      dados: {
        id_lancamento: '8a0f6f0e-5d1a-4e1e-9d55-2a1c0b7e4f10',
        id_comerciante: '11111111-1111-4111-8111-111111111111',
        tipo: 'credito',
        valor_centavos: 15000,
        data_lancamento: '2026-12-24T12:00:00.123Z',
        data_competencia: '2026-12-24',
      },
    });
    expect('descricao' in evento.dados).toBe(false);
  });
});
