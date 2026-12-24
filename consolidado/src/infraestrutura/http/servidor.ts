import Fastify, { type FastifyInstance } from 'fastify';
import type { NivelLog } from '../../configuracao/ambiente';
import { opcoesLogger } from '../../configuracao/logger';
import type { SaldoDiario } from '../../dominio/saldo-diario';
import { esquemaParametrosData } from '../../dominio/validacao';
import { autenticarRequisicao } from './autenticacao';
import { gerarIdCorrelacao, validarIdCorrelacao } from './correlacao';
import { documentacaoRotas, documentarRota, registrarDocumentacao } from './documentacao';
import { registrarTratamentoDeErros, validarEntrada } from './erros';

export interface ParametrosConsultaSaldo {
  idComerciante: string;
  data: string;
}

export interface DependenciasServidorConsolidado {
  consultarSaldoDiario: (parametros: ParametrosConsultaSaldo) => Promise<SaldoDiario>;
  verificarBanco: () => Promise<void>;
  obterStatusRabbitmq: () => 'ok' | 'indisponivel';
  nivelLog: NivelLog | false;
}

function serializarSaldoDiario(saldo: SaldoDiario) {
  return {
    data: saldo.data,
    total_creditos_centavos: saldo.totalCreditosCentavos,
    total_debitos_centavos: saldo.totalDebitosCentavos,
    saldo_centavos: saldo.saldoCentavos,
    atualizado_em: saldo.atualizadoEm ? saldo.atualizadoEm.toISOString() : null,
  };
}

export function criarServidor(dependencias: DependenciasServidorConsolidado): FastifyInstance {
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
      servico: 'consolidado',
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
          servico: 'consolidado',
          verificacoes: { banco, rabbitmq },
        });
      },
    );

    instancia.get(
      '/api/v1/saldos-diarios/:data',
      {
        preHandler: autenticarRequisicao,
        config: documentarRota(documentacaoRotas.consultarSaldoDiario),
      },
      async (requisicao) => {
        const parametros = validarEntrada(esquemaParametrosData, requisicao.params);
        const saldo = await dependencias.consultarSaldoDiario({
          idComerciante: requisicao.idComerciante,
          data: parametros.data,
        });
        return serializarSaldoDiario(saldo);
      },
    );
  });

  return servidor;
}
