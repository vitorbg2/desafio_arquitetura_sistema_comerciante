import { describe, expect, it } from 'vitest';
import { ehDataValida } from '../../src/dominio/datas';

describe('validação de data UTC', () => {
  it('aceita datas válidas no formato YYYY-MM-DD', () => {
    expect(ehDataValida('2026-12-24')).toBe(true);
    expect(ehDataValida('2024-02-29')).toBe(true);
  });

  it('rejeita formato inválido e datas inexistentes', () => {
    expect(ehDataValida('2026-02-29')).toBe(false);
    expect(ehDataValida('2026-13-01')).toBe(false);
    expect(ehDataValida('24/12/2026')).toBe(false);
    expect(ehDataValida('2026-12-24T00:00:00Z')).toBe(false);
    expect(ehDataValida('')).toBe(false);
  });
});
