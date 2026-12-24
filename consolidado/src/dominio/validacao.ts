import { z } from 'zod';
import { ehDataValida } from './datas';

export const esquemaParametrosData = z.object({
  data: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida')
    .refine(ehDataValida, 'Data inválida')
    .describe('Data no formato YYYY-MM-DD (UTC), validada no calendário'),
});
