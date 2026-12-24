import { createHash } from 'node:crypto';
import type { DadosNovoLancamento } from './lancamento';

export function calcularHashRequisicao(dados: DadosNovoLancamento): string {
  const conteudoCanonico = JSON.stringify({
    tipo: dados.tipo,
    valor_centavos: dados.valorCentavos,
    descricao: dados.descricao,
  });
  return createHash('sha256').update(conteudoCanonico).digest('hex');
}
