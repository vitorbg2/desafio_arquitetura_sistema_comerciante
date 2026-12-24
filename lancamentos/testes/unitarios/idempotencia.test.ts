import { describe, expect, it } from 'vitest';
import { calcularHashRequisicao } from '../../src/dominio/idempotencia';

describe('hash de requisição para idempotência', () => {
  it('é determinístico e invariante à ordem das propriedades', () => {
    const primeiro = calcularHashRequisicao({
      tipo: 'credito',
      valorCentavos: 15000,
      descricao: 'Venda #123',
    });
    const segundo = calcularHashRequisicao({
      descricao: 'Venda #123',
      valorCentavos: 15000,
      tipo: 'credito',
    });
    expect(primeiro).toBe(segundo);
    expect(primeiro).toHaveLength(64);
  });

  it('muda quando qualquer dado do lançamento muda', () => {
    const base = calcularHashRequisicao({
      tipo: 'credito',
      valorCentavos: 15000,
      descricao: 'Venda #123',
    });
    expect(
      calcularHashRequisicao({ tipo: 'debito', valorCentavos: 15000, descricao: 'Venda #123' }),
    ).not.toBe(base);
    expect(
      calcularHashRequisicao({ tipo: 'credito', valorCentavos: 15001, descricao: 'Venda #123' }),
    ).not.toBe(base);
    expect(
      calcularHashRequisicao({ tipo: 'credito', valorCentavos: 15000, descricao: null }),
    ).not.toBe(base);
  });
});
