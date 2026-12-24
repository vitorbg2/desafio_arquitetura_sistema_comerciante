import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { criarServidor } from '../../src/infraestrutura/http/servidor';

let servidor: FastifyInstance;

beforeAll(async () => {
  servidor = criarServidor({
    registrarLancamento: async () => {
      throw new Error('não deveria ser chamado');
    },
    consultarLancamentos: async () => ({ itens: [], proximaPagina: null }),
    verificarBanco: async () => {},
    obterStatusRabbitmq: () => 'ok',
    nivelLog: false,
  });
  await servidor.ready();
});

afterAll(async () => {
  await servidor.close();
});

describe('documentação OpenAPI', () => {
  it('serve o Swagger UI e a especificação OpenAPI sem autenticação', async () => {
    const ui = await servidor.inject({ method: 'GET', url: '/docs/' });
    expect(ui.statusCode).toBe(200);
    expect(ui.headers['content-type']).toContain('text/html');

    const resposta = await servidor.inject({ method: 'GET', url: '/docs/json' });
    expect(resposta.statusCode).toBe(200);
    const spec = resposta.json();

    expect(spec.openapi).toBe('3.1.0');
    expect(spec.info.title).toBe('Serviço de Lançamentos');
    expect(Object.keys(spec.paths)).toEqual(
      expect.arrayContaining(['/health', '/ready', '/api/v1/lancamentos']),
    );
    expect(Object.keys(spec.paths)).toHaveLength(3);
    expect(spec.components.securitySchemes.bearerFicticio).toMatchObject({
      type: 'http',
      scheme: 'bearer',
    });
  });

  it('documenta payload, parâmetros, respostas e segurança das rotas de lançamentos', async () => {
    const resposta = await servidor.inject({ method: 'GET', url: '/docs/json' });
    const spec = resposta.json();
    const operacoes = spec.paths['/api/v1/lancamentos'];

    expect(operacoes.post.security).toEqual([{ bearerFicticio: [] }]);
    const cabecalhos = operacoes.post.parameters
      .filter((parametro: { in: string }) => parametro.in === 'header')
      .map((parametro: { name: string }) => parametro.name);
    expect(cabecalhos).toEqual(expect.arrayContaining(['Idempotency-Key', 'X-Correlation-Id']));
    const corpo = operacoes.post.requestBody.content['application/json'].schema;
    expect(corpo.additionalProperties).toBe(false);
    expect(corpo.properties).toHaveProperty('tipo');
    expect(corpo.properties).toHaveProperty('valor_centavos');
    expect(corpo.properties).toHaveProperty('descricao');
    expect(corpo.required).toEqual(['tipo', 'valor_centavos']);
    expect(operacoes.post.responses).toEqual(
      expect.objectContaining({
        200: expect.objectContaining({
          headers: expect.objectContaining({ 'Idempotency-Replayed': expect.any(Object) }),
        }),
        201: expect.any(Object),
        400: expect.any(Object),
        401: expect.any(Object),
        409: expect.any(Object),
      }),
    );

    expect(operacoes.get.security).toEqual([{ bearerFicticio: [] }]);
    const parametros = operacoes.get.parameters.map(
      (parametro: { name: string }) => parametro.name,
    );
    expect(parametros).toEqual(expect.arrayContaining(['pagina', 'limite']));
    expect(operacoes.get.responses).toEqual(
      expect.objectContaining({
        200: expect.any(Object),
        400: expect.any(Object),
        401: expect.any(Object),
      }),
    );
  });

  it('mantém a autenticação antes da validação de entrada', async () => {
    const resposta = await servidor.inject({
      method: 'POST',
      url: '/api/v1/lancamentos',
      payload: {},
    });
    expect(resposta.statusCode).toBe(401);
    expect(resposta.json().erro.codigo).toBe('NAO_AUTENTICADO');
  });
});
