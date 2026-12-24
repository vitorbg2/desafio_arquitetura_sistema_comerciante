import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { criarServidor } from '../../src/infraestrutura/http/servidor';

let servidor: FastifyInstance;

beforeAll(async () => {
  servidor = criarServidor({
    consultarSaldoDiario: async () => {
      throw new Error('não deveria ser chamado');
    },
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
    expect(spec.info.title).toBe('Serviço de Consolidado');
    expect(Object.keys(spec.paths)).toEqual(
      expect.arrayContaining(['/health', '/ready', '/api/v1/saldos-diarios/{data}']),
    );
    expect(Object.keys(spec.paths)).toHaveLength(3);
    expect(spec.components.securitySchemes.bearerFicticio).toMatchObject({
      type: 'http',
      scheme: 'bearer',
    });
  });

  it('documenta parâmetros, respostas e segurança da consulta de saldo diário', async () => {
    const resposta = await servidor.inject({ method: 'GET', url: '/docs/json' });
    const spec = resposta.json();
    const operacao = spec.paths['/api/v1/saldos-diarios/{data}'].get;

    expect(operacao.security).toEqual([{ bearerFicticio: [] }]);
    const parametros = operacao.parameters.map((parametro: { name: string }) => parametro.name);
    expect(parametros).toEqual(expect.arrayContaining(['data', 'X-Correlation-Id']));
    const parametroData = operacao.parameters.find(
      (parametro: { name: string }) => parametro.name === 'data',
    );
    expect(parametroData.required).toBe(true);
    expect(parametroData.schema.pattern).toBe('^\\d{4}-\\d{2}-\\d{2}$');
    expect(operacao.responses).toEqual(
      expect.objectContaining({
        200: expect.any(Object),
        400: expect.any(Object),
        401: expect.any(Object),
      }),
    );
    expect(operacao.responses[200].content['application/json'].schema.properties).toHaveProperty(
      'atualizado_em',
    );
  });

  it('mantém a autenticação antes da validação de entrada', async () => {
    const resposta = await servidor.inject({
      method: 'GET',
      url: '/api/v1/saldos-diarios/2026-02-30',
    });
    expect(resposta.statusCode).toBe(401);
    expect(resposta.json().erro.codigo).toBe('NAO_AUTENTICADO');
  });
});
