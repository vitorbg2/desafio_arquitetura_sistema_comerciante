import type { Channel } from 'amqplib';

export interface TopologiaMensageria {
  nomeExchange: string;
  chaveRotaLancamentoCriado: string;
  nomeFila: string;
  nomeFilaRetry: string;
  nomeFilaDlq: string;
  atrasoRetryMs: number;
}

export const TOPOLOGIA_PADRAO: TopologiaMensageria = {
  nomeExchange: 'lancamentos.eventos',
  chaveRotaLancamentoCriado: 'lancamento.criado.v1',
  nomeFila: 'consolidado.lancamentos',
  nomeFilaRetry: 'consolidado.lancamentos.retry',
  nomeFilaDlq: 'consolidado.lancamentos.dlq',
  atrasoRetryMs: 10_000,
};

export async function declararTopologia(
  canal: Channel,
  topologia: TopologiaMensageria = TOPOLOGIA_PADRAO,
): Promise<void> {
  await canal.assertExchange(topologia.nomeExchange, 'topic', { durable: true });
  await canal.assertQueue(topologia.nomeFila, { durable: true });
  await canal.bindQueue(
    topologia.nomeFila,
    topologia.nomeExchange,
    topologia.chaveRotaLancamentoCriado,
  );
  await canal.assertQueue(topologia.nomeFilaRetry, {
    durable: true,
    arguments: {
      'x-message-ttl': topologia.atrasoRetryMs,
      'x-dead-letter-exchange': '',
      'x-dead-letter-routing-key': topologia.nomeFila,
    },
  });
  await canal.assertQueue(topologia.nomeFilaDlq, { durable: true });
}
