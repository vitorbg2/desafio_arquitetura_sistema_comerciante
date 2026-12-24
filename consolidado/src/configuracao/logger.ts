import { pino, type DestinationStream, type Logger } from 'pino';
import type { NivelLog } from './ambiente';

export function opcoesLogger(nivel: NivelLog) {
  return {
    level: nivel,
    serializers: {
      erro: pino.stdSerializers.err,
    },
  };
}

export function criarLogger(nivel: NivelLog, destino?: DestinationStream): Logger {
  const opcoes = opcoesLogger(nivel);
  return destino ? pino(opcoes, destino) : pino(opcoes);
}
