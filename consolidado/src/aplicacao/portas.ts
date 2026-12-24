import type { EventoLancamento } from '../dominio/evento-lancamento';
import type { SaldoDiario } from '../dominio/saldo-diario';

export interface ProjecaoSaldoDiario {
  registrarEvento(evento: EventoLancamento): Promise<'processado' | 'duplicado'>;
  consultarSaldo(idComerciante: string, data: string): Promise<SaldoDiario | null>;
}
