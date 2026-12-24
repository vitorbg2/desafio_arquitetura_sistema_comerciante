import { randomUUID } from 'node:crypto';
import { ErroValidacao } from './erros';

const ESQUEMA_CORRELACAO = /^[A-Za-z0-9._:-]{1,128}$/;
const MENSAGEM_CORRELACAO_INVALIDA =
  'Cabeçalho deve conter de 1 a 128 caracteres entre letras, números, ponto, hífen, underscore ou dois-pontos';

type CabecalhoCorrelacao = string | string[] | undefined;

export function gerarIdCorrelacao(cabecalho: CabecalhoCorrelacao): string {
  if (typeof cabecalho === 'string') {
    const valor = cabecalho.trim();
    if (ESQUEMA_CORRELACAO.test(valor)) {
      return valor;
    }
  }
  return randomUUID();
}

export function validarIdCorrelacao(cabecalho: CabecalhoCorrelacao): void {
  if (cabecalho === undefined) {
    return;
  }
  const valor = typeof cabecalho === 'string' ? cabecalho.trim() : '';
  if (!ESQUEMA_CORRELACAO.test(valor)) {
    throw new ErroValidacao([
      {
        caminho: 'X-Correlation-Id',
        mensagem: MENSAGEM_CORRELACAO_INVALIDA,
      },
    ]);
  }
}
