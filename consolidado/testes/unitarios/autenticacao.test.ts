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

  it('rejeita token ausente, malformado ou sem id_comerciante válido', () => {
    expect(() => extrairIdComercianteDoToken(undefined)).toThrow(ErroNaoAutenticado);
    expect(() => extrairIdComercianteDoToken('Bearer token-invalido')).toThrow(
      ErroNaoAutenticado,
    );

    const payloadInvalido = Buffer.from(JSON.stringify({ id_comerciante: 'abc' })).toString(
      'base64url',
    );
    expect(() => extrairIdComercianteDoToken(`Bearer a.${payloadInvalido}.c`)).toThrow(
      ErroNaoAutenticado,
    );
  });
});
