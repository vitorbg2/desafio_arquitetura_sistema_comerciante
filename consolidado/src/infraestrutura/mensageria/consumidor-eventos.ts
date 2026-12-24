import * as amqp from 'amqplib';
import type { ChannelModel, ConfirmChannel, ConsumeMessage } from 'amqplib';
import type { Logger } from 'pino';
import { ErroEventoInvalido } from '../../dominio/erros';
import {
  declararTopologia,
  TOPOLOGIA_PADRAO,
  type TopologiaMensageria,
} from './topologia';

export type ResultadoProcessamentoEvento = 'processado' | 'duplicado';

export interface OpcoesConsumidorEventos {
  urlRabbitmq: string;
  processarEvento: (entrada: unknown) => Promise<ResultadoProcessamentoEvento>;
  logger: Logger;
  prefetch: number;
  maxTentativas: number;
  topologia?: TopologiaMensageria;
  atrasoReconexaoMs?: number;
}

const CABECALHO_TENTATIVAS = 'x-retry-count';
const CABECALHO_MOTIVO_DLQ = 'x-motivo-dlq';

function extrairIdCorrelacao(entrada: unknown): string | undefined {
  if (typeof entrada !== 'object' || entrada === null) {
    return undefined;
  }
  const valor = (entrada as Record<string, unknown>).id_correlacao;
  return typeof valor === 'string' && valor.length > 0 ? valor : undefined;
}

export class ConsumidorEventos {
  private conexao: ChannelModel | null = null;
  private canal: ConfirmChannel | null = null;
  private consumidorTag: string | null = null;
  private temporizadorReconexao: NodeJS.Timeout | null = null;
  private parando = false;
  private iniciado = false;
  private readonly emProcessamento = new Set<Promise<void>>();
  private readonly topologia: TopologiaMensageria;
  private readonly atrasoReconexaoMs: number;

  constructor(private readonly opcoes: OpcoesConsumidorEventos) {
    this.topologia = opcoes.topologia ?? TOPOLOGIA_PADRAO;
    this.atrasoReconexaoMs = opcoes.atrasoReconexaoMs ?? 2000;
  }

  estaConectado(): boolean {
    return this.canal !== null && this.consumidorTag !== null;
  }

  iniciar(): void {
    if (this.iniciado) {
      return;
    }
    this.iniciado = true;
    this.parando = false;
    void this.tentarConectar();
  }

  async parar(): Promise<void> {
    this.parando = true;
    this.iniciado = false;
    if (this.temporizadorReconexao) {
      clearTimeout(this.temporizadorReconexao);
      this.temporizadorReconexao = null;
    }

    const canal = this.canal;
    const tag = this.consumidorTag;
    if (canal && tag) {
      await canal.cancel(tag).catch(() => undefined);
    }

    if (this.emProcessamento.size > 0) {
      await Promise.allSettled([...this.emProcessamento]);
    }

    this.consumidorTag = null;
    this.canal = null;
    const conexao = this.conexao;
    this.conexao = null;
    if (conexao) {
      await conexao.close().catch(() => undefined);
    }
  }

  private async tentarConectar(): Promise<void> {
    if (this.parando) {
      return;
    }
    try {
      await this.conectar();
    } catch (erro) {
      this.opcoes.logger.error({ erro }, 'falha ao conectar consumidor ao RabbitMQ');
      this.agendarReconexao();
    }
  }

  private agendarReconexao(): void {
    if (this.parando || this.temporizadorReconexao) {
      return;
    }
    this.temporizadorReconexao = setTimeout(() => {
      this.temporizadorReconexao = null;
      void this.tentarConectar();
    }, this.atrasoReconexaoMs);
  }

