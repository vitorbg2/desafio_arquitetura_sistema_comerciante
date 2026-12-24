import type { FastifyInstance } from 'fastify';
import { Client, type Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { consultarLancamentos } from '../../src/aplicacao/consultar-lancamentos';
import { registrarLancamento } from '../../src/aplicacao/registrar-lancamento';
import { RepositorioLancamentosPostgres } from '../../src/infraestrutura/banco/repositorio-lancamentos';
import { criarServidor } from '../../src/infraestrutura/http/servidor';
import { gerarTokenJwtFicticio } from '../auxiliares/token';
import { limparBancoTeste, prepararBancoTeste } from '../auxiliares/banco-teste';

const ID_COMERCIANTE_A = '11111111-1111-4111-8111-111111111111';
const ID_COMERCIANTE_B = '22222222-2222-4222-8222-222222222222';
const TOKEN_A = gerarTokenJwtFicticio(ID_COMERCIANTE_A);
const TOKEN_B = gerarTokenJwtFicticio(ID_COMERCIANTE_B);
const URL_BANCO_CONSOLIDADO_TESTE =
  'postgres://usuario_consolidado:senha_consolidado@localhost:5432/fluxo_caixa_teste';

let pool: Pool;
let servidor: FastifyInstance;

function cabecalhos(token: string, chaveIdempotencia?: string) {
  return {
    authorization: `Bearer ${token}`,
    ...(chaveIdempotencia ? { 'idempotency-key': chaveIdempotencia } : {}),
  };
}

async function criarViaHttp(
  token: string,
  chaveIdempotencia: string,
  payload: Record<string, unknown> = { tipo: 'credito', valor_centavos: 1000 },
) {
  return servidor.inject({
    method: 'POST',
    url: '/api/v1/lancamentos',
    headers: cabecalhos(token, chaveIdempotencia),
    payload,
  });
}

beforeAll(async () => {
  pool = await prepararBancoTeste();
  const repositorio = new RepositorioLancamentosPostgres(pool);
  servidor = criarServidor({
    registrarLancamento: (parametros) => registrarLancamento(repositorio, parametros),
    consultarLancamentos: (parametros) => consultarLancamentos(repositorio, parametros),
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

describe('POST /api/v1/lancamentos', () => {
  it('registra lançamento com data definida pelo servidor e outbox na mesma transação', async () => {
    const antes = Date.now();
    const resposta = await servidor.inject({
      method: 'POST',
      url: '/api/v1/lancamentos',
      headers: {
        ...cabecalhos(TOKEN_A, 'chave-1'),
        'x-correlation-id': 'correlacao-teste-1',
      },
      payload: { tipo: 'credito', valor_centavos: 15000, descricao: '  Venda #123  ' },
    });
    const depois = Date.now();

    expect(resposta.statusCode).toBe(201);
    expect(resposta.headers['x-correlation-id']).toBe('correlacao-teste-1');
    const corpo = resposta.json();
    expect(corpo).toMatchObject({
      tipo: 'credito',
      valor_centavos: 15000,
      descricao: 'Venda #123',
    });
    expect(corpo.id).toMatch(/^[0-9a-f-]{36}$/);

    const dataLancamento = new Date(corpo.data_lancamento);
    expect(dataLancamento.getTime()).toBeGreaterThanOrEqual(antes - 1000);
    expect(dataLancamento.getTime()).toBeLessThanOrEqual(depois + 1000);
    expect(corpo.data_competencia).toBe(dataLancamento.toISOString().slice(0, 10));

    const lancamentos = await pool.query(
      'SELECT id, id_comerciante, valor_centavos FROM lancamentos.lancamentos',
    );
    expect(lancamentos.rows).toHaveLength(1);
    expect(lancamentos.rows[0].id).toBe(corpo.id);
    expect(lancamentos.rows[0].id_comerciante).toBe(ID_COMERCIANTE_A);

    const outbox = await pool.query(
      'SELECT id, id_lancamento, tipo_evento, conteudo, id_correlacao FROM lancamentos.outbox_eventos',
    );
    expect(outbox.rows).toHaveLength(1);
    expect(outbox.rows[0].id_lancamento).toBe(corpo.id);
    expect(outbox.rows[0].tipo_evento).toBe('lancamento.criado.v1');
    expect(outbox.rows[0].id_correlacao).toBe('correlacao-teste-1');
    expect(outbox.rows[0].conteudo).toMatchObject({
      tipo_evento: 'lancamento.criado.v1',
      id_correlacao: 'correlacao-teste-1',
      dados: {
        id_lancamento: corpo.id,
        id_comerciante: ID_COMERCIANTE_A,
        tipo: 'credito',
        valor_centavos: 15000,
        data_competencia: corpo.data_competencia,
      },
    });
    expect('descricao' in outbox.rows[0].conteudo.dados).toBe(false);
  });

  it('é idempotente no reenvio e retorna 409 quando a chave é reutilizada com outro payload', async () => {
    const primeira = await criarViaHttp(TOKEN_A, 'chave-idem', {
      tipo: 'credito',
      valor_centavos: 5000,
      descricao: 'Venda',
    });
    expect(primeira.statusCode).toBe(201);

    const reenvio = await criarViaHttp(TOKEN_A, 'chave-idem', {
      tipo: 'credito',
      valor_centavos: 5000,
      descricao: 'Venda',
    });
    expect(reenvio.statusCode).toBe(200);
    expect(reenvio.headers['idempotency-replayed']).toBe('true');
    expect(reenvio.json().id).toBe(primeira.json().id);

    const conflito = await criarViaHttp(TOKEN_A, 'chave-idem', {
      tipo: 'credito',
      valor_centavos: 5001,
      descricao: 'Venda',
    });
    expect(conflito.statusCode).toBe(409);
    expect(conflito.json().erro.codigo).toBe('CONFLITO_IDEMPOTENCIA');

    const contagem = await pool.query(
      'SELECT (SELECT count(*) FROM lancamentos.lancamentos) AS lancamentos, (SELECT count(*) FROM lancamentos.outbox_eventos) AS eventos',
    );
    expect(Number(contagem.rows[0].lancamentos)).toBe(1);
    expect(Number(contagem.rows[0].eventos)).toBe(1);
  });

  it('serializa requisições concorrentes com a mesma chave e cria apenas um registro', async () => {
    const payload = { tipo: 'debito', valor_centavos: 700 };
    const [r1, r2] = await Promise.all([
      criarViaHttp(TOKEN_A, 'chave-concorrente', payload),
      criarViaHttp(TOKEN_A, 'chave-concorrente', payload),
    ]);

    expect([r1.statusCode, r2.statusCode].sort()).toEqual([200, 201]);
    expect(r1.json().id).toBe(r2.json().id);

    const contagem = await pool.query(
      'SELECT (SELECT count(*) FROM lancamentos.lancamentos) AS lancamentos, (SELECT count(*) FROM lancamentos.outbox_eventos) AS eventos',
    );
    expect(Number(contagem.rows[0].lancamentos)).toBe(1);
    expect(Number(contagem.rows[0].eventos)).toBe(1);
  });

  it('isola a chave de idempotência por comerciante', async () => {
    const primeira = await criarViaHttp(TOKEN_A, 'mesma-chave', {
      tipo: 'credito',
      valor_centavos: 100,
    });
    const segunda = await criarViaHttp(TOKEN_B, 'mesma-chave', {
      tipo: 'credito',
      valor_centavos: 200,
    });
    expect(primeira.statusCode).toBe(201);
    expect(segunda.statusCode).toBe(201);
    expect(segunda.json().id).not.toBe(primeira.json().id);

    const contagem = await pool.query('SELECT count(*) FROM lancamentos.lancamentos');
    expect(Number(contagem.rows[0].count)).toBe(2);
  });

  it('rejeita campos desconhecidos, como data enviada pelo cliente ou id_comerciante', async () => {
    const comData = await criarViaHttp(TOKEN_A, 'chave-data', {
      tipo: 'credito',
      valor_centavos: 100,
      data_lancamento: '2026-12-24T12:00:00Z',
    });
    expect(comData.statusCode).toBe(400);
    expect(comData.json().erro.codigo).toBe('REQUISICAO_INVALIDA');

    const comComerciante = await criarViaHttp(TOKEN_A, 'chave-comerciante', {
      tipo: 'credito',
      valor_centavos: 100,
      id_comerciante: ID_COMERCIANTE_B,
    });
    expect(comComerciante.statusCode).toBe(400);

    const contagem = await pool.query('SELECT count(*) FROM lancamentos.lancamentos');
    expect(Number(contagem.rows[0].count)).toBe(0);
  });

  it('rejeita X-Correlation-Id inválido com 400 sem persistir lançamento', async () => {
    for (const invalido of ['a'.repeat(129), 'com espaço', 'barra/invalida']) {
      const resposta = await servidor.inject({
        method: 'POST',
        url: '/api/v1/lancamentos',
        headers: {
          ...cabecalhos(TOKEN_A, 'chave-correlacao-invalida'),
          'x-correlation-id': invalido,
        },
        payload: { tipo: 'credito', valor_centavos: 1000 },
      });

      expect(resposta.statusCode).toBe(400);
      const corpo = resposta.json();
      expect(corpo.erro.codigo).toBe('REQUISICAO_INVALIDA');
      expect(corpo.erro.detalhes[0].caminho).toBe('X-Correlation-Id');
      expect(corpo.erro.id_correlacao).toMatch(/^[0-9a-f-]{36}$/);
      expect(resposta.headers['x-correlation-id']).toBe(corpo.erro.id_correlacao);
    }

    const contagem = await pool.query(
      'SELECT (SELECT count(*) FROM lancamentos.lancamentos) AS lancamentos, (SELECT count(*) FROM lancamentos.outbox_eventos) AS eventos',
    );
    expect(Number(contagem.rows[0].lancamentos)).toBe(0);
    expect(Number(contagem.rows[0].eventos)).toBe(0);
  });

  it('exige token JWT e Idempotency-Key', async () => {
    const semToken = await servidor.inject({
      method: 'POST',
      url: '/api/v1/lancamentos',
      headers: { 'idempotency-key': 'chave-sem-token' },
      payload: { tipo: 'credito', valor_centavos: 100 },
    });
    expect(semToken.statusCode).toBe(401);
    expect(semToken.json().erro.codigo).toBe('NAO_AUTENTICADO');

    const tokenInvalido = await servidor.inject({
      method: 'POST',
      url: '/api/v1/lancamentos',
      headers: { authorization: 'Bearer invalido', 'idempotency-key': 'chave' },
      payload: { tipo: 'credito', valor_centavos: 100 },
    });
    expect(tokenInvalido.statusCode).toBe(401);

    const semChave = await servidor.inject({
      method: 'POST',
      url: '/api/v1/lancamentos',
      headers: { authorization: `Bearer ${TOKEN_A}` },
      payload: { tipo: 'credito', valor_centavos: 100 },
    });
    expect(semChave.statusCode).toBe(400);
    expect(semChave.json().erro.codigo).toBe('REQUISICAO_INVALIDA');
  });

  it('impede alteração e exclusão de lançamentos confirmados', async () => {
    const resposta = await criarViaHttp(TOKEN_A, 'chave-imutavel');
    const id = resposta.json().id;

    await expect(
      pool.query('UPDATE lancamentos.lancamentos SET valor_centavos = 1 WHERE id = $1', [id]),
    ).rejects.toThrow(/imutáveis/);
    await expect(
      pool.query('DELETE FROM lancamentos.lancamentos WHERE id = $1', [id]),
    ).rejects.toThrow(/imutáveis/);

    const registro = await pool.query(
      'SELECT valor_centavos FROM lancamentos.lancamentos WHERE id = $1',
      [id],
    );
    expect(registro.rows[0].valor_centavos).toBe('1000');
  });
});

describe('GET /api/v1/lancamentos', () => {
  it('retorna paginação simples por comerciante com proxima_pagina', async () => {
    for (const chave of ['a-1', 'a-2', 'a-3']) {
      const resposta = await criarViaHttp(TOKEN_A, chave, {
        tipo: 'credito',
        valor_centavos: 100,
      });
      expect(resposta.statusCode).toBe(201);
    }
    const respostaB = await criarViaHttp(TOKEN_B, 'b-1', {
      tipo: 'debito',
      valor_centavos: 300,
    });
    expect(respostaB.statusCode).toBe(201);

    const pagina1 = await servidor.inject({
      method: 'GET',
      url: '/api/v1/lancamentos?pagina=1&limite=2',
      headers: cabecalhos(TOKEN_A),
    });
    expect(pagina1.statusCode).toBe(200);
    const corpo1 = pagina1.json();
    expect(corpo1.itens).toHaveLength(2);
    expect(corpo1.proxima_pagina).toBe(2);
    expect(corpo1.itens.every((item: { valor_centavos: number }) => item.valor_centavos === 100)).toBe(
      true,
    );

    const pagina2 = await servidor.inject({
      method: 'GET',
      url: '/api/v1/lancamentos?pagina=2&limite=2',
      headers: cabecalhos(TOKEN_A),
    });
    expect(pagina2.statusCode).toBe(200);
    const corpo2 = pagina2.json();
    expect(corpo2.itens).toHaveLength(1);
    expect(corpo2.proxima_pagina).toBeNull();

    const pagina3 = await servidor.inject({
      method: 'GET',
      url: '/api/v1/lancamentos?pagina=3&limite=2',
      headers: cabecalhos(TOKEN_A),
    });
    expect(pagina3.json()).toEqual({ itens: [], proxima_pagina: null });

    const listaB = await servidor.inject({
      method: 'GET',
      url: '/api/v1/lancamentos',
      headers: cabecalhos(TOKEN_B),
    });
    expect(listaB.json().itens).toHaveLength(1);
    expect(listaB.json().itens[0].valor_centavos).toBe(300);
  });

  it('ordena por data_lancamento e id decrescentes', async () => {
    for (const chave of ['ordem-1', 'ordem-2', 'ordem-3']) {
      await criarViaHttp(TOKEN_A, chave);
    }
    const resposta = await servidor.inject({
      method: 'GET',
      url: '/api/v1/lancamentos',
      headers: cabecalhos(TOKEN_A),
    });
    const itens = resposta.json().itens as Array<{ data_lancamento: string; id: string }>;
    expect(itens).toHaveLength(3);
    const ordenados = [...itens].sort((a, b) => {
      const diferencaData = Date.parse(b.data_lancamento) - Date.parse(a.data_lancamento);
      if (diferencaData !== 0) {
        return diferencaData;
      }
      return b.id.localeCompare(a.id);
    });
    expect(itens).toEqual(ordenados);
  });

  it('rejeita filtros de período e paginação inválida', async () => {
    const comFiltro = await servidor.inject({
      method: 'GET',
      url: '/api/v1/lancamentos?from=2026-12-01&to=2026-12-31',
      headers: cabecalhos(TOKEN_A),
    });
    expect(comFiltro.statusCode).toBe(400);

    const paginaZero = await servidor.inject({
      method: 'GET',
      url: '/api/v1/lancamentos?pagina=0',
      headers: cabecalhos(TOKEN_A),
    });
    expect(paginaZero.statusCode).toBe(400);
    expect(paginaZero.json().erro.codigo).toBe('REQUISICAO_INVALIDA');
  });

  it('exige autenticação', async () => {
    const resposta = await servidor.inject({ method: 'GET', url: '/api/v1/lancamentos' });
    expect(resposta.statusCode).toBe(401);
  });
});

describe('rotas operacionais e isolamento de schema', () => {
  it('expõe health e ready sem autenticação', async () => {
    const health = await servidor.inject({ method: 'GET', url: '/health' });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toEqual({ status: 'ok', servico: 'lancamentos' });

    const ready = await servidor.inject({ method: 'GET', url: '/ready' });
    expect(ready.statusCode).toBe(200);
    expect(ready.json()).toMatchObject({
      status: 'ok',
      servico: 'lancamentos',
      verificacoes: { banco: 'ok', rabbitmq: 'ok' },
    });
  });

  it('retorna 503 no ready quando o banco está indisponível', async () => {
    const servidorIndisponivel = criarServidor({
      registrarLancamento: async () => {
        throw new Error('não deveria ser chamado');
      },
      consultarLancamentos: async () => ({ itens: [], proximaPagina: null }),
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

  it('impede que o usuário do consolidado leia o schema de lançamentos', async () => {
    const cliente = new Client({ connectionString: URL_BANCO_CONSOLIDADO_TESTE });
    await cliente.connect();
    try {
      await expect(
        cliente.query('SELECT 1 FROM lancamentos.lancamentos LIMIT 1'),
      ).rejects.toThrow(/permission denied/);
    } finally {
      await cliente.end();
    }
  });
});
