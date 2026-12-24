import type { FastifyInstance } from 'fastify';
import { Client, type Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { consultarSaldoDiario } from '../../src/aplicacao/consultar-saldo-diario';
import { processarEventoLancamento } from '../../src/aplicacao/processar-evento-lancamento';
import { RepositorioSaldoDiarioPostgres } from '../../src/infraestrutura/banco/repositorio-saldo-diario';
import { criarServidor } from '../../src/infraestrutura/http/servidor';
import { gerarTokenJwtFicticio } from '../auxiliares/token';
import { limparBancoTeste, prepararBancoTeste } from '../auxiliares/banco-teste';
import { criarEventoLancamento } from '../auxiliares/evento';

const ID_COMERCIANTE_A = '11111111-1111-4111-8111-111111111111';
const ID_COMERCIANTE_B = '22222222-2222-4222-8222-222222222222';
const TOKEN_A = gerarTokenJwtFicticio(ID_COMERCIANTE_A);
const TOKEN_B = gerarTokenJwtFicticio(ID_COMERCIANTE_B);
const URL_BANCO_LANCAMENTOS_TESTE =
  'postgres://usuario_lancamentos:senha_lancamentos@localhost:5432/fluxo_caixa_teste';

let pool: Pool;
let repositorio: RepositorioSaldoDiarioPostgres;
let servidor: FastifyInstance;

beforeAll(async () => {
  pool = await prepararBancoTeste();
  repositorio = new RepositorioSaldoDiarioPostgres(pool);
  servidor = criarServidor({
    consultarSaldoDiario: (parametros) =>
      consultarSaldoDiario(repositorio, parametros.idComerciante, parametros.data),
    verificarBanco: async () => {
      await pool.query('SELECT 1');
    },
    obterStatusRabbitmq: () => 'ok',
    nivelLog: false,
  });
  await servidor.ready();
});

afterAll(async () => {
  await servidor.close();
  await pool.end();
});

beforeEach(async () => {
  await limparBancoTeste(pool);
});

describe('projeção do saldo diário', () => {
  it('soma créditos e débitos por comerciante e dia', async () => {
    const eventos = [
      criarEventoLancamento({
        dados: {
          id_comerciante: ID_COMERCIANTE_A,
          tipo: 'credito',
          valor_centavos: 15000,
          data_competencia: '2026-12-24',
        },
      }),
      criarEventoLancamento({
        dados: {
          id_comerciante: ID_COMERCIANTE_A,
          tipo: 'debito',
          valor_centavos: 5000,
          data_competencia: '2026-12-24',
        },
      }),
      criarEventoLancamento({
        dados: {
          id_comerciante: ID_COMERCIANTE_A,
          tipo: 'credito',
          valor_centavos: 2000,
          data_competencia: '2026-12-24',
        },
      }),
      criarEventoLancamento({
        dados: {
          id_comerciante: ID_COMERCIANTE_A,
          tipo: 'debito',
          valor_centavos: 300,
          data_competencia: '2026-12-25',
        },
      }),
      criarEventoLancamento({
        dados: {
          id_comerciante: ID_COMERCIANTE_B,
          tipo: 'credito',
          valor_centavos: 999,
          data_competencia: '2026-12-24',
        },
      }),
    ];

    for (const evento of eventos) {
      expect(await repositorio.registrarEvento(evento)).toBe('processado');
    }

    const saldoA = await repositorio.consultarSaldo(ID_COMERCIANTE_A, '2026-12-24');
    expect(saldoA).toMatchObject({
      data: '2026-12-24',
      totalCreditosCentavos: 17000,
      totalDebitosCentavos: 5000,
      saldoCentavos: 12000,
    });

    const saldoA25 = await repositorio.consultarSaldo(ID_COMERCIANTE_A, '2026-12-25');
    expect(saldoA25).toMatchObject({
      totalCreditosCentavos: 0,
      totalDebitosCentavos: 300,
      saldoCentavos: -300,
    });

    const saldoB = await repositorio.consultarSaldo(ID_COMERCIANTE_B, '2026-12-24');
    expect(saldoB).toMatchObject({ totalCreditosCentavos: 999, saldoCentavos: 999 });

    expect(await repositorio.consultarSaldo(ID_COMERCIANTE_A, '2026-12-26')).toBeNull();
  });

  it('ignora evento duplicado sem alterar o saldo', async () => {
    const evento = criarEventoLancamento({
      dados: { tipo: 'credito', valor_centavos: 4000 },
    });
    expect(await repositorio.registrarEvento(evento)).toBe('processado');
    expect(await repositorio.registrarEvento(evento)).toBe('duplicado');

    const saldo = await repositorio.consultarSaldo(ID_COMERCIANTE_A, '2026-12-24');
    expect(saldo).toMatchObject({ totalCreditosCentavos: 4000, saldoCentavos: 4000 });

    const processados = await pool.query('SELECT count(*) FROM consolidado.eventos_processados');
    expect(Number(processados.rows[0].count)).toBe(1);
  });

  it('mantém o saldo correto sob processamento concorrente', async () => {
    const eventos = Array.from({ length: 10 }, () =>
      criarEventoLancamento({
        dados: { tipo: 'credito', valor_centavos: 1000 },
      }),
    );
    const resultados = await Promise.all(
      eventos.map((evento) => repositorio.registrarEvento(evento)),
    );
    expect(resultados.every((resultado) => resultado === 'processado')).toBe(true);

    const saldo = await repositorio.consultarSaldo(ID_COMERCIANTE_A, '2026-12-24');
    expect(saldo).toMatchObject({
      totalCreditosCentavos: 10000,
      totalDebitosCentavos: 0,
      saldoCentavos: 10000,
    });
  });

  it('rejeita evento inválido com erro de domínio', async () => {
    await expect(processarEventoLancamento(repositorio, { invalido: true })).rejects.toThrow(
      /Evento de lançamento inválido/,
    );
  });
});

describe('GET /api/v1/saldos-diarios/:data', () => {
  it('retorna o consolidado do comerciante autenticado', async () => {
    await repositorio.registrarEvento(
      criarEventoLancamento({
        dados: { id_comerciante: ID_COMERCIANTE_A, tipo: 'credito', valor_centavos: 15000 },
      }),
    );
    await repositorio.registrarEvento(
      criarEventoLancamento({
        dados: { id_comerciante: ID_COMERCIANTE_A, tipo: 'debito', valor_centavos: 5000 },
      }),
    );
    await repositorio.registrarEvento(
      criarEventoLancamento({
        dados: { id_comerciante: ID_COMERCIANTE_B, tipo: 'credito', valor_centavos: 999 },
      }),
    );

    const respostaA = await servidor.inject({
      method: 'GET',
      url: '/api/v1/saldos-diarios/2026-12-24',
      headers: { authorization: `Bearer ${TOKEN_A}`, 'x-correlation-id': 'correlacao-saldo' },
    });
    expect(respostaA.statusCode).toBe(200);
    expect(respostaA.headers['x-correlation-id']).toBe('correlacao-saldo');
    const corpoA = respostaA.json();
    expect(corpoA).toMatchObject({
      data: '2026-12-24',
      total_creditos_centavos: 15000,
      total_debitos_centavos: 5000,
      saldo_centavos: 10000,
    });
    expect(new Date(corpoA.atualizado_em).toISOString()).toBe(corpoA.atualizado_em);

    const respostaB = await servidor.inject({
      method: 'GET',
      url: '/api/v1/saldos-diarios/2026-12-24',
      headers: { authorization: `Bearer ${TOKEN_B}` },
    });
    expect(respostaB.json()).toMatchObject({
      total_creditos_centavos: 999,
      total_debitos_centavos: 0,
      saldo_centavos: 999,
    });
  });

  it('rejeita X-Correlation-Id inválido com 400', async () => {
    for (const invalido of ['a'.repeat(129), 'com espaço', 'barra/invalida']) {
      const resposta = await servidor.inject({
        method: 'GET',
        url: '/api/v1/saldos-diarios/2026-12-24',
        headers: { authorization: `Bearer ${TOKEN_A}`, 'x-correlation-id': invalido },
      });

      expect(resposta.statusCode).toBe(400);
      const corpo = resposta.json();
      expect(corpo.erro.codigo).toBe('REQUISICAO_INVALIDA');
      expect(corpo.erro.detalhes[0].caminho).toBe('X-Correlation-Id');
      expect(corpo.erro.id_correlacao).toMatch(/^[0-9a-f-]{36}$/);
      expect(resposta.headers['x-correlation-id']).toBe(corpo.erro.id_correlacao);
    }
  });

  it('retorna zeros para dia sem lançamentos', async () => {
    const resposta = await servidor.inject({
      method: 'GET',
      url: '/api/v1/saldos-diarios/2026-12-26',
      headers: { authorization: `Bearer ${TOKEN_A}` },
    });
    expect(resposta.statusCode).toBe(200);
    expect(resposta.json()).toEqual({
      data: '2026-12-26',
      total_creditos_centavos: 0,
      total_debitos_centavos: 0,
      saldo_centavos: 0,
      atualizado_em: null,
    });
  });

  it('valida data e exige autenticação', async () => {
    const dataInvalida = await servidor.inject({
      method: 'GET',
      url: '/api/v1/saldos-diarios/2026-02-30',
      headers: { authorization: `Bearer ${TOKEN_A}` },
    });
    expect(dataInvalida.statusCode).toBe(400);
    expect(dataInvalida.json().erro.codigo).toBe('REQUISICAO_INVALIDA');

    const semToken = await servidor.inject({
      method: 'GET',
      url: '/api/v1/saldos-diarios/2026-12-24',
    });
    expect(semToken.statusCode).toBe(401);
    expect(semToken.json().erro.codigo).toBe('NAO_AUTENTICADO');

    const tokenInvalido = await servidor.inject({
      method: 'GET',
      url: '/api/v1/saldos-diarios/2026-12-24',
      headers: { authorization: 'Bearer invalido' },
    });
    expect(tokenInvalido.statusCode).toBe(401);
  });
});

describe('rotas operacionais e isolamento de schema', () => {
  it('expõe health e ready sem autenticação', async () => {
    const health = await servidor.inject({ method: 'GET', url: '/health' });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toEqual({ status: 'ok', servico: 'consolidado' });

    const ready = await servidor.inject({ method: 'GET', url: '/ready' });
    expect(ready.statusCode).toBe(200);
    expect(ready.json()).toMatchObject({
      status: 'ok',
      servico: 'consolidado',
      verificacoes: { banco: 'ok', rabbitmq: 'ok' },
    });
  });

  it('retorna 503 no ready quando o banco está indisponível', async () => {
    const servidorIndisponivel = criarServidor({
      consultarSaldoDiario: async () => {
        throw new Error('não deveria ser chamado');
      },
      verificarBanco: async () => {
        throw new Error('banco fora');
      },
      obterStatusRabbitmq: () => 'indisponivel',
      nivelLog: false,
    });
    const ready = await servidorIndisponivel.inject({ method: 'GET', url: '/ready' });
    expect(ready.statusCode).toBe(503);
    expect(ready.json().verificacoes.banco).toBe('erro');
    await servidorIndisponivel.close();
  });

  it('impede que o usuário de lançamentos leia o schema do consolidado', async () => {
    const cliente = new Client({ connectionString: URL_BANCO_LANCAMENTOS_TESTE });
    await cliente.connect();
    try {
      await expect(
        cliente.query('SELECT 1 FROM consolidado.saldos_diarios LIMIT 1'),
      ).rejects.toThrow(/permission denied/);
    } finally {
      await cliente.end();
    }
  });
});
