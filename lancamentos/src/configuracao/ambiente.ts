import { z } from 'zod';

export const NIVEIS_LOG = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

export type NivelLog = (typeof NIVEIS_LOG)[number];

const URL_BANCO_PADRAO =
  'postgres://usuario_lancamentos:senha_lancamentos@localhost:5432/fluxo_caixa';
const URL_RABBITMQ_PADRAO = 'amqp://guest:guest@localhost:5672';

const esquemaAmbiente = z.object({
  PORTA: z.coerce.number().int().min(1).max(65535).default(3001),
  URL_BANCO: z.string().min(1).default(URL_BANCO_PADRAO),
  URL_RABBITMQ: z.string().min(1).default(URL_RABBITMQ_PADRAO),
  INTERVALO_POLLING_OUTBOX_MS: z.coerce.number().int().positive().default(2000),
  TAMANHO_LOTE_OUTBOX: z.coerce.number().int().positive().max(1000).default(100),
  NIVEL_LOG: z.enum(NIVEIS_LOG).default('info'),
});

export type Ambiente = z.infer<typeof esquemaAmbiente>;

export function carregarAmbiente(origem: NodeJS.ProcessEnv = process.env): Ambiente {
  const resultado = esquemaAmbiente.safeParse(origem);
  if (!resultado.success) {
    throw new Error(`Configuração de ambiente inválida: ${resultado.error.message}`);
  }
  return resultado.data;
}
