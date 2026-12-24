import { randomUUID } from 'node:crypto';
import { calcularHashRequisicao } from '../dominio/idempotencia';
import type {
  ParametrosRegistrarLancamento,
  RepositorioLancamentos,
  ResultadoRegistrarLancamento,
} from './portas';

export async function registrarLancamento(
  repositorio: RepositorioLancamentos,
  parametros: ParametrosRegistrarLancamento,
): Promise<ResultadoRegistrarLancamento> {
  return repositorio.registrarComOutbox({
    idLancamento: randomUUID(),
    idEvento: randomUUID(),
    idComerciante: parametros.idComerciante,
    chaveIdempotencia: parametros.chaveIdempotencia,
    hashRequisicao: calcularHashRequisicao(parametros.dados),
    dados: parametros.dados,
    idCorrelacao: parametros.idCorrelacao,
  });
}
