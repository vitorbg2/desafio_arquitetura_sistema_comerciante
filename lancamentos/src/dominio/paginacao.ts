export function calcularDeslocamento(pagina: number, limite: number): number {
  return (pagina - 1) * limite;
}

export function calcularProximaPagina(
  pagina: number,
  quantidadeItens: number,
  limite: number,
): number | null {
  return quantidadeItens > limite ? pagina + 1 : null;
}
