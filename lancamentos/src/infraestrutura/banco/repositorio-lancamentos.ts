import type { Pool } from 'pg';
import { ErroConflitoIdempotencia } from '../../dominio/erros';
import { montarEventoLancamentoCriado, type Lancamento, type TipoLancamento } from '../../dominio/lancamento';
import { calcularDeslocamento, calcularProximaPagina } from '../../dominio/paginacao';
import type {
  ParametrosConsultarLancamentos,
  ParametrosPersistirLancamento,
  RepositorioLancamentos,
  ResultadoConsultarLancamentos,
  ResultadoRegistrarLancamento,
} from '../../aplicacao/portas';
import { paraNumeroSeguro } from './valores';

interface LinhaLancamento {
  id: string;
  id_comerciante: string;
  chave_idempotencia: string;
  hash_requisicao: string;
  tipo: TipoLancamento;
  valor_centavos: string;
  descricao: string | null;
  data_lancamento: Date;
  data_competencia: string;
}

const CAMPOS_LANCAMENTO = `
  id,
  id_comerciante,
  chave_idempotencia,
  hash_requisicao,
  tipo,
  valor_centavos,
  descricao,
  data_lancamento,
  to_char(data_competencia, 'YYYY-MM-DD') AS data_competencia
`;

function mapearLancamento(linha: LinhaLancamento): Lancamento {
  return {
    id: linha.id,
    idComerciante: linha.id_comerciante,
    tipo: linha.tipo,
    valorCentavos: paraNumeroSeguro(linha.valor_centavos),
    descricao: linha.descricao,
    dataLancamento: linha.data_lancamento,
    dataCompetencia: linha.data_competencia,
  };
}

export class RepositorioLancamentosPostgres implements RepositorioLancamentos {
  constructor(private readonly pool: Pool) {}

  async registrarComOutbox(
    parametros: ParametrosPersistirLancamento,
  ): Promise<ResultadoRegistrarLancamento> {
    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');
      const insercao = await cliente.query<LinhaLancamento>(
        `
          INSERT INTO lancamentos.lancamentos (
            id,
            id_comerciante,
            chave_idempotencia,
            hash_requisicao,
            tipo,
            valor_centavos,
            descricao,
            data_lancamento,
            data_competencia
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, now(), (now() AT TIME ZONE 'UTC')::date)
          ON CONFLICT (id_comerciante, chave_idempotencia) DO NOTHING
          RETURNING ${CAMPOS_LANCAMENTO}
        `,
        [
          parametros.idLancamento,
          parametros.idComerciante,
          parametros.chaveIdempotencia,
          parametros.hashRequisicao,
          parametros.dados.tipo,
          parametros.dados.valorCentavos,
          parametros.dados.descricao,
        ],
      );

      const linhaInserida = insercao.rows[0];
      if (linhaInserida) {
        const lancamento = mapearLancamento(linhaInserida);
        const evento = montarEventoLancamentoCriado(
          lancamento,
          parametros.idEvento,
          parametros.idCorrelacao,
        );
        await cliente.query(
          `
            INSERT INTO lancamentos.outbox_eventos (
              id,
              id_lancamento,
              id_comerciante,
              tipo_evento,
              conteudo,
              id_correlacao
            )
            VALUES ($1, $2, $3, $4, $5::jsonb, $6)
          `,
          [
            parametros.idEvento,
            lancamento.id,
            parametros.idComerciante,
            evento.tipo_evento,
            JSON.stringify(evento),
            parametros.idCorrelacao,
          ],
        );
        await cliente.query('COMMIT');
        return { lancamento, criado: true };
      }

      const existente = await cliente.query<LinhaLancamento>(
        `
          SELECT ${CAMPOS_LANCAMENTO}
          FROM lancamentos.lancamentos
          WHERE id_comerciante = $1 AND chave_idempotencia = $2
        `,
        [parametros.idComerciante, parametros.chaveIdempotencia],
      );

      const linhaExistente = existente.rows[0];
      if (!linhaExistente) {
        throw new Error('Conflito de idempotência sem registro correspondente');
      }
      if (linhaExistente.hash_requisicao !== parametros.hashRequisicao) {
        throw new ErroConflitoIdempotencia();
      }

      await cliente.query('COMMIT');
      return { lancamento: mapearLancamento(linhaExistente), criado: false };
    } catch (erro) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw erro;
    } finally {
      cliente.release();
    }
  }

  async consultar(
    parametros: ParametrosConsultarLancamentos,
  ): Promise<ResultadoConsultarLancamentos> {
    const deslocamento = calcularDeslocamento(parametros.pagina, parametros.limite);
    const resultado = await this.pool.query<LinhaLancamento>(
      `
        SELECT ${CAMPOS_LANCAMENTO}
        FROM lancamentos.lancamentos
        WHERE id_comerciante = $1
        ORDER BY data_lancamento DESC, id DESC
        LIMIT $2 OFFSET $3
      `,
      [parametros.idComerciante, parametros.limite + 1, deslocamento],
    );

    const proximaPagina = calcularProximaPagina(
      parametros.pagina,
      resultado.rows.length,
      parametros.limite,
    );
    const itens = resultado.rows.slice(0, parametros.limite).map(mapearLancamento);
    return { itens, proximaPagina };
  }
}
