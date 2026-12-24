import Fastify, { type FastifyInstance } from 'fastify';
import type { NivelLog } from '../../configuracao/ambiente';
import { opcoesLogger } from '../../configuracao/logger';
import type { Lancamento } from '../../dominio/lancamento';
import { esquemaConsultaParametros, esquemaCriarLancamento } from '../../dominio/validacao';
import type {
  ParametrosConsultarLancamentos,
  ParametrosRegistrarLancamento,
  ResultadoConsultarLancamentos,
  ResultadoRegistrarLancamento,
} from '../../aplicacao/portas';
import { autenticarRequisicao } from './autenticacao';
import { gerarIdCorrelacao, validarIdCorrelacao } from './correlacao';
import { documentacaoRotas, documentarRota, registrarDocumentacao } from './documentacao';
import { ErroValidacao, registrarTratamentoDeErros, validarEntrada } from './erros';

export interface DependenciasServidorLancamentos {
  registrarLancamento: (
    parametros: ParametrosRegistrarLancamento,
  ) => Promise<ResultadoRegistrarLancamento>;
  consultarLancamentos: (
    parametros: ParametrosConsultarLancamentos,
  ) => Promise<ResultadoConsultarLancamentos>;
  verificarBanco: () => Promise<void>;
  obterStatusRabbitmq: () => 'ok' | 'indisponivel';
  nivelLog: NivelLog | false;
}

function serializarLancamento(lancamento: Lancamento) {
  return {
    id: lancamento.id,
    tipo: lancamento.tipo,
    valor_centavos: lancamento.valorCentavos,
    descricao: lancamento.descricao,
    data_lancamento: lancamento.dataLancamento.toISOString(),
    data_competencia: lancamento.dataCompetencia,
  };
}

export function criarServidor(dependencias: DependenciasServidorLancamentos): FastifyInstance {
  const servidor = Fastify({
    logger: dependencias.nivelLog === false ? false : opcoesLogger(dependencias.nivelLog),
    genReqId: (requisicao) => gerarIdCorrelacao(requisicao.headers['x-correlation-id']),
  });

  servidor.addHook('onRequest', async (requisicao, resposta) => {
    resposta.header('x-correlation-id', String(requisicao.id));
    validarIdCorrelacao(requisicao.headers['x-correlation-id']);
  });

  registrarTratamentoDeErros(servidor);
  registrarDocumentacao(servidor);

  void servidor.register(async (instancia) => {
    instancia.get('/health', { config: documentarRota(documentacaoRotas.health) }, async () => ({
      status: 'ok',
      servico: 'lancamentos',
    }));

    instancia.get(
      '/ready',
      { config: documentarRota(documentacaoRotas.ready) },
      async (_requisicao, resposta) => {
        let banco: 'ok' | 'erro' = 'ok';
        try {
          await dependencias.verificarBanco();
        } catch {
          banco = 'erro';
        }

        let rabbitmq: 'ok' | 'indisponivel';
        try {
          rabbitmq = dependencias.obterStatusRabbitmq();
        } catch {
          rabbitmq = 'indisponivel';
        }

        const pronto = banco === 'ok';
        return resposta.code(pronto ? 200 : 503).send({
          status: pronto ? 'ok' : 'indisponivel',
          servico: 'lancamentos',
          verificacoes: { banco, rabbitmq },
        });
      },
    );

    instancia.post(
      '/api/v1/lancamentos',
      {
        preHandler: autenticarRequisicao,
        config: documentarRota(documentacaoRotas.criarLancamento),
      },
      async (requisicao, resposta) => {
        const chaveBruta = requisicao.headers['idempotency-key'];
        const chaveIdempotencia = typeof chaveBruta === 'string' ? chaveBruta.trim() : '';
        if (chaveIdempotencia.length === 0 || chaveIdempotencia.length > 128) {
          throw new ErroValidacao([
            {
              caminho: 'Idempotency-Key',
              mensagem: 'Cabeçalho obrigatório com 1 a 128 caracteres',
            },
          ]);
        }

        const entrada = validarEntrada(esquemaCriarLancamento, requisicao.body);
        const resultado = await dependencias.registrarLancamento({
          idComerciante: requisicao.idComerciante,
          chaveIdempotencia,
          dados: {
            tipo: entrada.tipo,
            valorCentavos: entrada.valor_centavos,
            descricao: entrada.descricao,
          },
          idCorrelacao: String(requisicao.id),
        });

        if (!resultado.criado) {
          resposta.header('Idempotency-Replayed', 'true');
        }
        return resposta
          .code(resultado.criado ? 201 : 200)
          .send(serializarLancamento(resultado.lancamento));
      },
    );

    instancia.get(
      '/api/v1/lancamentos',
      {
        preHandler: autenticarRequisicao,
        config: documentarRota(documentacaoRotas.consultarLancamentos),
      },
      async (requisicao) => {
        const consulta = validarEntrada(esquemaConsultaParametros, requisicao.query);
        const resultado = await dependencias.consultarLancamentos({
          idComerciante: requisicao.idComerciante,
          pagina: consulta.pagina,
          limite: consulta.limite,
        });
        return {
          itens: resultado.itens.map(serializarLancamento),
          proxima_pagina: resultado.proximaPagina,
        };
      },
    );
  });

  return servidor;
}
