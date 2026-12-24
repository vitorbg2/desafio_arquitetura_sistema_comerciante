import type { Logger } from 'pino';
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { registrarLancamento } from '../../src/aplicacao/registrar-lancamento';
import { criarLogger } from '../../src/configuracao/logger';
import { RepositorioLancamentosPostgres } from '../../src/infraestrutura/banco/repositorio-lancamentos';
import type {
  EventoParaPublicar,
  PublicadorEventos,
} from '../../src/infraestrutura/mensageria/publicador-eventos';
import { WorkerOutbox } from '../../src/infraestrutura/mensageria/worker-outbox';
import { limparBancoTeste, prepararBancoTeste } from '../auxiliares/banco-teste';

const ID_COMERCIANTE = '11111111-1111-4111-8111-111111111111';

class PublicadorFalso implements PublicadorEventos {
  eventos: EventoParaPublicar[] = [];
  erroAoPublicar: Error | null = null;

  async garantirConexao(): Promise<void> {
    return undefined;
  }

  async publicar(evento: EventoParaPublicar): Promise<void> {
    if (this.erroAoPublicar) {
      throw this.erroAoPublicar;
    }
    this.eventos.push(evento);
  }

  estaConectado(): boolean {
    return true;
  }

  async fechar(): Promise<void> {
    return undefined;
  }
}

let pool: Pool;
let repositorio: RepositorioLancamentosPostgres;
let publicador: PublicadorFalso;

async function criarLancamento(chave: string, valorCentavos = 1000) {
  return registrarLancamento(repositorio, {
    idComerciante: ID_COMERCIANTE,
    chaveIdempotencia: chave,
    dados: { tipo: 'credito', valorCentavos, descricao: null },
    idCorrelacao: 'correlacao-worker',
  });
}

function criarWorker(tamanhoLote = 100, logger: Logger = criarLogger('silent')) {
  return new WorkerOutbox({
    pool,
    publicador,
    logger,
    intervaloMs: 2000,
    tamanhoLote,
  });
}

beforeAll(async () => {
  pool = await prepararBancoTeste();
  repositorio = new RepositorioLancamentosPostgres(pool);
});

afterAll(async () => {
  await pool.end();
});

beforeEach(async () => {
  await limparBancoTeste(pool);
  publicador = new PublicadorFalso();
});

describe('worker do outbox', () => {
  it('publica eventos pendentes, marca publicado_em e não republica', async () => {
    const { lancamento } = await criarLancamento('chave-1', 15000);
    const worker = criarWorker();

    expect(await worker.executarCiclo()).toBe(1);
    expect(publicador.eventos).toHaveLength(1);
    expect(publicador.eventos[0]).toMatchObject({
      tipoEvento: 'lancamento.criado.v1',
      idCorrelacao: 'correlacao-worker',
    });
    expect(publicador.eventos[0]?.conteudo).toMatchObject({
      dados: {
        id_lancamento: lancamento.id,
        id_comerciante: ID_COMERCIANTE,
        valor_centavos: 15000,
      },
    });

    const outbox = await pool.query('SELECT publicado_em FROM lancamentos.outbox_eventos');
    expect(outbox.rows[0].publicado_em).not.toBeNull();

    expect(await worker.executarCiclo()).toBe(0);
    expect(publicador.eventos).toHaveLength(1);
  });

  it('faz rollback e mantém evento pendente quando a publicação falha', async () => {
    await criarLancamento('chave-falha');
    publicador.erroAoPublicar = new Error('broker fora do ar');
    const worker = criarWorker();

    await expect(worker.executarCiclo()).rejects.toThrow('broker fora do ar');

    const pendente = await pool.query(
      'SELECT id, publicado_em FROM lancamentos.outbox_eventos WHERE publicado_em IS NULL',
    );
    expect(pendente.rows).toHaveLength(1);
    const idEventoPendente = pendente.rows[0].id;
    expect(publicador.eventos).toHaveLength(0);

    publicador.erroAoPublicar = null;
    expect(await worker.executarCiclo()).toBe(1);
    expect(publicador.eventos).toHaveLength(1);
    expect(publicador.eventos[0]?.idEvento).toBe(idEventoPendente);
  });

  it('registra id_evento, id_correlacao e causa quando a publicação falha', async () => {
    await criarLancamento('chave-falha-log');
    publicador.erroAoPublicar = new Error('broker indisponível');
    const linhas: Record<string, unknown>[] = [];
    const logger = criarLogger('error', {
      write(linha: string) {
        linhas.push(JSON.parse(linha) as Record<string, unknown>);
      },
    });
    const worker = criarWorker(100, logger);

    await expect(worker.executarCiclo()).rejects.toThrow('broker indisponível');

    const outbox = await pool.query('SELECT id FROM lancamentos.outbox_eventos');
    expect(linhas).toHaveLength(1);
    expect(linhas[0]).toMatchObject({
      id_evento: outbox.rows[0].id,
      id_correlacao: 'correlacao-worker',
      erro: { message: 'broker indisponível' },
      msg: 'falha ao publicar evento do outbox',
    });
  });

  it('processa em lotes respeitando o tamanho configurado', async () => {
    await criarLancamento('lote-1');
    await criarLancamento('lote-2');
    await criarLancamento('lote-3');
    const worker = criarWorker(2);

    expect(await worker.executarCiclo()).toBe(2);
    expect(await worker.executarCiclo()).toBe(1);
    expect(await worker.executarCiclo()).toBe(0);
    expect(publicador.eventos).toHaveLength(3);
    expect(new Set(publicador.eventos.map((evento) => evento.idEvento)).size).toBe(3);
  });
});
