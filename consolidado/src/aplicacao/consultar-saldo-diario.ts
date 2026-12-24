import { criarSaldoZerado, type SaldoDiario } from '../dominio/saldo-diario';
import type { ProjecaoSaldoDiario } from './portas';

export async function consultarSaldoDiario(
  projecao: ProjecaoSaldoDiario,
  idComerciante: string,
  data: string,
): Promise<SaldoDiario> {
  const saldo = await projecao.consultarSaldo(idComerciante, data);
  return saldo ?? criarSaldoZerado(data);
}
