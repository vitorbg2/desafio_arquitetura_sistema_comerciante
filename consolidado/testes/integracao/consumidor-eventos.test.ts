import * as amqp from 'amqplib';
import type { ChannelModel, ConfirmChannel } from 'amqplib';
import { randomUUID } from 'node:crypto';
import type { Logger } from 'pino';
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { processarEventoLancamento } from '../../src/aplicacao/processar-evento-lancamento';
import { criarLogger } from '../../src/configuracao/logger';
import { RepositorioSaldoDiarioPostgres } from '../../src/infraestrutura/banco/repositorio-saldo-diario';
import { ConsumidorEventos } from '../../src/infraestrutura/mensageria/consumidor-eventos';
import type { TopologiaMensageria } from '../../src/infraestrutura/mensageria/topologia';
import {
  aguardar,
  limparBancoTeste,
  prepararBancoTeste,
  URL_RABBITMQ_TESTE,
} from '../auxiliares/banco-teste';
import { criarEventoLancamento } from '../auxiliares/evento';

const ID_COMERCIANTE = '11111111-1111-4111-8111-111111111111';
const logger = criarLogger('silent');

let pool: Pool;
let repositorio: RepositorioSaldoDiarioPostgres;
let conexaoAdmin: ChannelModel;
let canalAdmin: ConfirmChannel;

function criarTopologiaTeste(): TopologiaMensageria {
  const sufixo = randomUUID().slice(0, 8);
  return {
    nomeExchange: `lancamentos.eventos.teste.${sufixo}`,
    chaveRotaLancamentoCriado: 'lancamento.criado.v1',
    nomeFila: `consolidado.lancamentos.teste.${sufixo}`,
    nomeFilaRetry: `consolidado.lancamentos.teste.${sufixo}.retry`,
    nomeFilaDlq: `consolidado.lancamentos.teste.${sufixo}.dlq`,
    atrasoRetryMs: 100,
  };
}

async function publicarMensagem(
  topologia: TopologiaMensageria,
  conteudo: string,
  propriedades: { messageId?: string; correlationId?: string } = {},
): Promise<void> {
  canalAdmin.publish(
    topologia.nomeExchange,
    topologia.chaveRotaLancamentoCriado,
    Buffer.from(conteudo, 'utf8'),
    {
      persistent: true,
      contentType: 'application/json',
      ...propriedades,
    },
  );
  await canalAdmin.waitForConfirms();
}

async function publicarEvento(
  topologia: TopologiaMensageria,
  evento: unknown,
  propriedades: { messageId?: string; correlationId?: string } = {},
): Promise<void> {
  await publicarMensagem(topologia, JSON.stringify(evento), propriedades);
}

async function limparTopologia(topologia: TopologiaMensageria): Promise<void> {
  await canalAdmin.deleteQueue(topologia.nomeFilaDlq).catch(() => undefined);
  await canalAdmin.deleteQueue(topologia.nomeFilaRetry).catch(() => undefined);
  await canalAdmin.deleteQueue(topologia.nomeFila).catch(() => undefined);
  await canalAdmin.deleteExchange(topologia.nomeExchange).catch(() => undefined);
}

function criarConsumidor(
  topologia: TopologiaMensageria,
  processarEvento: (entrada: unknown) => Promise<'processado' | 'duplicado'>,
  maxTentativas = 5,
  loggerConsumidor: Logger = logger,
) {
  return new ConsumidorEventos({
    urlRabbitmq: URL_RABBITMQ_TESTE,
    processarEvento,
    logger: loggerConsumidor,
    prefetch: 5,
    maxTentativas,
    topologia,
    atrasoReconexaoMs: 50,
  });
}

function criarLoggerCaptura() {
  const linhas: Record<string, unknown>[] = [];
  const loggerCaptura = criarLogger('debug', {
    write(linha: string) {
      linhas.push(JSON.parse(linha) as Record<string, unknown>);
    },
  });
  return { logger: loggerCaptura, linhas };
}

beforeAll(async () => {
  pool = await prepararBancoTeste();
  repositorio = new RepositorioSaldoDiarioPostgres(pool);
  conexaoAdmin = await amqp.connect(URL_RABBITMQ_TESTE);
  canalAdmin = await conexaoAdmin.createConfirmChannel();
});

afterAll(async () => {
  await canalAdmin.close().catch(() => undefined);
  await conexaoAdmin.close().catch(() => undefined);
  await pool.end();
});

beforeEach(async () => {
  await limparBancoTeste(pool);
});

