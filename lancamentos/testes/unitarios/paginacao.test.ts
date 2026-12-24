import { describe, expect, it } from 'vitest';
import { calcularDeslocamento, calcularProximaPagina } from '../../src/dominio/paginacao';

describe('cálculo de paginação', () => {
  it('calcula o deslocamento a partir de página e limite', () => {
    expect(calcularDeslocamento(1, 20)).toBe(0);
    expect(calcularDeslocamento(2, 20)).toBe(20);
    expect(calcularDeslocamento(3, 5)).toBe(10);
  });

  it('informa a próxima página somente quando há mais itens', () => {
    expect(calcularProximaPagina(1, 21, 20)).toBe(2);
    expect(calcularProximaPagina(1, 20, 20)).toBeNull();
    expect(calcularProximaPagina(2, 5, 20)).toBeNull();
  });
});
