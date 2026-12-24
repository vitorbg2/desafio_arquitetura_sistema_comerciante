import { validarEventoLancamento } from '../dominio/evento-lancamento';
import type { ProjecaoSaldoDiario } from './portas';

export async function processarEventoLancamento(
  projecao: ProjecaoSaldoDiario,
  entrada: unknown,
): Promise<'processado' | 'duplicado'> {
  const evento = validarEventoLancamento(entrada);
  return projecao.registrarEvento(evento);
}
