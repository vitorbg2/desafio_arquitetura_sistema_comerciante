import type {
  ParametrosConsultarLancamentos,
  RepositorioLancamentos,
  ResultadoConsultarLancamentos,
} from './portas';

export async function consultarLancamentos(
  repositorio: RepositorioLancamentos,
  parametros: ParametrosConsultarLancamentos,
): Promise<ResultadoConsultarLancamentos> {
  return repositorio.consultar(parametros);
}
