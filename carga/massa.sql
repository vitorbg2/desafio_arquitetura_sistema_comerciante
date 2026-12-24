INSERT INTO consolidado.saldos_diarios (
  id_comerciante,
  data,
  total_creditos_centavos,
  total_debitos_centavos,
  atualizado_em
)
VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '2026-12-24', 200000, 76544, now())
ON CONFLICT (id_comerciante, data) DO UPDATE SET
  total_creditos_centavos = EXCLUDED.total_creditos_centavos,
  total_debitos_centavos = EXCLUDED.total_debitos_centavos,
  atualizado_em = now();
