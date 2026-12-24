import * as amqp from 'amqplib';
import type { ChannelModel, ConfirmChannel } from 'amqplib';
import type { Logger } from 'pino';
import {
  declararTopologia,
  TOPOLOGIA_PADRAO,
  type TopologiaMensageria,
} from './topologia';

export interface EventoParaPublicar {
  idEvento: string;
  tipoEvento: string;
  conteudo: unknown;
  idCorrelacao: string | null;
}

export interface PublicadorEventos {
  garantirConexao(): Promise<void>;
  publicar(evento: EventoParaPublicar): Promise<void>;
  estaConectado(): boolean;
  fechar(): Promise<void>;
}

export interface OpcoesPublicadorEventos {
  urlRabbitmq: string;
  logger: Logger;
  topologia?: TopologiaMensageria;
}

export class PublicadorEventosRabbitMQ implements PublicadorEventos {
  private conexao: ChannelModel | null = null;
  private canal: ConfirmChannel | null = null;
  private fechando = false;
  private readonly topologia: TopologiaMensageria;

  constructor(private readonly opcoes: OpcoesPublicadorEventos) {
    this.topologia = opcoes.topologia ?? TOPOLOGIA_PADRAO;
  }

  estaConectado(): boolean {
    return this.canal !== null;
  }

  async garantirConexao(): Promise<void> {
    if (this.fechando) {
      throw new Error('Publicador de eventos encerrado');
    }
    if (this.conexao && this.canal) {
      return;
    }

    if (this.conexao) {
      const conexaoAntiga = this.conexao;
      this.conexao = null;
      this.canal = null;
      await conexaoAntiga.close().catch(() => undefined);
    }

    const conexao = await amqp.connect(this.opcoes.urlRabbitmq);
    conexao.on('error', (erro) => {
      this.opcoes.logger.error({ erro }, 'erro na conexão RabbitMQ do publicador');
    });
    conexao.on('close', () => {
      if (this.conexao === conexao) {
        this.conexao = null;
        this.canal = null;
      }
    });

    try {
      const canal = await conexao.createConfirmChannel();
      canal.on('error', (erro) => {
        this.opcoes.logger.error({ erro }, 'erro no canal RabbitMQ do publicador');
      });
      canal.on('close', () => {
        if (this.canal === canal) {
          this.canal = null;
        }
      });
      await declararTopologia(canal, this.topologia);
      this.conexao = conexao;
      this.canal = canal;
    } catch (erro) {
      await conexao.close().catch(() => undefined);
      throw erro;
    }
  }

  async publicar(evento: EventoParaPublicar): Promise<void> {
    await this.garantirConexao();
    const canal = this.canal;
    if (!canal) {
      throw new Error('Canal RabbitMQ indisponível');
    }

    const corpo =
      typeof evento.conteudo === 'string' ? evento.conteudo : JSON.stringify(evento.conteudo);

    try {
      await new Promise<void>((resolve, reject) => {
        canal.publish(
          this.topologia.nomeExchange,
          this.topologia.chaveRotaLancamentoCriado,
          Buffer.from(corpo, 'utf8'),
          {
            persistent: true,
            contentType: 'application/json',
            messageId: evento.idEvento,
            type: evento.tipoEvento,
            correlationId: evento.idCorrelacao ?? undefined,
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
    } catch (erro) {
      this.canal = null;
      const conexao = this.conexao;
      this.conexao = null;
      if (conexao) {
        await conexao.close().catch(() => undefined);
      }
      throw erro;
    }
  }

  async fechar(): Promise<void> {
    this.fechando = true;
    const conexao = this.conexao;
    this.conexao = null;
    this.canal = null;
    if (conexao) {
      await conexao.close().catch(() => undefined);
    }
  }
}
