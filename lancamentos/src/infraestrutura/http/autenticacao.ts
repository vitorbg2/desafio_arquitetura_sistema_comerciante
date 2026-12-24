import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { ErroNaoAutenticado } from './erros';

declare module 'fastify' {
  interface FastifyRequest {
    idComerciante: string;
  }
}

const esquemaPayloadJwt = z.object({
  id_comerciante: z.string().uuid(),
});

export function extrairIdComercianteDoToken(cabecalhoAuthorization: string | undefined): string {
  if (!cabecalhoAuthorization) {
    throw new ErroNaoAutenticado();
  }

  const partesCabecalho = cabecalhoAuthorization.trim().split(/\s+/);
  if (partesCabecalho.length !== 2 || partesCabecalho[0] !== 'Bearer') {
    throw new ErroNaoAutenticado();
  }

  const token = partesCabecalho[1];
  if (!token) {
    throw new ErroNaoAutenticado();
  }

  const partesToken = token.split('.');
  if (partesToken.length !== 3 || partesToken.some((parte) => parte.length === 0)) {
    throw new ErroNaoAutenticado();
  }

  let payload: unknown;
  try {
    const payloadDecodificado = Buffer.from(partesToken[1] ?? '', 'base64url').toString('utf8');
    payload = JSON.parse(payloadDecodificado);
  } catch {
    throw new ErroNaoAutenticado();
  }

  const resultado = esquemaPayloadJwt.safeParse(payload);
  if (!resultado.success) {
    throw new ErroNaoAutenticado();
  }
  return resultado.data.id_comerciante;
}

export async function autenticarRequisicao(
  requisicao: FastifyRequest,
  _resposta: FastifyReply,
): Promise<void> {
  requisicao.idComerciante = extrairIdComercianteDoToken(requisicao.headers.authorization);
}
