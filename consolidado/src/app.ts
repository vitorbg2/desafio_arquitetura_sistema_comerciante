import type { FastifyInstance } from 'fastify';
import { Pool } from 'pg';
import type { Logger } from 'pino';
import type { Ambiente } from './configuracao/ambiente';
import { criarLogger } from './configuracao/logger';
import { consultarSaldoDiario } from './aplicacao/consultar-saldo-diario';
import { processarEventoLancamento } from './aplicacao/processar-evento-lancamento';
import { RepositorioSaldoDiarioPostgres } from './infraestrutura/banco/repositorio-saldo-diario';
import { criarServidor } from './infraestrutura/http/servidor';
import { ConsumidorEventos } from './infraestrutura/mensageria/consumidor-eventos';

export interface AplicacaoConsolidado {
  servidor: FastifyInstance;
  consumidor: ConsumidorEventos;
  pool: Pool;
  logger: Logger;
  encerrar(): Promise<void>;
}

export function criarAplicacao(ambiente: Ambiente): AplicacaoConsolidado {
  const logger = criarLogger(ambiente.NIVEL_LOG);
  const pool = new Pool({ connectionString: ambiente.URL_BANCO });
  const projecao = new RepositorioSaldoDiarioPostgres(pool);
  const consumidor = new ConsumidorEventos({
    urlRabbitmq: ambiente.URL_RABBITMQ,
    processarEvento: (entrada) => processarEventoLancamento(projecao, entrada),
    logger,
    prefetch: ambiente.PREFETCH_CONSUMIDOR,
    maxTentativas: ambiente.MAX_TENTATIVAS_CONSUMIDOR,
  });

  const servidor = criarServidor({
    consultarSaldoDiario: (parametros) =>
      consultarSaldoDiario(projecao, parametros.idComerciante, parametros.data),
    verificarBanco: async () => {
      await pool.query('SELECT 1');
    },
    obterStatusRabbitmq: () => (consumidor.estaConectado() ? 'ok' : 'indisponivel'),
    nivelLog: ambiente.NIVEL_LOG,
  });

  return {
    servidor,
    consumidor,
    pool,
    logger,
    async encerrar() {
      await consumidor.parar();
      await servidor.close();
      await pool.end();
    },
  };
}
