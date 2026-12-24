import * as amqp from 'amqplib';
import type { ChannelModel, ConfirmChannel } from 'amqplib';
import { randomUUID } from 'node:crypto';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PublicadorEventosRabbitMQ } from '../../src/infraestrutura/mensageria/publicador-eventos';
import type { TopologiaMensageria } from '../../src/infraestrutura/mensageria/topologia';
import { URL_RABBITMQ_TESTE } from '../auxiliares/banco-teste';

const sufixo = randomUUID().slice(0, 8);
const topologiaTeste: TopologiaMensageria = {
  nomeExchange: `lancamentos.eventos.teste.${sufixo}`,
  chaveRotaLancamentoCriado: 'lancamento.criado.v1',
  nomeFila: `consolidado.lancamentos.teste.${sufixo}`,
  nomeFilaRetry: `consolidado.lancamentos.teste.${sufixo}.retry`,
  nomeFilaDlq: `consolidado.lancamentos.teste.${sufixo}.dlq`,
  atrasoRetryMs: 5000,
};

let conexao: ChannelModel;
let canal: ConfirmChannel;

beforeAll(async () => {
  conexao = await amqp.connect(URL_RABBITMQ_TESTE);
  canal = await conexao.createConfirmChannel();
});

afterAll(async () => {
  await canal.deleteQueue(topologiaTeste.nomeFilaDlq).catch(() => undefined);
  await canal.deleteQueue(topologiaTeste.nomeFilaRetry).catch(() => undefined);
  await canal.deleteQueue(topologiaTeste.nomeFila).catch(() => undefined);
  await canal.deleteExchange(topologiaTeste.nomeExchange).catch(() => undefined);
  await canal.close().catch(() => undefined);
  await conexao.close().catch(() => undefined);
});

describe('publicador de eventos RabbitMQ', () => {
  it('declara a topologia e publica evento persistente com confirmação', async () => {
    const publicador = new PublicadorEventosRabbitMQ({
      urlRabbitmq: URL_RABBITMQ_TESTE,
      logger: pino({ level: 'silent' }),
      topologia: topologiaTeste,
    });
    const idEvento = randomUUID();
    const idCorrelacao = randomUUID();
    const conteudo = {
      id_evento: idEvento,
      tipo_evento: 'lancamento.criado.v1',
      ocorrido_em: '2026-12-24T12:00:00.000Z',
      id_correlacao: idCorrelacao,
      dados: {
        id_lancamento: randomUUID(),
        id_comerciante: '11111111-1111-4111-8111-111111111111',
        tipo: 'credito',
        valor_centavos: 15000,
        data_lancamento: '2026-12-24T12:00:00.000Z',
        data_competencia: '2026-12-24',
      },
    };

    try {
      await publicador.publicar({
        idEvento,
        tipoEvento: 'lancamento.criado.v1',
        conteudo,
        idCorrelacao,
      });
      expect(publicador.estaConectado()).toBe(true);

      await canal.checkQueue(topologiaTeste.nomeFila);
      await canal.checkQueue(topologiaTeste.nomeFilaRetry);
      await canal.checkQueue(topologiaTeste.nomeFilaDlq);

      const mensagem = await canal.get(topologiaTeste.nomeFila, { noAck: true });
      expect(mensagem).not.toBe(false);
      if (mensagem) {
        expect(JSON.parse(mensagem.content.toString('utf8'))).toEqual(conteudo);
        expect(mensagem.properties.messageId).toBe(idEvento);
        expect(mensagem.properties.correlationId).toBe(idCorrelacao);
        expect(mensagem.properties.deliveryMode).toBe(2);
        expect(mensagem.properties.contentType).toBe('application/json');
      }
    } finally {
      await publicador.fechar();
    }
  });
});
