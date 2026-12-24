# Controle de Fluxo de Caixa - Desafio de Arquitetura

Solução MVP para controle de fluxo de caixa diário de comerciantes, composta por dois serviços Node.js independentes:

- **`lancamentos/`**: registra lançamentos de crédito e débito, garante idempotência, imutabilidade, isolamento por comerciante e publica eventos via Transactional Outbox.
- **`consolidado/`**: consome os eventos de forma idempotente, mantém a projeção materializada de saldo diário e responde consultas de alta leitura.

A solução foi desenhada para que o serviço de lançamentos continue disponível mesmo se o consolidado ou o RabbitMQ caírem. Os lançamentos confirmados não são perdidos: ficam no outbox e são publicados quando o broker voltar.

## Arquitetura em resumo

```mermaid
flowchart LR
    Cliente[Cliente] -->|POST/GET /api/v1/lancamentos| Lanc[Serviço de Lançamentos]
    Lanc -->|transação ACID| DB_L[(PostgreSQL<br/>schema lancamentos)]
    Lanc -->|outbox worker a cada 2s| Rabbit[(RabbitMQ)]
    Rabbit -->|lancamento.criado.v1| Cons[Serviço de Consolidado]
    Cons -->|projeção idempotente| DB_C[(PostgreSQL<br/>schema consolidado)]
    Cliente -->|GET /api/v1/saldos-diarios/:data| Cons
```

- **Comunicação síncrona**: REST/JSON com Fastify e validação Zod.
- **Comunicação assíncrona**: RabbitMQ (ADR-01) com Transactional Outbox + polling (ADR-02), publisher confirms, entrega at-least-once, retry com TTL de 10s e DLQ.
- **CQRS**: projeção `consolidado.saldos_diarios` (ADR-03); cache Redis está previsto na arquitetura alvo, fora do MVP.
- **Persistência**: PostgreSQL nos dois domínios (ADR-04), com separação lógica por schema e usuários no ambiente local.
- **Idempotência**: `Idempotency-Key` na escrita e `consolidado.eventos_processados` no consumo.
- **Consistência**: forte na escrita; eventual no consolidado, sem meta quantitativa de defasagem no MVP.
- **Moeda e tempo**: valores em centavos (`BIGINT`), datas em UTC, `data_lancamento` definida pelo servidor.

Documentação completa:

- [Arquitetura Alvo](./docs/arquitetura-alvo.md)
- [Evoluções futuras possíveis](./docs/evolucoes-futuras.md)
- [Requisitos funcionais e não funcionais](./docs/requisitos.md)
- ADRs: [RabbitMQ](./docs/adrs/adr-01-rabbitmq.md), [Transactional Outbox](./docs/adrs/adr-02-transactional-outbox.md), [CQRS/Cache](./docs/adrs/adr-03-cqrs-cache.md), [PostgreSQL](./docs/adrs/adr-04-postgresql.md)

## Estrutura do repositório

```text
.
├── lancamentos/            # Serviço 1: API + worker do outbox
│   ├── migracoes/
│   ├── src/
│   ├── testes/
│   ├── Dockerfile
│   └── package.json
├── consolidado/            # Serviço 2: API + consumidor RabbitMQ
│   ├── migracoes/
│   ├── src/
│   ├── testes/
│   ├── Dockerfile
│   └── package.json
├── carga/                  # Teste de carga k6 e massa de dados
├── testes-e2e/             # Script de fluxo ponta a ponta entre serviços
├── infra/postgres/init/    # Criação de bancos, schemas e usuários
├── docs/                   # Requisitos, ADRs e arquitetura alvo
├── docker-compose.yml
├── .env.example
└── README.md
```

Os dois serviços são projetos apartados: cada um tem seu próprio `package.json`, `package-lock.json`, Dockerfile, migrações, configuração e testes, sem código compartilhado.

## Pré-requisitos

- Docker 28+ com Docker Compose v2
- Node.js 22 LTS e npm (apenas para desenvolvimento local, testes e scripts fora dos containers)
- k6 é executado via imagem Docker, sem instalação local obrigatória

## Como rodar localmente

### Stack completa com Docker Compose

```bash
docker compose up --build -d
```

Serviços expostos:

