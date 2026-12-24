CREATE ROLE usuario_lancamentos LOGIN PASSWORD 'senha_lancamentos';
CREATE ROLE usuario_consolidado LOGIN PASSWORD 'senha_consolidado';

CREATE DATABASE fluxo_caixa OWNER postgres;
CREATE DATABASE fluxo_caixa_teste OWNER postgres;

\connect fluxo_caixa

REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT CONNECT ON DATABASE fluxo_caixa TO usuario_lancamentos, usuario_consolidado;

CREATE SCHEMA lancamentos AUTHORIZATION usuario_lancamentos;
CREATE SCHEMA consolidado AUTHORIZATION usuario_consolidado;

ALTER ROLE usuario_lancamentos IN DATABASE fluxo_caixa SET search_path = lancamentos;
ALTER ROLE usuario_consolidado IN DATABASE fluxo_caixa SET search_path = consolidado;

\connect fluxo_caixa_teste

REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT CONNECT ON DATABASE fluxo_caixa_teste TO usuario_lancamentos, usuario_consolidado;

CREATE SCHEMA lancamentos AUTHORIZATION usuario_lancamentos;
CREATE SCHEMA consolidado AUTHORIZATION usuario_consolidado;

ALTER ROLE usuario_lancamentos IN DATABASE fluxo_caixa_teste SET search_path = lancamentos;
ALTER ROLE usuario_consolidado IN DATABASE fluxo_caixa_teste SET search_path = consolidado;
