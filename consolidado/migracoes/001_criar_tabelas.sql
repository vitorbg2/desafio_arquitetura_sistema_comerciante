CREATE TABLE consolidado.saldos_diarios (
  id_comerciante UUID NOT NULL,
  data DATE NOT NULL,
  total_creditos_centavos BIGINT NOT NULL DEFAULT 0,
  total_debitos_centavos BIGINT NOT NULL DEFAULT 0,
  saldo_centavos BIGINT GENERATED ALWAYS AS (total_creditos_centavos - total_debitos_centavos) STORED,
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (id_comerciante, data)
);

CREATE TABLE consolidado.eventos_processados (
  id_evento UUID PRIMARY KEY,
  processado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);
