import encoding from 'k6/encoding';
import http from 'k6/http';
import { check } from 'k6';

const URL_BASE = __ENV.URL_BASE || 'http://localhost:3002';
const ID_COMERCIANTE = __ENV.ID_COMERCIANTE || 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const DATA = __ENV.DATA || '2026-12-24';
const TAXA_RPS = Number(__ENV.TAXA_RPS || 50);
const DURACAO = __ENV.DURACAO || '2m';

function gerarTokenJwtFicticio(idComerciante) {
  const cabecalho = encoding.b64encode(JSON.stringify({ alg: 'none', typ: 'JWT' }), 'rawurl');
  const payload = encoding.b64encode(
    JSON.stringify({ id_comerciante: idComerciante }),
    'rawurl',
  );
  return `${cabecalho}.${payload}.pseudo-assinatura`;
}

const TOKEN_JWT = __ENV.TOKEN_JWT || gerarTokenJwtFicticio(ID_COMERCIANTE);

export const options = {
  scenarios: {
    consulta_saldo_50_rps: {
      executor: 'constant-arrival-rate',
      rate: TAXA_RPS,
      timeUnit: '1s',
      duration: DURACAO,
      preAllocatedVUs: 50,
      maxVUs: 100,
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.05'],
    http_req_duration: ['p(95)<150'],
    checks: ['rate>0.95'],
  },
};

export default function () {
  const resposta = http.get(`${URL_BASE}/api/v1/saldos-diarios/${DATA}`, {
    headers: { Authorization: `Bearer ${TOKEN_JWT}` },
    tags: { endpoint: 'saldo_diario' },
  });
  check(resposta, {
    'status 200': (r) => r.status === 200,
    'saldo esperado': (r) => r.status === 200 && r.json('saldo_centavos') === 123456,
  });
}
