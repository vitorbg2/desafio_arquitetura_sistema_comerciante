import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { Client } from 'pg';

const URL_BANCO_PADRAO =
  'postgres://usuario_consolidado:senha_consolidado@localhost:5432/fluxo_caixa';
const CHAVE_LOCK_MIGRACOES = 102;
const ESQUEMA = 'consolidado';

export async function executarMigracoes(
  urlBanco: string,
  diretorioMigracoes: string,
): Promise<void> {
  const cliente = new Client({ connectionString: urlBanco });
  await cliente.connect();
  try {
    await cliente.query('SELECT pg_advisory_lock($1)', [CHAVE_LOCK_MIGRACOES]);
    await cliente.query(`
      CREATE TABLE IF NOT EXISTS ${ESQUEMA}.migracoes (
        versao TEXT PRIMARY KEY,
        aplicada_em TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    const arquivos = (await readdir(diretorioMigracoes))
      .filter((arquivo) => arquivo.endsWith('.sql'))
      .sort();
    const aplicadas = await cliente.query<{ versao: string }>(
      `SELECT versao FROM ${ESQUEMA}.migracoes`,
    );
    const conjuntoAplicadas = new Set(aplicadas.rows.map((linha) => linha.versao));

    for (const arquivo of arquivos) {
      if (conjuntoAplicadas.has(arquivo)) {
        continue;
      }
      const sql = await readFile(path.join(diretorioMigracoes, arquivo), 'utf8');
      try {
        await cliente.query('BEGIN');
        await cliente.query(sql);
        await cliente.query(`INSERT INTO ${ESQUEMA}.migracoes (versao) VALUES ($1)`, [arquivo]);
        await cliente.query('COMMIT');
      } catch (erro) {
        await cliente.query('ROLLBACK').catch(() => undefined);
        throw erro;
      }
    }
  } finally {
    await cliente.query('SELECT pg_advisory_unlock($1)', [CHAVE_LOCK_MIGRACOES]).catch(
      () => undefined,
    );
    await cliente.end();
  }
}

async function principal(): Promise<void> {
  const urlBanco = process.env.URL_BANCO ?? URL_BANCO_PADRAO;
  const diretorioMigracoes = path.resolve(process.cwd(), 'migracoes');
  await executarMigracoes(urlBanco, diretorioMigracoes);
  console.log('Migrações de consolidado aplicadas com sucesso');
}

if (require.main === module) {
  principal().catch((erro) => {
    console.error('Falha ao aplicar migrações de consolidado', erro);
    process.exit(1);
  });
}
