import { describe, expect, it } from 'vitest';
import { esquemaConsultaParametros, esquemaCriarLancamento } from '../../src/dominio/validacao';

describe('validação de lançamento', () => {
  it('aceita payload válido e normaliza descrição', () => {
    const resultado = esquemaCriarLancamento.safeParse({
      tipo: 'credito',
      valor_centavos: 15000,
      descricao: '  Venda #123  ',
    });
    expect(resultado.success).toBe(true);
    if (resultado.success) {
      expect(resultado.data).toEqual({
        tipo: 'credito',
        valor_centavos: 15000,
        descricao: 'Venda #123',
      });
    }
  });

  it('trata descrição ausente, nula ou vazia como null', () => {
    for (const descricao of [undefined, null, '', '   ']) {
      const resultado = esquemaCriarLancamento.safeParse({
        tipo: 'debito',
        valor_centavos: 100,
        ...(descricao === undefined ? {} : { descricao }),
      });
      expect(resultado.success).toBe(true);
      if (resultado.success) {
        expect(resultado.data.descricao).toBeNull();
      }
    }
  });

  it('rejeita data enviada pelo cliente e campos desconhecidos', () => {
    const comData = esquemaCriarLancamento.safeParse({
      tipo: 'credito',
      valor_centavos: 100,
      data_lancamento: '2026-12-24T12:00:00Z',
    });
    expect(comData.success).toBe(false);

    const comComerciante = esquemaCriarLancamento.safeParse({
      tipo: 'credito',
      valor_centavos: 100,
      id_comerciante: '11111111-1111-4111-8111-111111111111',
    });
    expect(comComerciante.success).toBe(false);
  });

  it('rejeita tipo, valor e descrição inválidos', () => {
    const casos = [
      { tipo: 'pix', valor_centavos: 100 },
      { tipo: 'credito', valor_centavos: 0 },
      { tipo: 'credito', valor_centavos: -10 },
      { tipo: 'credito', valor_centavos: 10.5 },
      { tipo: 'credito', valor_centavos: '100' },
      { tipo: 'credito', valor_centavos: Number.MAX_SAFE_INTEGER + 1 },
      { tipo: 'credito', valor_centavos: 100, descricao: 'a'.repeat(256) },
    ];
    for (const caso of casos) {
      expect(esquemaCriarLancamento.safeParse(caso).success).toBe(false);
    }
  });
});

describe('validação de paginação', () => {
  it('aplica padrões de página e limite', () => {
    const resultado = esquemaConsultaParametros.safeParse({});
    expect(resultado.success).toBe(true);
    if (resultado.success) {
      expect(resultado.data).toEqual({ pagina: 1, limite: 20 });
    }
  });

  it('converte strings numéricas e rejeita fora dos limites', () => {
    const resultado = esquemaConsultaParametros.safeParse({ pagina: '2', limite: '50' });
    expect(resultado.success).toBe(true);
    if (resultado.success) {
      expect(resultado.data).toEqual({ pagina: 2, limite: 50 });
    }
    expect(esquemaConsultaParametros.safeParse({ pagina: '0' }).success).toBe(false);
    expect(esquemaConsultaParametros.safeParse({ limite: '101' }).success).toBe(false);
    expect(esquemaConsultaParametros.safeParse({ pagina: 'abc' }).success).toBe(false);
    expect(esquemaConsultaParametros.safeParse({ from: '2026-01-01' }).success).toBe(false);
  });
});
