import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import type { FastifyInstance, FastifySchema } from 'fastify';
import { z } from 'zod';
import {
  esquemaConsultaParametros,
  esquemaCriarLancamentoDocumentacao,
} from '../../dominio/validacao';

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

const esquemaLancamento = {
  type: 'object',
  required: ['id', 'tipo', 'valor_centavos', 'descricao', 'data_lancamento', 'data_competencia'],
  properties: {
    id: { type: 'string', format: 'uuid' },
    tipo: { type: 'string', enum: ['credito', 'debito'] },
    valor_centavos: { type: 'integer', description: 'Valor em centavos' },
    descricao: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    data_lancamento: {
      type: 'string',
      format: 'date-time',
      description: 'Data e hora do registro em UTC, definidas pelo servidor',
    },
    data_competencia: {
      type: 'string',
      format: 'date',
      description: 'Dia UTC de competência, definido pelo servidor',
    },
  },
};

const esquemaListaLancamentos = {
  type: 'object',
  required: ['itens', 'proxima_pagina'],
  properties: {
    itens: { type: 'array', items: esquemaLancamento },
    proxima_pagina: {
      anyOf: [{ type: 'integer' }, { type: 'null' }],
      description: 'Número da próxima página ou null quando não há mais resultados',
    },
  },
};

const esquemaHealth = {
  type: 'object',
  required: ['status', 'servico'],
  properties: {
    status: { type: 'string', enum: ['ok'] },
    servico: { type: 'string', enum: ['lancamentos'] },
  },
};

const esquemaReady = {
  type: 'object',
  required: ['status', 'servico', 'verificacoes'],
  properties: {
    status: { type: 'string', enum: ['ok', 'indisponivel'] },
    servico: { type: 'string', enum: ['lancamentos'] },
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

const cabecalhoCorrelacao = {
  type: 'string',
  minLength: 1,
  maxLength: 128,
  pattern: '^[A-Za-z0-9._:-]+$',
  description:
    'Opcional; validado quando presente, gerado quando ausente e ecoado na resposta, logs e eventos',
};

function resposta(
  descricao: string,
  schema: Record<string, unknown>,
  headers?: Record<string, unknown>,
) {
  return {
    description: descricao,
    ...(headers ? { headers } : {}),
    content: {
      'application/json': { schema },
    },
  };
}

const respostaErro = (descricao: string) => resposta(descricao, esquemaErro);

const documentacaoHealth: FastifySchema = {
  operationId: 'healthLancamentos',
  summary: 'Liveness do serviço',
  tags: ['operacional'],
  response: {
    200: resposta('Serviço vivo', esquemaHealth),
  },
};

const documentacaoReady: FastifySchema = {
  operationId: 'readyLancamentos',
  summary: 'Readiness do serviço',
  description:
    'Depende apenas do banco do próprio serviço. O status do RabbitMQ é informativo e não reprova a readiness.',
  tags: ['operacional'],
  response: {
    200: resposta('Serviço pronto', esquemaReady),
    503: resposta('Banco indisponível', esquemaReady),
  },
};

const documentacaoCriarLancamento: FastifySchema = {
  operationId: 'registrarLancamento',
  summary: 'Registra um lançamento financeiro',
  description:
    'Registra crédito ou débito de forma idempotente por comerciante. A mesma Idempotency-Key com o mesmo payload retorna 200 com o lançamento existente e o header Idempotency-Replayed: true; payload diferente retorna 409. Datas e id_comerciante são definidos pelo servidor e não podem ser enviados.',
  tags: ['lancamentos'],
  security: [{ bearerFicticio: [] }],
  headers: {
    type: 'object',
    required: ['Idempotency-Key'],
    properties: {
      'Idempotency-Key': {
        type: 'string',
        minLength: 1,
        maxLength: 128,
        description: 'Chave de idempotência única por comerciante',
      },
      'X-Correlation-Id': cabecalhoCorrelacao,
    },
  },
  body: esquemaJson(esquemaCriarLancamentoDocumentacao),
  response: {
    201: resposta('Lançamento criado', esquemaLancamento),
    200: resposta('Replay idempotente do lançamento existente', esquemaLancamento, {
      'Idempotency-Replayed': {
        type: 'string',
        enum: ['true'],
        description: 'Presente e igual a true quando a requisição é um replay idempotente',
      },
    }),
    400: respostaErro('Requisição inválida'),
    401: respostaErro('Token ausente ou inválido'),
    409: respostaErro('Conflito de idempotência'),
    500: respostaErro('Erro interno'),
  },
};

const documentacaoConsultarLancamentos: FastifySchema = {
  operationId: 'consultarLancamentos',
  summary: 'Lista lançamentos do comerciante autenticado',
  description:
    'Paginação por offset ordenada por data_lancamento DESC, id DESC. Não suporta filtros de período.',
  tags: ['lancamentos'],
  security: [{ bearerFicticio: [] }],
  headers: {
    type: 'object',
    properties: {
      'X-Correlation-Id': cabecalhoCorrelacao,
    },
  },
  querystring: esquemaJson(esquemaConsultaParametros),
  response: {
    200: resposta('Página de lançamentos', esquemaListaLancamentos),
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
        title: 'Serviço de Lançamentos',
        description:
          'API de registro e consulta de lançamentos financeiros com idempotência, dados imutáveis e isolamento por comerciante.',
        version: '1.0.0',
      },
      tags: [
        { name: 'lancamentos', description: 'Registro e consulta de lançamentos financeiros' },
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
  criarLancamento: documentacaoCriarLancamento,
  consultarLancamentos: documentacaoConsultarLancamentos,
};