| Serviço | URL | Observação |
| --- | --- | --- |
| Lançamentos | `http://localhost:3001` | `/health`, `/ready`, `/docs` (Swagger UI), `/api/v1/lancamentos` |
| Consolidado | `http://localhost:3002` | `/health`, `/ready`, `/docs` (Swagger UI), `/api/v1/saldos-diarios/:data` |
| RabbitMQ Management | `http://localhost:15672` | usuário `guest`, senha `guest` |
| PostgreSQL | `localhost:5432` | bancos `fluxo_caixa` e `fluxo_caixa_teste` |

Os containers de aplicação executam as migrações do respectivo schema antes de iniciar. O script `infra/postgres/init/01-banco-schemas.sql` roda na primeira inicialização do volume do PostgreSQL e cria bancos, schemas e usuários.

Para testar manualmente a API, use o Swagger UI de cada serviço em `/docs` (veja [Documentação e testes via Swagger](#documentação-e-testes-via-swagger)).

Para resetar dados e recriar o ambiente do zero:

```bash
docker compose down -v
docker compose up --build -d
```

### Modo desenvolvimento (infra em Docker, serviços locais)

```bash
docker compose up -d postgres rabbitmq

cd lancamentos
npm ci
npm run migrate
npm run dev
```

Em outro terminal:

```bash
cd consolidado
npm ci
npm run migrate
npm run dev
```

Os valores padrão de configuração já apontam para `localhost:5432` e `localhost:5672`, com as credenciais locais criadas pelo Compose. Para sobrescrever, exporte variáveis no shell ou use os valores de `.env.example`.

## Autenticação: JWT fictício

Todos os endpoints de negócio exigem `Authorization: Bearer <token>` com um JWT no formato `header.payload.assinatura`. O MVP **não valida assinatura, algoritmo, emissor ou expiração**: apenas decodifica o payload base64url e extrai o claim `id_comerciante` (UUID). Essa identidade é usada em todas as operações e nunca é aceita em body, query ou path. Token ausente ou inválido retorna `401 NAO_AUTENTICADO`.

Esse mecanismo existe somente para demonstrar autenticação obrigatória e derivação de identidade. A validação real com OIDC/JWKS está descrita em [docs/arquitetura-alvo.md](./docs/arquitetura-alvo.md#8-segurança-e-critérios-de-integração).

Gerar um token fictício para usar no botão **Authorize** do Swagger UI:

```bash
ID_COMERCIANTE=11111111-1111-4111-8111-111111111111
TOKEN=$(node -e "const id=process.argv[1];const h=Buffer.from(JSON.stringify({alg:'none',typ:'JWT'})).toString('base64url');const p=Buffer.from(JSON.stringify({id_comerciante:id})).toString('base64url');console.log(h+'.'+p+'.pseudo-assinatura')" "$ID_COMERCIANTE")
echo "$TOKEN"
```

## API

### Documentação e testes via Swagger

Para testar a API manualmente, use o Swagger UI de cada serviço:

- Lançamentos: `http://localhost:3001/docs`
- Consolidado: `http://localhost:3002/docs`

A especificação OpenAPI 3.1 também fica disponível em `/docs/json` e `/docs/yaml` de cada serviço, cobrindo autenticação, cabeçalhos, payloads, parâmetros, respostas e o envelope de erro. No Swagger UI, use o botão **Authorize** com o JWT fictício gerado na seção anterior. A validação em tempo de execução continua sendo feita com Zod.

Cabeçalhos usados:

| Cabeçalho | Uso |
| --- | --- |
| `Authorization` | Obrigatório nas rotas de negócio: `Bearer <jwt_ficticio>` |
| `X-Correlation-Id` | Opcional; se presente deve ter 1 a 128 caracteres ASCII (`[A-Za-z0-9._:-]`), senão retorna 400. Gerado se ausente e ecoado no response, logs e eventos |
| `Idempotency-Key` | Obrigatório no `POST /api/v1/lancamentos` (1 a 128 caracteres) |

Exemplo de request de lançamento:

```http
POST /api/v1/lancamentos
Authorization: Bearer <jwt_ficticio>
Content-Type: application/json
Idempotency-Key: 6f1c2a0e-4c8d-4a1c-9d1e-2f7b8a9c0d11

{
  "tipo": "credito",
  "valor_centavos": 15000,
  "descricao": "Venda #123"
}
```

Exemplo de consulta de saldo diário no consolidado:

```http
GET /api/v1/saldos-diarios/2026-12-24
Authorization: Bearer <jwt_ficticio>
```

### Rotas operacionais

- `GET /health`: liveness pública dos dois serviços.
- `GET /ready`: verifica o banco do respectivo serviço; inclui o status do RabbitMQ no corpo, mas `rabbitmq: "indisponivel"` não reprova readiness, pois a API continua funcional sem broker.

### Formato de erro

```json
{
  "erro": {
    "codigo": "REQUISICAO_INVALIDA",
    "mensagem": "Requisição inválida",
    "detalhes": [{ "caminho": "valor_centavos", "mensagem": "Too small: expected number to be >0" }],
    "id_correlacao": "6f1c2a0e-4c8d-4a1c-9d1e-2f7b8a9c0d11"
  }
}
```

Códigos: `REQUISICAO_INVALIDA` (400), `NAO_AUTENTICADO` (401), `ROTA_NAO_ENCONTRADA` (404), `CONFLITO_IDEMPOTENCIA` (409), `ERRO_INTERNO` (500), `SERVICO_INDISPONIVEL` (503).

## Mensageria e resiliência

- Exchange `lancamentos.eventos` (topic, durável), routing key `lancamento.criado.v1`.
- Fila `consolidado.lancamentos` (durável), fila `consolidado.lancamentos.retry` (TTL 10s, volta para a fila principal ao expirar) e DLQ `consolidado.lancamentos.dlq`.
- O worker do outbox faz polling a cada 2s com `FOR UPDATE SKIP LOCKED`, publica com publisher confirms e marca `publicado_em` na mesma transação; em falha faz rollback e tenta no próximo ciclo.
- O consumidor usa ack manual, `prefetch` configurável, idempotência por `eventos_processados`, retry para falhas transitórias e DLQ para payload inválido ou após 6 tentativas (1 inicial + 5 retries).
- O serviço de lançamentos declara a topologia completa (inclusive filas de retry/DLQ), assim eventos não se perdem se o consolidado ainda não tiver subido.
- Com o consolidado fora, os lançamentos continuam respondendo e a fila acumula. Com o RabbitMQ fora, os lançamentos continuam gravando e o outbox acumula; o worker reconecta em intervalo fixo configurável e publica quando o broker volta.
- O consumidor e o publicador reconectam em caso de queda de conexão/canal, e os processos fazem shutdown gracioso em `SIGTERM`/`SIGINT`.

## Testes

Cada serviço tem testes unitários (sem infraestrutura) e de integração (PostgreSQL e RabbitMQ reais via Docker Compose, usando o banco `fluxo_caixa_teste` e filas/exchanges temporários).

```bash
# Subir a infraestrutura para os testes de integração
docker compose up -d postgres rabbitmq

# Serviço de lançamentos
cd lancamentos
npm ci
npm test                  # unitários
npm run test:integration  # integração
npm run lint
npm run typecheck
npm run build

# Serviço de consolidado
cd ../consolidado
npm ci
npm test
npm run test:integration
npm run lint
npm run typecheck
npm run build
```

### Fluxo ponta a ponta

Com a stack completa rodando (`docker compose up --build -d`):

```bash
make e2e
```

O script valida autenticação, registro de crédito e débito, replay idempotente, conflito 409, listagem paginada, isolamento entre comerciantes, projeção do saldo diário, consolidado zerado, erros 401/400 e o fluxo completo entre os dois serviços. As URLs podem ser sobrescritas por ambiente (`URL_LANCAMENTOS` e `URL_CONSOLIDADO`).

### Teste de carga

O alvo `k6` carrega a massa e executa o cenário de carga:

```bash
make k6
```

O cenário padrão executa 50 RPS de chegada constante por 2 minutos contra a consulta de saldo diário, com thresholds `http_req_failed < 5%` e `p95 < 150 ms`.

O script gera o JWT fictício automaticamente para o comerciante padrão `aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa` e a data `2026-12-24`; os scripts também aceitam `URL_BASE`, `ID_COMERCIANTE`, `DATA`, `TOKEN_JWT`, `TAXA_RPS` e `DURACAO` via ambiente.

Resultados de referência obtidos localmente (Docker, mesma máquina):

- `lancamentos`: 22 testes unitários e 20 de integração aprovados.
- `consolidado`: 14 testes unitários e 15 de integração aprovados.
- Fluxo E2E: aprovado.
- Carga completa (50 RPS por 2 minutos, 6.000 requisições): 100% dos checks, 0% de falhas, p95 de 1,3 ms (thresholds: falhas < 5%, p95 < 150 ms).
- Cenários de resiliência validados manualmente: POST com consolidado parado retorna 201 e a projeção se atualiza ao voltar; POST com RabbitMQ parado retorna 201, `/ready` indica `rabbitmq: indisponivel`, e o outbox drena ao religar o broker.

## Variáveis de ambiente

Os dois serviços têm valores padrão para desenvolvimento local, então `npm run dev` funciona com a infraestrutura do Compose sem configuração adicional.

| Serviço | Variável | Padrão local | Descrição |
| --- | --- | --- | --- |
| `lancamentos` | `PORTA` | `3001` | Porta HTTP |
| `lancamentos` | `URL_BANCO` | `postgres://usuario_lancamentos:senha_lancamentos@localhost:5432/fluxo_caixa` | Conexão PostgreSQL |
| `lancamentos` | `URL_RABBITMQ` | `amqp://guest:guest@localhost:5672` | Conexão RabbitMQ |
| `lancamentos` | `INTERVALO_POLLING_OUTBOX_MS` | `2000` | Intervalo do worker do outbox |
| `lancamentos` | `TAMANHO_LOTE_OUTBOX` | `100` | Tamanho máximo do lote por ciclo |
| `lancamentos` | `NIVEL_LOG` | `info` | Nível de log pino |
| `consolidado` | `PORTA` | `3002` | Porta HTTP |
| `consolidado` | `URL_BANCO` | `postgres://usuario_consolidado:senha_consolidado@localhost:5432/fluxo_caixa` | Conexão PostgreSQL |
| `consolidado` | `URL_RABBITMQ` | `amqp://guest:guest@localhost:5672` | Conexão RabbitMQ |
| `consolidado` | `PREFETCH_CONSUMIDOR` | `20` | Prefetch do consumidor |
| `consolidado` | `MAX_TENTATIVAS_CONSUMIDOR` | `5` | Máximo de retries antes da DLQ |
| `consolidado` | `NIVEL_LOG` | `info` | Nível de log pino |

O `docker-compose.yml` injeta os valores corretos de cada serviço no ambiente containerizado. Em modo dev, os defaults do código apontam para `localhost`. O arquivo `.env.example` na raiz lista todas as variáveis e pode ser usado como referência para exportar overrides no shell.

## Decisões, trade-offs e limitações

- **Sem ORM**: SQL explícito e transações controladas, mais adequado a um domínio financeiro.
- **Dois schemas no mesmo PostgreSQL local**: simples de operar e com isolamento lógico por usuário/permissão; produção deve separar instâncias.
- **JWT fictício sem validação criptográfica**: proposital no MVP; critérios reais de segurança estão na arquitetura alvo.
- **Fora do MVP**: cache Redis com TTL e jitter, OpenTelemetry/Prometheus/Grafana, validação real OIDC/JWKS, API Gateway, mTLS, estorno, replay automático de DLQ e banco dedicado por serviço em produção.
- **Evoluções futuras possíveis** em [docs/evolucoes-futuras.md](./docs/evolucoes-futuras.md).

## Documentação

- [desafio.md](./desafio.md): enunciado do desafio.
- [docs/requisitos.md](./docs/requisitos.md): capacidades, domínios, requisitos funcionais e não funcionais.
- [docs/arquitetura-alvo.md](./docs/arquitetura-alvo.md): MVP entregue, arquitetura alvo de produção, C4 em Mermaid, fluxos, dados, segurança e limitações.
- [docs/evolucoes-futuras.md](./docs/evolucoes-futuras.md): evoluções futuras possíveis e condicionadas a evidência.
- [docs/adrs](./docs/adrs): decisões arquiteturais registradas.
