import { describe, expect, it } from 'vitest';
import { extrairIdComercianteDoToken } from '../../src/infraestrutura/http/autenticacao';
import { ErroNaoAutenticado } from '../../src/infraestrutura/http/erros';
import { gerarTokenJwtFicticio } from '../auxiliares/token';

const ID_COMERCIANTE = '11111111-1111-4111-8111-111111111111';

describe('extração de identidade do JWT fictício', () => {
  it('extrai o id_comerciante do payload sem validar assinatura', () => {
    const token = gerarTokenJwtFicticio(ID_COMERCIANTE);
    expect(extrairIdComercianteDoToken(`Bearer ${token}`)).toBe(ID_COMERCIANTE);
  });

  it('rejeita cabeçalho ausente ou fora do formato Bearer', () => {
    expect(() => extrairIdComercianteDoToken(undefined)).toThrow(ErroNaoAutenticado);
    expect(() => extrairIdComercianteDoToken('Basic abc')).toThrow(ErroNaoAutenticado);
    expect(() => extrairIdComercianteDoToken('Bearer')).toThrow(ErroNaoAutenticado);
  });

  it('rejeita token com estrutura inválida', () => {
    expect(() => extrairIdComercianteDoToken('Bearer apenas.duas')).toThrow(ErroNaoAutenticado);
    expect(() => extrairIdComercianteDoToken('Bearer ..')).toThrow(ErroNaoAutenticado);
    expect(() => extrairIdComercianteDoToken('Bearer a.!!!.c')).toThrow(ErroNaoAutenticado);
  });

  it('rejeita payload sem id_comerciante ou com UUID inválido', () => {
    const payloadSemCampo = Buffer.from(JSON.stringify({ sub: ID_COMERCIANTE })).toString(
      'base64url',
    );
    expect(() => extrairIdComercianteDoToken(`Bearer a.${payloadSemCampo}.c`)).toThrow(
      ErroNaoAutenticado,
    );

    const payloadInvalido = Buffer.from(JSON.stringify({ id_comerciante: '123' })).toString(
      'base64url',
    );
    expect(() => extrairIdComercianteDoToken(`Bearer a.${payloadInvalido}.c`)).toThrow(
      ErroNaoAutenticado,
    );
  });
});
