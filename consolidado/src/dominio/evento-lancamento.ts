import { z } from 'zod';
import { ehDataValida } from './datas';
import { ErroEventoInvalido } from './erros';

const esquemaEventoLancamento = z.strictObject({
  id_evento: z.string().uuid(),
  tipo_evento: z.literal('lancamento.criado.v1'),
  ocorrido_em: z.string().min(1),
  id_correlacao: z.string().min(1),
  dados: z.strictObject({
    id_lancamento: z.string().uuid(),
    id_comerciante: z.string().uuid(),
    tipo: z.enum(['credito', 'debito']),
    valor_centavos: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    data_lancamento: z.string().min(1),
    data_competencia: z.string().refine(ehDataValida, 'Data de competência inválida'),
  }),
});

export type EventoLancamento = z.infer<typeof esquemaEventoLancamento>;

export function validarEventoLancamento(entrada: unknown): EventoLancamento {
  const resultado = esquemaEventoLancamento.safeParse(entrada);
  if (!resultado.success) {
    throw new ErroEventoInvalido();
  }
  return resultado.data;
}