describe('consumidor de eventos RabbitMQ', () => {
  it('processa evento válido, atualiza a projeção e ignora duplicata', async () => {
    const topologia = criarTopologiaTeste();
    const consumidor = criarConsumidor(topologia, (entrada) =>
      processarEventoLancamento(repositorio, entrada),
    );

    try {
      consumidor.iniciar();
      await aguardar(() => consumidor.estaConectado());

      const evento = criarEventoLancamento({
        dados: { tipo: 'credito', valor_centavos: 15000 },
      });
      await publicarEvento(topologia, evento, {
        messageId: evento.id_evento,
        correlationId: evento.id_correlacao,
      });

      await aguardar(async () => {
        const saldo = await repositorio.consultarSaldo(ID_COMERCIANTE, '2026-12-24');
        return saldo?.totalCreditosCentavos === 15000;
      });

      await publicarEvento(topologia, evento, {
        messageId: evento.id_evento,
        correlationId: evento.id_correlacao,
      });
      await new Promise((resolve) => setTimeout(resolve, 250));

      const saldo = await repositorio.consultarSaldo(ID_COMERCIANTE, '2026-12-24');
      expect(saldo).toMatchObject({
        totalCreditosCentavos: 15000,
        totalDebitosCentavos: 0,
        saldoCentavos: 15000,
      });
      const processados = await pool.query('SELECT count(*) FROM consolidado.eventos_processados');
      expect(Number(processados.rows[0].count)).toBe(1);
    } finally {
      await consumidor.parar();
      await limparTopologia(topologia);
    }
  });

  it('envia payload inválido para a DLQ sem atualizar a projeção', async () => {
    const topologia = criarTopologiaTeste();
    const consumidor = criarConsumidor(topologia, (entrada) =>
      processarEventoLancamento(repositorio, entrada),
    );

    try {
      consumidor.iniciar();
      await aguardar(() => consumidor.estaConectado());

      await publicarMensagem(topologia, '{json-invalido');
      await publicarEvento(topologia, { tipo_evento: 'desconhecido' });

      await aguardar(async () => {
        const fila = await canalAdmin.checkQueue(topologia.nomeFilaDlq);
        return fila.messageCount >= 2;
      });

      const primeira = await canalAdmin.get(topologia.nomeFilaDlq, { noAck: true });
      const segunda = await canalAdmin.get(topologia.nomeFilaDlq, { noAck: true });
      expect(primeira).not.toBe(false);
      expect(segunda).not.toBe(false);
      if (primeira && segunda) {
        const motivos = [
          primeira.properties.headers?.['x-motivo-dlq'],
          segunda.properties.headers?.['x-motivo-dlq'],
        ];
        expect(motivos).toContain('json_invalido');
        expect(motivos).toContain('evento_invalido');
      }

      const saldos = await pool.query('SELECT count(*) FROM consolidado.saldos_diarios');
      expect(Number(saldos.rows[0].count)).toBe(0);
      const processados = await pool.query('SELECT count(*) FROM consolidado.eventos_processados');
      expect(Number(processados.rows[0].count)).toBe(0);
    } finally {
      await consumidor.parar();
      await limparTopologia(topologia);
    }
  });

  it('reenvia para retry em falha transitória e processa ao recuperar', async () => {
    const topologia = criarTopologiaTeste();
    const { logger: loggerCaptura, linhas } = criarLoggerCaptura();
    let tentativas = 0;
    const consumidor = criarConsumidor(
      topologia,
      async (entrada) => {
        tentativas += 1;
        if (tentativas === 1) {
          throw new Error('falha transitória');
        }
        return processarEventoLancamento(repositorio, entrada);
      },
      5,
      loggerCaptura,
    );

    try {
      consumidor.iniciar();
      await aguardar(() => consumidor.estaConectado());

      const evento = criarEventoLancamento({
        dados: { tipo: 'debito', valor_centavos: 2500 },
      });
      await publicarEvento(topologia, evento, { messageId: evento.id_evento });

      await aguardar(async () => {
        const saldo = await repositorio.consultarSaldo(ID_COMERCIANTE, '2026-12-24');
        return saldo?.totalDebitosCentavos === 2500;
      }, 6000);

      expect(tentativas).toBe(2);
      const saldo = await repositorio.consultarSaldo(ID_COMERCIANTE, '2026-12-24');
      expect(saldo).toMatchObject({ saldoCentavos: -2500 });
      const logRetry = linhas.find(
        (linha) => linha.msg === 'falha ao processar evento; encaminhando para retry',
      );
      expect(logRetry).toMatchObject({
        id_correlacao: evento.id_correlacao,
        messageId: evento.id_evento,
        tentativa: 1,
        filaDestino: topologia.nomeFilaRetry,
        erro: { message: 'falha transitória' },
      });
    } finally {
      await consumidor.parar();
      await limparTopologia(topologia);
    }
  });

  it('envia para a DLQ após esgotar as tentativas', async () => {
    const topologia = criarTopologiaTeste();
    const { logger: loggerCaptura, linhas } = criarLoggerCaptura();
    const consumidor = criarConsumidor(
      topologia,
      async () => {
        throw new Error('falha permanente de banco');
      },
      2,
      loggerCaptura,
    );

    try {
      consumidor.iniciar();
      await aguardar(() => consumidor.estaConectado());

      const evento = criarEventoLancamento();
      await publicarEvento(topologia, evento, { messageId: evento.id_evento });

      await aguardar(async () => {
        const fila = await canalAdmin.checkQueue(topologia.nomeFilaDlq);
        return fila.messageCount >= 1;
      }, 6000);

      const mensagemDlq = await canalAdmin.get(topologia.nomeFilaDlq, { noAck: true });
      expect(mensagemDlq).not.toBe(false);
      if (mensagemDlq) {
        expect(mensagemDlq.properties.headers?.['x-motivo-dlq']).toBe(
          'maximo_tentativas_excedido',
        );
        expect(mensagemDlq.properties.headers?.['x-retry-count']).toBe(2);
        expect(mensagemDlq.properties.messageId).toBe(evento.id_evento);
        expect(JSON.parse(mensagemDlq.content.toString('utf8'))).toEqual(evento);
      }

      const logDlq = linhas.find(
        (linha) => linha.msg === 'máximo de tentativas excedido; encaminhando para DLQ',
      );
      expect(logDlq).toMatchObject({
        id_correlacao: evento.id_correlacao,
        messageId: evento.id_evento,
        motivo: 'maximo_tentativas_excedido',
        tentativa: 2,
        filaDestino: topologia.nomeFilaDlq,
        erro: { message: 'falha permanente de banco' },
      });

      const processados = await pool.query('SELECT count(*) FROM consolidado.eventos_processados');
      expect(Number(processados.rows[0].count)).toBe(0);
    } finally {
      await consumidor.parar();
      await limparTopologia(topologia);
    }
  });
});
