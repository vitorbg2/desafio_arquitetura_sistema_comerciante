import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const URL_LANCAMENTOS = process.env.URL_LANCAMENTOS ?? 'http://localhost:3001';
const URL_CONSOLIDADO = process.env.URL_CONSOLIDADO ?? 'http://localhost:3002';

function gerarTokenJwtFicticio(idComerciante) {
  const cabecalho = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ id_comerciante: idComerciante })).toString(
    'base64url',
  );
  return `${cabecalho}.${payload}.pseudo-assinatura`;
}

async function aguardar(condicao, descricao, tempoLimiteMs = 15000) {
  const inicio = Date.now();
  let ultimoErro = 'condição não satisfeita';
  while (Date.now() - inicio < tempoLimiteMs) {
    try {
      const resultado = await condicao();
      if (resultado) {
        return resultado;
      }
      ultimoErro = 'condição retornou falso';
    } catch (erro) {
      ultimoErro = erro instanceof Error ? erro.message : String(erro);
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Tempo limite aguardando ${descricao}: ${ultimoErro}`);
}

async function requisitar(url, opcoes = {}) {
  const resposta = await fetch(url, opcoes);
  const texto = await resposta.text();
  let corpo;
  try {
    corpo = texto ? JSON.parse(texto) : null;
  } catch {
    corpo = texto;
  }
  return { status: resposta.status, headers: resposta.headers, corpo };
}

async function principal() {
  await aguardar(async () => {
    const [healthLancamentos, healthConsolidado] = await Promise.all([
      requisitar(`${URL_LANCAMENTOS}/health`),
      requisitar(`${URL_CONSOLIDADO}/health`),
    ]);
    return healthLancamentos.status === 200 && healthConsolidado.status === 200;
  }, 'serviços saudáveis');

  const idComerciante = randomUUID();
  const idOutroComerciante = randomUUID();
  const token = gerarTokenJwtFicticio(idComerciante);
  const tokenOutro = gerarTokenJwtFicticio(idOutroComerciante);
  const chaveIdempotencia = `e2e-${randomUUID()}`;

  const semToken = await requisitar(`${URL_LANCAMENTOS}/api/v1/lancamentos`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': chaveIdempotencia },
    body: JSON.stringify({ tipo: 'credito', valor_centavos: 100 }),
  });
  assert.equal(semToken.status, 401, 'POST sem token deve retornar 401');

  const payloadCredito = { tipo: 'credito', valor_centavos: 15000, descricao: 'E2E crédito' };
  const credito = await requisitar(`${URL_LANCAMENTOS}/api/v1/lancamentos`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      'idempotency-key': chaveIdempotencia,
      'x-correlation-id': 'e2e-correlacao',
    },
    body: JSON.stringify(payloadCredito),
  });
  assert.equal(credito.status, 201, `POST crédito deveria retornar 201: ${JSON.stringify(credito.corpo)}`);
  assert.equal(credito.corpo.valor_centavos, 15000);
  assert.equal(credito.corpo.data_competencia, credito.corpo.data_lancamento.slice(0, 10));
  assert.equal(credito.headers.get('x-correlation-id'), 'e2e-correlacao');

  const replay = await requisitar(`${URL_LANCAMENTOS}/api/v1/lancamentos`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      'idempotency-key': chaveIdempotencia,
    },
    body: JSON.stringify(payloadCredito),
  });
  assert.equal(replay.status, 200, 'replay idempotente deveria retornar 200');
  assert.equal(replay.corpo.id, credito.corpo.id);
  assert.equal(replay.headers.get('idempotency-replayed'), 'true');

  const debito = await requisitar(`${URL_LANCAMENTOS}/api/v1/lancamentos`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      'idempotency-key': `e2e-${randomUUID()}`,
    },
    body: JSON.stringify({ tipo: 'debito', valor_centavos: 5000 }),
  });
  assert.equal(debito.status, 201);

  const conflito = await requisitar(`${URL_LANCAMENTOS}/api/v1/lancamentos`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      'idempotency-key': chaveIdempotencia,
    },
    body: JSON.stringify({ tipo: 'credito', valor_centavos: 999 }),
  });
  assert.equal(conflito.status, 409);

  const lista = await requisitar(`${URL_LANCAMENTOS}/api/v1/lancamentos?pagina=1&limite=1`, {
    headers: { authorization: `Bearer ${token}` },
  });
  assert.equal(lista.status, 200);
  assert.equal(lista.corpo.itens.length, 1);
  assert.equal(lista.corpo.proxima_pagina, 2);

  const listaOutro = await requisitar(`${URL_LANCAMENTOS}/api/v1/lancamentos`, {
    headers: { authorization: `Bearer ${tokenOutro}` },
  });
  assert.equal(listaOutro.status, 200);
  assert.deepEqual(listaOutro.corpo, { itens: [], proxima_pagina: null });

  const data = credito.corpo.data_competencia;
  const saldo = await aguardar(async () => {
    const resposta = await requisitar(`${URL_CONSOLIDADO}/api/v1/saldos-diarios/${data}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    if (resposta.status !== 200) {
      return false;
    }
    return resposta.corpo.total_creditos_centavos === 15000 &&
      resposta.corpo.total_debitos_centavos === 5000
      ? resposta.corpo
      : false;
  }, 'projeção do saldo diário');

  assert.equal(saldo.saldo_centavos, 10000);
  assert.ok(saldo.atualizado_em);

  const saldoOutro = await requisitar(`${URL_CONSOLIDADO}/api/v1/saldos-diarios/${data}`, {
    headers: { authorization: `Bearer ${tokenOutro}` },
  });
  assert.equal(saldoOutro.status, 200);
  assert.deepEqual(saldoOutro.corpo, {
    data,
    total_creditos_centavos: 0,
    total_debitos_centavos: 0,
    saldo_centavos: 0,
    atualizado_em: null,
  });

  const semTokenSaldo = await requisitar(`${URL_CONSOLIDADO}/api/v1/saldos-diarios/${data}`);
  assert.equal(semTokenSaldo.status, 401);

  const dataInvalida = await requisitar(`${URL_CONSOLIDADO}/api/v1/saldos-diarios/2026-02-30`, {
    headers: { authorization: `Bearer ${token}` },
  });
  assert.equal(dataInvalida.status, 400);

  console.log(
    JSON.stringify(
      {
        status: 'ok',
        id_comerciante: idComerciante,
        data_competencia: data,
        saldo_final: saldo,
      },
      null,
      2,
    ),
  );
}

principal().catch((erro) => {
  console.error('Fluxo ponta a ponta falhou:', erro);
  process.exit(1);
});
