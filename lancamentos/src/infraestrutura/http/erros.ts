import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ErroConflitoIdempotencia } from '../../dominio/erros';

export interface DetalheValidacao {
  caminho: string;
  mensagem: string;
}

export class ErroValidacao extends Error {
  constructor(
    public readonly detalhes: DetalheValidacao[],
    mensagem = 'Requisição inválida',
  ) {
    super(mensagem);
    this.name = 'ErroValidacao';
  }
}

export class ErroNaoAutenticado extends Error {
  constructor() {
    super('Token ausente ou inválido');
    this.name = 'ErroNaoAutenticado';
  }
}

export function validarEntrada<Esquema extends z.ZodType>(
  esquema: Esquema,
  dados: unknown,
): z.infer<Esquema> {
  const resultado = esquema.safeParse(dados);
  if (!resultado.success) {
    const detalhes = resultado.error.issues.map((issue) => ({
      caminho: issue.path.map(String).join('.') || 'requisicao',
      mensagem: issue.message,
    }));
    throw new ErroValidacao(detalhes);
  }
  return resultado.data;
}

export function registrarTratamentoDeErros(servidor: FastifyInstance): void {
  servidor.setNotFoundHandler((requisicao, resposta) => {
    return resposta.code(404).send({
      erro: {
        codigo: 'ROTA_NAO_ENCONTRADA',
        mensagem: 'Rota não encontrada',
        id_correlacao: String(requisicao.id),
      },
    });
  });

  servidor.setErrorHandler((erro, requisicao, resposta) => {
    const idCorrelacao = String(requisicao.id);

    if (erro instanceof ErroValidacao) {
      return resposta.code(400).send({
        erro: {
          codigo: 'REQUISICAO_INVALIDA',
          mensagem: erro.message,
          detalhes: erro.detalhes,
          id_correlacao: idCorrelacao,
        },
      });
    }

    if (erro instanceof ErroNaoAutenticado) {
      return resposta.code(401).send({
        erro: {
          codigo: 'NAO_AUTENTICADO',
          mensagem: erro.message,
          id_correlacao: idCorrelacao,
        },
      });
    }

    if (erro instanceof ErroConflitoIdempotencia) {
      return resposta.code(409).send({
        erro: {
          codigo: 'CONFLITO_IDEMPOTENCIA',
          mensagem: erro.message,
          id_correlacao: idCorrelacao,
        },
      });
    }

    const statusCode =
      typeof erro === 'object' &&
      erro !== null &&
      'statusCode' in erro &&
      typeof erro.statusCode === 'number'
        ? erro.statusCode
        : 500;

    if (statusCode === 400) {
      return resposta.code(400).send({
        erro: {
          codigo: 'REQUISICAO_INVALIDA',
          mensagem: 'Requisição inválida',
          id_correlacao: idCorrelacao,
        },
      });
    }

    requisicao.log.error({ erro }, 'erro inesperado');
    return resposta.code(500).send({
      erro: {
        codigo: 'ERRO_INTERNO',
        mensagem: 'Erro interno',
        id_correlacao: idCorrelacao,
      },
    });
  });
}
