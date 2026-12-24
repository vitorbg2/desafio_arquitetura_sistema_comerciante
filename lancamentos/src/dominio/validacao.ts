import { z } from 'zod';

const esquemaTipo = z.enum(['credito', 'debito']).describe('Tipo do lançamento');

const esquemaValorCentavos = z
  .number()
  .int()
  .positive()
  .max(Number.MAX_SAFE_INTEGER)
  .describe('Valor em centavos, inteiro positivo');

const esquemaDescricao = z
  .string()
  .trim()
  .max(255)
  .nullish()
  .describe('Descrição opcional, com até 255 caracteres');

export const esquemaCriarLancamento = z.strictObject({
  tipo: esquemaTipo,
  valor_centavos: esquemaValorCentavos,
  descricao: esquemaDescricao.transform((valor) => (valor ? valor : null)),
});

export const esquemaCriarLancamentoDocumentacao = z
  .strictObject({
    tipo: esquemaTipo,
    valor_centavos: esquemaValorCentavos,
    descricao: esquemaDescricao,
  })
  .describe('Payload de criação de lançamento');

export type EntradaCriarLancamento = z.infer<typeof esquemaCriarLancamento>;

export const esquemaConsultaParametros = z.strictObject({
  pagina: z.coerce
    .number()
    .int()
    .min(1)
    .max(1_000_000)
    .default(1)
    .describe('Página solicitada, iniciando em 1'),
  limite: z.coerce
    .number()
    .int()
    .min(1)
    .max(100)
    .default(20)
    .describe('Quantidade de itens por página, de 1 a 100'),
});

export type EntradaConsultaParametros = z.infer<typeof esquemaConsultaParametros>;
