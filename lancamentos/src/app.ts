import type { FastifyInstance } from 'fastify';
import { Pool } from 'pg';
import type { Logger } from 'pino';
import type { Ambiente } from './configuracao/ambiente';
import { criarLogger } from './configuracao/logger';
import { consultarLancamentos } from './aplicacao/consultar-lancamentos';
import { registrarLancamento } from './aplicacao/registrar-lancamento';
import { RepositorioLancamentosPostgres } from './infraestrutura/banco/repositorio-lancamentos';
import { criarServidor } from './infraestrutura/http/servidor';
import { PublicadorEventosRabbitMQ } from './infraestrutura/mensageria/publicador-eventos';
import { WorkerOutbox } from './infraestrutura/mensageria/worker-outbox';

export interface AplicacaoLancamentos {
  servidor: FastifyInstance;
  worker: WorkerOutbox;
  pool: Pool;
  publicador: PublicadorEventosRabbitMQ;
  logger: Logger;
  encerrar(): Promise<void>;
}

export function criarAplicacao(ambiente: Ambiente): AplicacaoLancamentos {
  const logger = criarLogger(ambiente.NIVEL_LOG);
  const pool = new Pool({ connectionString: ambiente.URL_BANCO });
  const repositorio = new RepositorioLancamentosPostgres(pool);
  const publicador = new PublicadorEventosRabbitMQ({
    urlRabbitmq: ambiente.URL_RABBITMQ,
    logger,
  });

  const servidor = criarServidor({
    registrarLancamento: (parametros) => registrarLancamento(repositorio, parametros),
    consultarLancamentos: (parametros) => consultarLancamentos(repositorio, parametros),
    verificarBanco: async () => {
      await pool.query('SELECT 1');
    },
    obterStatusRabbitmq: () => (publicador.estaConectado() ? 'ok' : 'indisponivel'),
    nivelLog: ambiente.NIVEL_LOG,
  });

  const worker = new WorkerOutbox({
    pool,
    publicador,
    logger,
    intervaloMs: ambiente.INTERVALO_POLLING_OUTBOX_MS,
    tamanhoLote: ambiente.TAMANHO_LOTE_OUTBOX,
  });

  return {
    servidor,
    worker,
    pool,
    publicador,
    logger,
    async encerrar() {
      await worker.parar();
      await servidor.close();
      await publicador.fechar();
      await pool.end();
    },
  };
}
