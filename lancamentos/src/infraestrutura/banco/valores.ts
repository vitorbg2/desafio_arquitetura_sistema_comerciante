export function paraNumeroSeguro(valor: string | number): number {
  const numero = typeof valor === 'number' ? valor : Number(valor);
  if (!Number.isSafeInteger(numero)) {
    throw new Error(`Valor inteiro fora do intervalo seguro: ${String(valor)}`);
  }
  return numero;
}
