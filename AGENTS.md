# AGENTS.md

Guia operacional para agentes de IA neste repositório. Leia antes de editar código.

## Visão geral

Monorepo com dois serviços Node.js independentes na raiz, sem código compartilhado:

- `lancamentos/`: API de lançamentos financeiros, idempotência, outbox transacional e worker de publicação.
- `consolidado/`: consumidor RabbitMQ idempotente, projeção de saldo diário e API de consulta.

Infra local: PostgreSQL (um schema por serviço) e RabbitMQ via `docker-compose.yml`.

## Comandos essenciais

Rode comandos npm sempre dentro do serviço (`lancamentos/` ou `consolidado/`).

```bash
docker compose up -d postgres rabbitmq     # infra para dev e testes de integração
docker compose up --build -d               # stack completa
docker compose down -v                     # resetar dados e bancos

# Por serviço
npm ci
npm run migrate
npm run dev
npm run lint && npm run typecheck && npm run build
npm test                   # unitários
npm run test:integration   # exige postgres e rabbitmq

make e2e                   # fluxo ponta a ponta (stack completa)
make k6                    # carga k6 (stack completa)
```

Testes de integração usam o banco `fluxo_caixa_teste` (TRUNCATE entre testes) e filas/exchanges temporários no RabbitMQ. Nunca aponte testes para `fluxo_caixa`.

## Convenções de código

- Domínio, API, banco e negócio em pt-BR sem acentos (`lancamento`, `id_comerciante`, `valor_centavos`, `saldos_diarios`). Termos técnicos em inglês (`POST`, `JSON`, `JWT`, `outbox`, `worker`, `retry`, `DLQ`, `cache`, `schema`, SQL e bibliotecas).
- Sem comentários desnecessários; nomes expressam intenção. Sem travessão, use hífen.
- TypeScript strict, CommonJS via `module: Node16`, Zod 4, Fastify 5, `pg` com SQL explícito, `amqplib` 2.4 com tipos próprios, pino, Vitest 5.
- Sem ORM, framework de DI ou biblioteca compartilhada entre serviços; duplicações pequenas e intencionais são aceitas.
- `tsconfig.json` compila `src/`; `tsconfig.test.json` cobre `src/` + `testes/`; `npm run typecheck` roda ambos.
- Valide entradas e variáveis de ambiente com Zod, usando schemas estritos para bodies/query quando aplicável.

## Invariantes arquiteturais

Não quebre estas regras sem atualizar ADR e documentação:

- **Outbox transacional**: lançamento e registro em `lancamentos.outbox_eventos` na mesma transação ACID. Nunca publique direto de rota HTTP.
- **Worker do outbox**: polling com `FOR UPDATE SKIP LOCKED`, publisher confirms, `publicado_em` no commit e rollback em falha. Nenhum evento descartado; duplicatas são aceitáveis.
- **Consumidor idempotente**: `consolidado.eventos_processados` e upsert aditivo em `consolidado.saldos_diarios` na mesma transação; `ack` só após commit. Aritmética de crédito/débito somente no SQL.
- **Topologia RabbitMQ**: exchange `lancamentos.eventos`, fila `consolidado.lancamentos`, retry `consolidado.lancamentos.retry` (TTL 10s) e DLQ `consolidado.lancamentos.dlq`. As constantes de topologia dos dois serviços e a declaração do publisher devem permanecer equivalentes.
- **Resiliência**: APIs sobem e operam sem RabbitMQ e sem o outro serviço. `/ready` depende apenas do banco próprio; status do broker é informativo.
- **Imutabilidade**: `lancamentos.lancamentos` é append-only (trigger bloqueia `UPDATE`/`DELETE`). Sem endpoints de alteração/exclusão; correções serão por estorno.
- **Identidade**: `id_comerciante` vem exclusivamente do payload do JWT fictício (`Authorization: Bearer`); nunca aceite em body, query ou path. Não valide assinatura/expiração sem pedido explícito.
- **Data e dinheiro**: `data_lancamento = now()` e `data_competencia` em UTC são definidas pelo servidor; o cliente não envia data/hora. Centavos em `BIGINT`, aritmética só no SQL; converta na borda com `paraNumeroSeguro` (`infraestrutura/banco/valores.ts`).
- **Isolamento**: cada serviço usa apenas o próprio schema (`lancamentos` ou `consolidado`) e usuário próprio; sem FKs, joins ou consultas cross-schema. `infra/postgres/init/01-banco-schemas.sql` só roda em volume novo.
- **Migrations**: SQL versionado em `<servico>/migracoes/`, controlado por `<schema>.migracoes` e advisory lock próprio (101 em lançamentos, 102 em consolidado). Nunca edite migration aplicada; crie novo arquivo.
- **Contratos HTTP**: erros no envelope `{ erro: { codigo, mensagem, detalhes?, id_correlacao } }` com códigos em pt-BR. `POST /api/v1/lancamentos` retorna 201, replay idempotente 200 com `Idempotency-Replayed: true`, conflito 409. `GET /api/v1/lancamentos` tem apenas paginação por offset (`pagina`, `limite`, `proxima_pagina`), sem filtros de período. Consolidado sem lançamentos retorna 200 com zeros e `atualizado_em: null`.

## Banco de dados

- `lancamentos.lancamentos`: imutável; PK `id`; unique `(id_comerciante, chave_idempotencia)`.
- `lancamentos.outbox_eventos`: `conteudo JSONB`; índice parcial `WHERE publicado_em IS NULL`.
- `consolidado.saldos_diarios`: PK `(id_comerciante, data)`, `saldo_centavos` gerado.
- `consolidado.eventos_processados`: PK `id_evento`.
- Credenciais locais: `usuario_lancamentos`/`senha_lancamentos` e `usuario_consolidado`/`senha_consolidado`; bancos `fluxo_caixa` e `fluxo_caixa_teste`.

## Onde mexer

- Domínio/validação: `src/dominio/` e `src/aplicacao/`.
- HTTP/erros/autenticação: `src/infraestrutura/http/`.
- SQL/transações: `src/infraestrutura/banco/` e `migracoes/`.
- RabbitMQ/topologia/worker/consumidor: `src/infraestrutura/mensageria/`.
- Composição/ciclo de vida: `src/app.ts` e `src/main.ts`.
- Variáveis de ambiente: `src/configuracao/ambiente.ts`, `docker-compose.yml`, `.env.example`.
- Testes: `testes/unitarios/` (sem infra), `testes/integracao/` (Postgres/Rabbit reais), helpers em `testes/auxiliares/`.
- E2E: `testes-e2e/fluxo-completo.mjs`. Carga: `carga/`.

Ao mudar comportamento observável, atualize os testes correspondentes e a documentação afetada (`README.md`, `docs/arquitetura-alvo.md`). Decisões arquiteturais novas viram ADR em `docs/adrs/`.

## Definição de pronto

1. `lint`, `typecheck`, `build`, `test` e `test:integration` verdes nos serviços alterados.
2. Mudança entre serviços ou contratos: rode `make e2e` com a stack completa.
3. Mudança na leitura do consolidado: reavalie `make k6`.
4. Sem vulnerabilidades novas relevantes (`npm audit`), segredos no repositório ou dados de negócio em logs.
5. Documentação atualizada e invariantes preservados.
