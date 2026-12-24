import { describe, expect, it } from 'vitest';
import { criarSaldoZerado } from '../../src/dominio/saldo-diario';

describe('saldo diário', () => {
  it('cria saldo zerado para dia sem lançamentos', () => {
    expect(criarSaldoZerado('2026-12-24')).toEqual({
      data: '2026-12-24',
      totalCreditosCentavos: 0,
      totalDebitosCentavos: 0,
      saldoCentavos: 0,
      atualizadoEm: null,
    });
  });
});
