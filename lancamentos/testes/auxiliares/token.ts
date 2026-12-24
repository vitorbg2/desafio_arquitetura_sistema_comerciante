export function gerarTokenJwtFicticio(idComerciante: string): string {
  const cabecalho = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ id_comerciante: idComerciante })).toString(
    'base64url',
  );
  return `${cabecalho}.${payload}.pseudo-assinatura`;
}