  private async conectar(): Promise<void> {
    const conexao = await amqp.connect(this.opcoes.urlRabbitmq);
    if (this.parando) {
      await conexao.close().catch(() => undefined);
      return;
    }

    this.conexao = conexao;
    conexao.on('error', (erro) => {
      this.opcoes.logger.error({ erro }, 'erro na conexão RabbitMQ do consumidor');
    });
    conexao.on('close', () => {
      if (this.conexao === conexao) {
        this.conexao = null;
        this.canal = null;
        this.consumidorTag = null;
        if (!this.parando) {
          this.agendarReconexao();
        }
      }
    });

    try {
      const canal = await conexao.createConfirmChannel();
      this.canal = canal;
      canal.on('error', (erro) => {
        this.opcoes.logger.error({ erro }, 'erro no canal RabbitMQ do consumidor');
      });
      canal.on('close', () => {
        if (this.canal === canal) {
          this.canal = null;
          this.consumidorTag = null;
          if (!this.parando) {
            this.agendarReconexao();
          }
        }
      });

      await declararTopologia(canal, this.topologia);
      await canal.prefetch(this.opcoes.prefetch);
      const resultado = await canal.consume(
        this.topologia.nomeFila,
        (mensagem) => {
          if (mensagem) {
            this.aoReceberMensagem(mensagem);
          }
        },
        { noAck: false },
      );

      if (this.parando) {
        await canal.cancel(resultado.consumerTag).catch(() => undefined);
        await canal.close().catch(() => undefined);
        await conexao.close().catch(() => undefined);
        return;
      }

      this.consumidorTag = resultado.consumerTag;
      this.opcoes.logger.info(
        { fila: this.topologia.nomeFila },
        'consumidor de eventos conectado',
      );
    } catch (erro) {
      if (this.conexao === conexao) {
        this.conexao = null;
      }
      this.canal = null;
      this.consumidorTag = null;
      await conexao.close().catch(() => undefined);
      throw erro;
    }
  }

  private aoReceberMensagem(mensagem: ConsumeMessage): void {
    const loggerMensagem = this.criarLoggerMensagem(mensagem);
    const promessa = this.processarMensagem(mensagem, loggerMensagem).catch((erro) => {
      loggerMensagem.error({ erro }, 'erro não tratado ao processar mensagem');
    });
    this.emProcessamento.add(promessa);
    void promessa.finally(() => {
      this.emProcessamento.delete(promessa);
    });
  }

  private criarLoggerMensagem(mensagem: ConsumeMessage, entrada?: unknown): Logger {
    const idCorrelacaoEntrada = extrairIdCorrelacao(entrada);
    const idCorrelacaoPropriedade = mensagem.properties.correlationId;
    const idCorrelacao =
      idCorrelacaoEntrada ??
      (typeof idCorrelacaoPropriedade === 'string' && idCorrelacaoPropriedade.length > 0
        ? idCorrelacaoPropriedade
        : undefined);

    return this.opcoes.logger.child({
      messageId: mensagem.properties.messageId,
      ...(idCorrelacao ? { id_correlacao: idCorrelacao } : {}),
    });
  }

  private async processarMensagem(
    mensagem: ConsumeMessage,
    loggerBase: Logger,
  ): Promise<void> {
    let entrada: unknown;
    try {
      entrada = JSON.parse(mensagem.content.toString('utf8'));
    } catch (erro) {
      loggerBase.warn(
        {
          erro,
          motivo: 'json_invalido',
          filaDestino: this.topologia.nomeFilaDlq,
        },
        'payload inválido detectado; encaminhando para DLQ',
      );
      await this.enviarParaDlq(mensagem, 'json_invalido', loggerBase);
      return;
    }

    const loggerMensagem = this.criarLoggerMensagem(mensagem, entrada);
    try {
      const resultado = await this.opcoes.processarEvento(entrada);
      this.confirmarMensagem(mensagem, loggerMensagem);
      if (resultado === 'duplicado') {
        loggerMensagem.debug('evento duplicado ignorado');
      }
    } catch (erro) {
      const tentativasAtuais = this.obterTentativas(mensagem);
      if (erro instanceof ErroEventoInvalido) {
        loggerMensagem.warn(
          {
            erro,
            motivo: 'evento_invalido',
            tentativa: tentativasAtuais,
            filaDestino: this.topologia.nomeFilaDlq,
          },
          'evento inválido detectado; encaminhando para DLQ',
        );
        await this.enviarParaDlq(mensagem, 'evento_invalido', loggerMensagem);
        return;
      }

      if (tentativasAtuais >= this.opcoes.maxTentativas) {
        loggerMensagem.error(
          {
            erro,
            motivo: 'maximo_tentativas_excedido',
            tentativa: tentativasAtuais,
            filaDestino: this.topologia.nomeFilaDlq,
          },
          'máximo de tentativas excedido; encaminhando para DLQ',
        );
        await this.enviarParaDlq(mensagem, 'maximo_tentativas_excedido', loggerMensagem);
        return;
      }

      const proximaTentativa = tentativasAtuais + 1;
      loggerMensagem.warn(
        {
          erro,
          tentativa: proximaTentativa,
          filaDestino: this.topologia.nomeFilaRetry,
        },
        'falha ao processar evento; encaminhando para retry',
      );
      await this.enviarParaRetry(mensagem, proximaTentativa, loggerMensagem);
    }
  }

