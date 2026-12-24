import { describe, expect, it } from 'vitest';
import { criarLogger } from '../../src/configuracao/logger';

describe('logger', () => {
  it('serializa Error no campo erro com mensagem e stack', () => {
    const linhas: Record<string, unknown>[] = [];
    const logger = criarLogger('error', {
      write(linha: string) {
        linhas.push(JSON.parse(linha) as Record<string, unknown>);
      },
    });

    logger.error({ erro: new Error('falha de teste') }, 'erro inesperado');

    expect(linhas).toHaveLength(1);
    expect(linhas[0]).toMatchObject({
      msg: 'erro inesperado',
      erro: {
        type: 'Error',
        message: 'falha de teste',
      },
    });
    const erro = linhas[0]?.erro as { stack?: string } | undefined;
    expect(erro?.stack).toContain('Error: falha de teste');
  });
});
