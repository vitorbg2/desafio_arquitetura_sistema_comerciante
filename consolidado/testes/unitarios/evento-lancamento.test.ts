import { describe, expect, it } from 'vitest';
import { ErroEventoInvalido } from '../../src/dominio/erros';
import { validarEventoLancamento } from '../../src/dominio/evento-lancamento';

function eventoValido() {
  return {
    id_evento: '22222222-2222-4222-8222-222222222222',
    tipo_evento: 'lancamento.criado.v1',
    ocorrido_em: '2026-12-24T12:00:00.000Z',
    id_correlacao: '33333333-3333-4333-8333-333333333333',
    dados: {
      id_lancamento: '8a0f6f0e-5d1a-4e1e-9d55-2a1c0b7e4f10',
      id_comerciante: '11111111-1111-4111-8111-111111111111',
      tipo: 'credito',
      valor_centavos: 15000,
      data_lancamento: '2026-12-24T12:00:00.000Z',
      data_competencia: '2026-12-24',
    },
  };
}

describe('validação do evento de lançamento', () => {
  it('aceita envelope completo', () => {
    expect(validarEventoLancamento(eventoValido())).toEqual(eventoValido());
  });

  it('rejeita evento com campos ausentes, tipo desconhecido ou valores inválidos', () => {
    const semDados = { ...eventoValido(), dados: undefined };
    expect(() => validarEventoLancamento(semDados)).toThrow(ErroEventoInvalido);

    const tipoEventoInvalido = { ...eventoValido(), tipo_evento: 'lancamento.removido.v1' };
    expect(() => validarEventoLancamento(tipoEventoInvalido)).toThrow(ErroEventoInvalido);

    const eventoComDadoInvalido = eventoValido();
    eventoComDadoInvalido.dados.valor_centavos = 0;
    expect(() => validarEventoLancamento(eventoComDadoInvalido)).toThrow(ErroEventoInvalido);

    const competenciaInvalida = eventoValido();
    competenciaInvalida.dados.data_competencia = '2026-02-30';
    expect(() => validarEventoLancamento(competenciaInvalida)).toThrow(ErroEventoInvalido);
  });
});
