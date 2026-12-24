import type { Pool } from 'pg';
import type { ProjecaoSaldoDiario } from '../../aplicacao/portas';
import type { EventoLancamento } from '../../dominio/evento-lancamento';
import type { SaldoDiario } from '../../dominio/saldo-diario';
import { paraNumeroSeguro } from './valores';

interface LinhaSaldoDiario {
  data: string;
  total_creditos_centavos: string;
  total_debitos_centavos: string;
  saldo_centavos: string;
  atualizado_em: Date;
}

export class RepositorioSaldoDiarioPostgres implements ProjecaoSaldoDiario {
  constructor(private readonly pool: Pool) {}

  async registrarEvento(evento: EventoLancamento): Promise<'processado' | 'duplicado'> {
    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');
      const insercaoEvento = await cliente.query(
        `
          INSERT INTO consolidado.eventos_processados (id_evento)
          VALUES ($1)
          ON CONFLICT (id_evento) DO NOTHING
          RETURNING id_evento
        `,
        [evento.id_evento],
      );

      if ((insercaoEvento.rowCount ?? 0) === 0) {
        await cliente.query('COMMIT');
        return 'duplicado';
      }

      const { dados } = evento;
      await cliente.query(
        `
          INSERT INTO consolidado.saldos_diarios AS saldo (
            id_comerciante,
            data,
            total_creditos_centavos,
            total_debitos_centavos,
            atualizado_em
          )
          VALUES (
            $1,
            $2::date,
            CASE WHEN $3::text = 'credito' THEN $4::bigint ELSE 0 END,
            CASE WHEN $3::text = 'debito' THEN $4::bigint ELSE 0 END,
            now()
          )
          ON CONFLICT (id_comerciante, data) DO UPDATE SET
            total_creditos_centavos = saldo.total_creditos_centavos + EXCLUDED.total_creditos_centavos,
            total_debitos_centavos = saldo.total_debitos_centavos + EXCLUDED.total_debitos_centavos,
            atualizado_em = now()
        `,
        [dados.id_comerciante, dados.data_competencia, dados.tipo, dados.valor_centavos],
      );

      await cliente.query('COMMIT');
      return 'processado';
    } catch (erro) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw erro;
    } finally {
      cliente.release();
    }
  }

  async consultarSaldo(idComerciante: string, data: string): Promise<SaldoDiario | null> {
    const resultado = await this.pool.query<LinhaSaldoDiario>(
      `
        SELECT
          to_char(data, 'YYYY-MM-DD') AS data,
          total_creditos_centavos,
          total_debitos_centavos,
          saldo_centavos,
          atualizado_em
        FROM consolidado.saldos_diarios
        WHERE id_comerciante = $1 AND data = $2::date
      `,
      [idComerciante, data],
    );

    const linha = resultado.rows[0];
    if (!linha) {
      return null;
    }

    return {
      data: linha.data,
      totalCreditosCentavos: paraNumeroSeguro(linha.total_creditos_centavos),
      totalDebitosCentavos: paraNumeroSeguro(linha.total_debitos_centavos),
      saldoCentavos: paraNumeroSeguro(linha.saldo_centavos),
      atualizadoEm: linha.atualizado_em,
    };
  }
}
