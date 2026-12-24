export interface SaldoDiario {
  data: string;
  totalCreditosCentavos: number;
  totalDebitosCentavos: number;
  saldoCentavos: number;
  atualizadoEm: Date | null;
}

export function criarSaldoZerado(data: string): SaldoDiario {
  return {
    data,
    totalCreditosCentavos: 0,
    totalDebitosCentavos: 0,
    saldoCentavos: 0,
    atualizadoEm: null,
  };
}
