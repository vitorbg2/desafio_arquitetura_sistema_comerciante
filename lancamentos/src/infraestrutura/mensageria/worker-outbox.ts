import type { Pool, PoolClient } from 'pg';
import type { Logger } from 'pino';
import type { PublicadorEventos } from './publicador-eventos';

export interface OpcoesWorkerOutbox {
  pool: Pool;
  publicador: PublicadorEventos;
  logger: Logger;
  intervaloMs: number;
  tamanhoLote: number;
}

interface LinhaOutbox {
  id: string;
  tipo_evento: string;
  conteudo: unknown;
  id_correlacao: string | null;
}

interface EventoEmPublicacao {
  id_evento: string;
  id_correlacao: string | null;
}

export class WorkerOutbox {
  private temporizador: NodeJS.Timeout | null = null;
  private promessaCiclo: Promise<void> | null = null;
  private parando = true;

  constructor(private readonly opcoes: OpcoesWorkerOutbox) {}

  iniciar(): void {
    if (this.temporizador || this.promessaCiclo) {
      return;
    }
    this.parando = false;
    this.agendar(0);
  }

  async parar(): Promise<void> {
    this.parando = true;
    if (this.temporizador) {
      clearTimeout(this.temporizador);
      this.temporizador = null;
    }
    const cicloEmAndamento = this.promessaCiclo;
    if (cicloEmAndamento) {
      await cicloEmAndamento.catch(() => undefined);
    }
  }

  async executarCiclo(): Promise<number> {
    let cliente: PoolClient | null = null;
    let eventoAtual: EventoEmPublicacao | null = null;
    try {
      cliente = await this.opcoes.pool.connect();
      await cliente.query('BEGIN');
      const resultado = await cliente.query<LinhaOutbox>(
        `
          SELECT id, tipo_evento, conteudo, id_correlacao
          FROM lancamentos.outbox_eventos
          WHERE publicado_em IS NULL
          ORDER BY criado_em
          LIMIT $1
          FOR UPDATE SKIP LOCKED
        `,
        [this.opcoes.tamanhoLote],
      );

      if (resultado.rows.length === 0) {
        await cliente.query('COMMIT');
        return 0;
      }

      for (const linha of resultado.rows) {
        eventoAtual = { id_evento: linha.id, id_correlacao: linha.id_correlacao };
        await this.opcoes.publicador.publicar({
          idEvento: linha.id,
          tipoEvento: linha.tipo_evento,
          conteudo: linha.conteudo,
          idCorrelacao: linha.id_correlacao,
        });
      }
      eventoAtual = null;

      const ids = resultado.rows.map((linha) => linha.id);
      await cliente.query(
        `
          UPDATE lancamentos.outbox_eventos
          SET publicado_em = now()
          WHERE id = ANY($1::uuid[])
        `,
        [ids],
      );
      await cliente.query('COMMIT');
      return resultado.rows.length;
    } catch (erro) {
      if (cliente) {
        await cliente.query('ROLLBACK').catch(() => undefined);
      }
      if (eventoAtual) {
        this.opcoes.logger.error(
          {
            erro,
            id_evento: eventoAtual.id_evento,
            id_correlacao: eventoAtual.id_correlacao,
          },
          'falha ao publicar evento do outbox',
        );
      } else {
        this.opcoes.logger.error({ erro }, 'falha ao processar ciclo do outbox');
      }
      throw erro;
    } finally {
      cliente?.release();
    }
  }

  private agendar(atrasoMs: number): void {
    if (this.parando) {
      return;
    }
    this.temporizador = setTimeout(() => {
      this.temporizador = null;
      const ciclo = this.executarCicloSeguro().finally(() => {
        if (this.promessaCiclo === ciclo) {
          this.promessaCiclo = null;
        }
        this.agendar(this.opcoes.intervaloMs);
      });
      this.promessaCiclo = ciclo;
    }, atrasoMs);
  }

  private async executarCicloSeguro(): Promise<void> {
    try {
      await this.opcoes.publicador.garantirConexao();
    } catch (erro) {
      this.opcoes.logger.error({ erro }, 'falha ao conectar publicador de eventos do outbox');
      return;
    }

    try {
      const publicados = await this.executarCiclo();
      if (publicados > 0) {
        this.opcoes.logger.info({ quantidade: publicados }, 'eventos do outbox publicados');
      }
    } catch {
      // falha do ciclo já registrada em executarCiclo
    }
  }
}
