import { describe, expect, it } from 'vitest';
import {
  gerarIdCorrelacao,
  validarIdCorrelacao,
} from '../../src/infraestrutura/http/correlacao';
import { ErroValidacao } from '../../src/infraestrutura/http/erros';

const REGEX_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('correlação HTTP', () => {
  it('aceita cabeçalho válido e normaliza espaços nas bordas', () => {
    expect(gerarIdCorrelacao('  correlacao-teste_1:a.b  ')).toBe('correlacao-teste_1:a.b');
    expect(() => validarIdCorrelacao('  correlacao-teste_1:a.b  ')).not.toThrow();
    expect(gerarIdCorrelacao('a'.repeat(128))).toBe('a'.repeat(128));
  });

  it('gera UUID quando o cabeçalho está ausente ou é inválido', () => {
    expect(gerarIdCorrelacao(undefined)).toMatch(REGEX_UUID);
    expect(gerarIdCorrelacao('a'.repeat(129))).toMatch(REGEX_UUID);
    expect(gerarIdCorrelacao('com espaço')).toMatch(REGEX_UUID);
    expect(gerarIdCorrelacao(['a', 'b'])).toMatch(REGEX_UUID);
  });

  it('rejeita cabeçalho presente com tamanho ou formato inválido', () => {
    const invalidos = ['', '   ', 'a'.repeat(129), 'com espaço', 'barra/invalida', ['a', 'b']];
    for (const valor of invalidos) {
      expect(() => validarIdCorrelacao(valor)).toThrow(ErroValidacao);
    }

    let erroCapturado: unknown;
    try {
      validarIdCorrelacao('a'.repeat(129));
    } catch (erro) {
      erroCapturado = erro;
    }
    expect(erroCapturado).toBeInstanceOf(ErroValidacao);
    if (erroCapturado instanceof ErroValidacao) {
      expect(erroCapturado.detalhes[0]?.caminho).toBe('X-Correlation-Id');
    }
  });
});