  private obterTentativas(mensagem: ConsumeMessage): number {
    const valor = mensagem.properties.headers?.[CABECALHO_TENTATIVAS];
    if (typeof valor === 'number' && Number.isInteger(valor) && valor >= 0) {
      return valor;
    }
    if (typeof valor === 'string') {
      const numero = Number(valor);
      if (Number.isInteger(numero) && numero >= 0) {
        return numero;
      }
    }
    return 0;
  }

  private confirmarMensagem(mensagem: ConsumeMessage, loggerMensagem: Logger): void {
    try {
      this.canal?.ack(mensagem);
    } catch (erro) {
      loggerMensagem.error({ erro }, 'falha ao confirmar mensagem');
    }
  }

  private async enviarParaRetry(
    mensagem: ConsumeMessage,
    proximaTentativa: number,
    loggerMensagem: Logger,
  ): Promise<void> {
    await this.reencaminhar(
      mensagem,
      this.topologia.nomeFilaRetry,
      {
        ...(mensagem.properties.headers ?? {}),
        [CABECALHO_TENTATIVAS]: proximaTentativa,
      },
      loggerMensagem,
    );
  }

  private async enviarParaDlq(
    mensagem: ConsumeMessage,
    motivo: string,
    loggerMensagem: Logger,
  ): Promise<void> {
    await this.reencaminhar(
      mensagem,
      this.topologia.nomeFilaDlq,
      {
        ...(mensagem.properties.headers ?? {}),
        [CABECALHO_MOTIVO_DLQ]: motivo,
      },
      loggerMensagem,
    );
  }

  private async reencaminhar(
    mensagem: ConsumeMessage,
    filaDestino: string,
    cabecalhos: Record<string, unknown>,
    loggerMensagem: Logger,
  ): Promise<void> {
    const canal = this.canal;
    if (!canal) {
      loggerMensagem.error({ filaDestino }, 'canal RabbitMQ indisponível ao reencaminhar mensagem');
      return;
    }

    try {
      await new Promise<void>((resolve, reject) => {
        canal.publish(
          '',
          filaDestino,
          mensagem.content,
          {
            persistent: true,
            contentType: mensagem.properties.contentType ?? 'application/json',
            messageId: mensagem.properties.messageId,
            correlationId: mensagem.properties.correlationId,
            type: mensagem.properties.type,
            timestamp: mensagem.properties.timestamp,
            headers: cabecalhos,
          },
          (erro) => {
            if (erro) {
              reject(erro);
            } else {
              resolve();
            }
          },
        );
      });
      this.confirmarMensagem(mensagem, loggerMensagem);
      loggerMensagem.debug({ filaDestino }, 'mensagem reencaminhada');
    } catch (erro) {
      loggerMensagem.error({ erro, filaDestino }, 'falha ao reencaminhar mensagem');
      try {
        canal.nack(mensagem, false, true);
      } catch (erroNack) {
        loggerMensagem.error({ erro: erroNack }, 'falha ao devolver mensagem para a fila');
      }
    }
  }
}
