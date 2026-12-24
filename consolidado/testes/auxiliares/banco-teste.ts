import path from 'node:path';
import { Pool } from 'pg';
import { executarMigracoes } from '../../src/migrar';

export const URL_BANCO_TESTE =
  process.env.URL_BANCO_TESTE ??
  'postgres://usuario_consolidado:senha_consolidado@localhost:5432/fluxo_caixa_teste';

export const URL_RABBITMQ_TESTE =
  process.env.URL_RABBITMQ_TESTE ?? 'amqp://guest:guest@localhost:5672';

export async function prepararBancoTeste(): Promise<Pool> {
  await executarMigracoes(URL_BANCO_TESTE, path.resolve(process.cwd(), 'migracoes'));
  return new Pool({ connectionString: URL_BANCO_TESTE });
}

export async function limparBancoTeste(pool: Pool): Promise<void> {
  await pool.query('TRUNCATE consolidado.eventos_processados, consolidado.saldos_diarios');
}

export async function aguardar(
  condicao: () => boolean | Promise<boolean>,
  tempoLimiteMs = 5000,
  intervaloMs = 25,
): Promise<void> {
  const inicio = Date.now();
  while (Date.now() - inicio < tempoLimiteMs) {
    if (await condicao()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, intervaloMs));
  }
  throw new Error('Tempo limite aguardando condição');
}
