import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import type { FastifyInstance, FastifySchema } from 'fastify';
import { z } from 'zod';
import { esquemaParametrosData } from '../../dominio/validacao';

const esquemaErro = {
  type: 'object',
  required: ['erro'],
  properties: {
    erro: {
      type: 'object',
      required: ['codigo', 'mensagem', 'id_correlacao'],
      properties: {
        codigo: { type: 'string', description: 'Código do erro' },
        mensagem: { type: 'string', description: 'Mensagem legível do erro' },
        detalhes: {
          type: 'array',
          description: 'Detalhes de validação quando aplicável',
          items: {
            type: 'object',
            required: ['caminho', 'mensagem'],
            properties: {
              caminho: { type: 'string' },
              mensagem: { type: 'string' },
            },
          },
        },
        id_correlacao: { type: 'string', description: 'Identificador de correlação da requisição' },
      },
    },
  },
};

const esquemaSaldoDiario = {
  type: 'object',
  required: [
    'data',
    'total_creditos_centavos',
    'total_debitos_centavos',
    'saldo_centavos',
    'atualizado_em',
  ],
  properties: {
    data: { type: 'string', format: 'date' },
    total_creditos_centavos: { type: 'integer' },
    total_debitos_centavos: { type: 'integer' },
    saldo_centavos: {
      type: 'integer',
      description: 'total_creditos_centavos menos total_debitos_centavos',
    },
    atualizado_em: {
      anyOf: [{ type: 'string', format: 'date-time' }, { type: 'null' }],
      description:
        'Data e hora da última atualização da projeção ou null quando não há lançamentos',
    },
  },
};

const esquemaHealth = {
  type: 'object',
  required: ['status', 'servico'],
  properties: {
    status: { type: 'string', enum: ['ok'] },
    servico: { type: 'string', enum: ['consolidado'] },
  },
};

const esquemaReady = {
  type: 'object',
  required: ['status', 'servico', 'verificacoes'],
  properties: {
    status: { type: 'string', enum: ['ok', 'indisponivel'] },
    servico: { type: 'string', enum: ['consolidado'] },
    verificacoes: {
      type: 'object',
      required: ['banco', 'rabbitmq'],
      properties: {
        banco: { type: 'string', enum: ['ok', 'erro'] },
        rabbitmq: { type: 'string', enum: ['ok', 'indisponivel'] },
      },
    },
  },
};

function resposta(descricao: string, schema: Record<string, unknown>) {
  return {
    description: descricao,
    content: {
      'application/json': { schema },
    },
  };
}

const respostaErro = (descricao: string) => resposta(descricao, esquemaErro);

const documentacaoHealth: FastifySchema = {
  operationId: 'healthConsolidado',
  summary: 'Liveness do serviço',
  tags: ['operacional'],
  response: {
    200: resposta('Serviço vivo', esquemaHealth),
  },
};

const documentacaoReady: FastifySchema = {
  operationId: 'readyConsolidado',
  summary: 'Readiness do serviço',
  description:
    'Depende apenas do banco do próprio serviço. O status do RabbitMQ é informativo e não reprova a readiness.',
  tags: ['operacional'],
  response: {
    200: resposta('Serviço pronto', esquemaReady),
    503: resposta('Banco indisponível', esquemaReady),
  },
};

const documentacaoConsultarSaldoDiario: FastifySchema = {
  operationId: 'consultarSaldoDiario',
  summary: 'Consulta o saldo diário consolidado',
  description:
    'Retorna os totais do dia para o comerciante autenticado. Dia sem lançamentos retorna 200 com totais zero e atualizado_em null. O id_comerciante vem exclusivamente do JWT.',
  tags: ['saldos-diarios'],
  security: [{ bearerFicticio: [] }],
  headers: {
    type: 'object',
    properties: {
      'X-Correlation-Id': {
        type: 'string',
        minLength: 1,
        maxLength: 128,
        pattern: '^[A-Za-z0-9._:-]+$',
        description:
          'Opcional; validado quando presente, gerado quando ausente e ecoado na resposta e nos logs',
      },
    },
  },
  params: esquemaJson(esquemaParametrosData),
  response: {
    200: resposta('Saldo diário consolidado', esquemaSaldoDiario),
    400: respostaErro('Requisição inválida'),
    401: respostaErro('Token ausente ou inválido'),
    500: respostaErro('Erro interno'),
  },
};

function esquemaJson(esquema: z.ZodType): Record<string, unknown> {
  const json = z.toJSONSchema(esquema, { io: 'input' }) as Record<string, unknown>;
  delete json.$schema;
  return json;
}

export function documentarRota(schema: FastifySchema) {
  return {
    swaggerTransform: ({ url }: { url: string }) => ({ schema, url }),
  };
}

export function registrarDocumentacao(servidor: FastifyInstance): void {
  void servidor.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: {
        title: 'Serviço de Consolidado',
        description: 'API de consulta de saldos diários consolidados por comerciante.',
        version: '1.0.0',
      },
      tags: [
        { name: 'saldos-diarios', description: 'Consulta de saldos diários consolidados' },
        { name: 'operacional', description: 'Liveness e readiness do serviço' },
      ],
      components: {
        securitySchemes: {
          bearerFicticio: {
            type: 'http',
            scheme: 'bearer',
            bearerFormat: 'JWT',
            description:
              'JWT fictício no formato header.payload.assinatura com claim id_comerciante (UUID) no payload. No MVP a assinatura e a expiração não são validadas.',
          },
        },
      },
    },
  });

  void servidor.register(swaggerUi, {
    routePrefix: '/docs',
    uiConfig: {
      docExpansion: 'list',
      persistAuthorization: true,
    },
  });
}

export const documentacaoRotas = {
  health: documentacaoHealth,
  ready: documentacaoReady,
  consultarSaldoDiario: documentacaoConsultarSaldoDiario,
};
