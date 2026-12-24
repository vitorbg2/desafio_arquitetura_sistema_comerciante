CREATE TABLE lancamentos.lancamentos (
  id UUID PRIMARY KEY,
  id_comerciante UUID NOT NULL,
  chave_idempotencia TEXT NOT NULL,
  hash_requisicao TEXT NOT NULL,
  tipo TEXT NOT NULL CHECK (tipo IN ('credito', 'debito')),
  valor_centavos BIGINT NOT NULL CHECK (valor_centavos > 0),
  descricao TEXT,
  data_lancamento TIMESTAMPTZ NOT NULL,
  data_competencia DATE NOT NULL,
  CONSTRAINT uq_lancamentos_comerciante_idempotencia
    UNIQUE (id_comerciante, chave_idempotencia)
);

CREATE INDEX idx_lancamentos_comerciante_data
  ON lancamentos.lancamentos (id_comerciante, data_lancamento DESC, id DESC);

CREATE TABLE lancamentos.outbox_eventos (
  id UUID PRIMARY KEY,
  id_lancamento UUID NOT NULL REFERENCES lancamentos.lancamentos(id),
  id_comerciante UUID NOT NULL,
  tipo_evento TEXT NOT NULL,
  conteudo JSONB NOT NULL,
  id_correlacao TEXT,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  publicado_em TIMESTAMPTZ
);

CREATE INDEX idx_outbox_pendentes
  ON lancamentos.outbox_eventos (criado_em)
  WHERE publicado_em IS NULL;

CREATE FUNCTION lancamentos.impedir_alteracao_lancamento()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Lançamentos são imutáveis e não podem ser alterados ou removidos';
END;
$$;

CREATE TRIGGER trg_impedir_alteracao_lancamento
BEFORE UPDATE OR DELETE ON lancamentos.lancamentos
FOR EACH ROW EXECUTE FUNCTION lancamentos.impedir_alteracao_lancamento();
