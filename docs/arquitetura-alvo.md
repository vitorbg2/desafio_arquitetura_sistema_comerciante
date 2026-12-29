# Arquitetura Alvo - Controle de Fluxo de Caixa

Documento complementar aos [requisitos](./requisitos.md), ao [modelo de domínio](./modelo-dominio.md), aos [ADRs](./adrs/) e ao [README](../README.md). Cobre o MVP entregue e a arquitetura alvo de produção. Evoluções futuras possíveis em [evolucoes-futuras.md](./evolucoes-futuras.md).

## Diagramas C4

Os diagramas C4 representam a arquitetura alvo: o **Nível 1 - Contexto** mostra atores e sistemas externos, o **Nível 2 - Containers** detalha os containers internos, a infraestrutura e as integrações, e o **Nível 3 - Componentes** detalha os componentes internos dos serviços. As fontes editáveis estão em [c4-controle-fluxo-caixa.drawio](./diagramas/c4-controle-fluxo-caixa.drawio), com uma página por diagrama.

### C4 Nível 1 - Contexto

![C4 Nível 1 - Contexto do Controle de Fluxo de Caixa](./diagramas/c4-nivel-1-contexto.svg "Comerciante autentica-se no provedor de identidade e acessa o Controle de Fluxo de Caixa")

Fonte editável: [c4-controle-fluxo-caixa.drawio](./diagramas/c4-controle-fluxo-caixa.drawio), página `L1 - Contexto`.

### C4 Nível 2 - Containers

![C4 Nível 2 - Containers do Controle de Fluxo de Caixa](./diagramas/c4-nivel-2-containers.svg "API Gateway, Serviço de Lançamentos, Serviço de Consolidado, bancos PostgreSQL dedicados, RabbitMQ, Redis e Keycloak")

Fonte editável: [c4-controle-fluxo-caixa.drawio](./diagramas/c4-controle-fluxo-caixa.drawio), página `L2 - Container`.

### C4 Nível 3 - Componentes

Os diagramas de componentes abrem os containers de cada serviço, mantendo os demais elementos apenas como referência externa.

#### Serviço de Lançamentos

![C4 Nível 3 - Componentes do Serviço de Lançamentos](./diagramas/c4-nivel-3-componentes-lancamentos.svg "Rotas HTTP, casos de uso de registro e consulta, repositório, worker do outbox e publicador de eventos do Serviço de Lançamentos")

Fonte editável: [c4-controle-fluxo-caixa.drawio](./diagramas/c4-controle-fluxo-caixa.drawio), página `L3 - Componentes - Lancamentos`.

#### Serviço de Consolidado

![C4 Nível 3 - Componentes do Serviço de Consolidado](./diagramas/c4-nivel-3-componentes-consolidado.svg "Rotas HTTP, consulta de saldo, consumidor de eventos, processamento de eventos e repositório de saldos do Serviço de Consolidado")

Fonte editável: [c4-controle-fluxo-caixa.drawio](./diagramas/c4-controle-fluxo-caixa.drawio), página `L3 - Componentes - Consolidado`.

## Escopo deste documento

- **MVP entregue**: o que está implementado e executável no repositório.
- **Arquitetura alvo de produção**: componentes e controles fora do MVP que fazem parte da solução.
- **Evoluções futuras possíveis**: itens opcionais ou condicionados a evidência, documentados em [evolucoes-futuras.md](./evolucoes-futuras.md).

## 1. Visão geral

O sistema controla o fluxo de caixa diário de comerciantes:

- O comerciante registra lançamentos de crédito e débito.
- O sistema mantém um consolidado diário por comerciante e data com totais de créditos, débitos e saldo.
- O comerciante consulta lançamentos paginados e o saldo consolidado por data.
- Cada comerciante acessa apenas os próprios dados.

| Domínio | Serviço | Responsabilidade | Consistência | Fonte da verdade |
| --- | --- | --- | --- | --- |
| Fluxo de Caixa / Lançamentos | `lancamentos` | Registrar fatos financeiros, validar, garantir imutabilidade e idempotência | Forte (ACID) | `lancamentos.lancamentos` |
| Consolidado Diário | `consolidado` | Projetar saldo diário e responder consultas de alta leitura | Eventual | Derivada dos eventos de lançamento |

Decisões estruturais:

- **Dois serviços independentes** (`lancamentos/` e `consolidado/`), sem código compartilhado e com ciclos de vida próprios.
- **Comunicação assíncrona** via RabbitMQ para desacoplar a escrita do consolidado, atendendo ao RNF-01 (lançamentos não fica indisponível se o consolidado cair).
- **Transactional Outbox** para garantir que todo lançamento confirmado gere um evento.
- **CQRS** com projeção em `consolidado.saldos_diarios` e cache-aside Redis previsto para a arquitetura alvo (não implementado no MVP).
- **PostgreSQL** com isolamento lógico por schema no ambiente local e instâncias dedicadas em produção.
- **Idempotência ponta a ponta**: `Idempotency-Key` na escrita e `consolidado.eventos_processados` no consumo.

## 2. Domínios funcionais e capacidades de negócio

| Domínio | Capacidade de negócio | Componente | Requisitos |
| --- | --- | --- | --- |
| Lançamentos | Registrar crédito e débito | API `POST /api/v1/lancamentos` | RF-01 |
| Lançamentos | Validar dados do lançamento | Schema Zod + constraints no banco | RF-01 |
| Lançamentos | Preservar imutabilidade e histórico | Tabela append-only + trigger + ausência de endpoints mutáveis | RF-02 |
| Lançamentos | Prevenir duplicidade | `Idempotency-Key` + unicidade por comerciante + hash do payload | RF-07, RNF-04 |
| Lançamentos | Consultar lançamentos | API `GET /api/v1/lancamentos` paginada | RF-03 |
| Lançamentos | Isolar dados por comerciante | `id_comerciante` extraído do JWT em todas as queries | RF-06 |
| Lançamentos | Publicar eventos com garantia | Outbox transacional + worker com publisher confirms | RNF-01, RNF-03, RNF-05 |
| Consolidado | Consolidar saldo diário | Consumidor idempotente + upsert em `saldos_diarios` | RF-04 |
| Consolidado | Consultar saldo diário | API `GET /api/v1/saldos-diarios/:data` | RF-05 |
| Consolidado | Suportar pico de leitura | Projeção por chave primária + cache-aside na arquitetura alvo | RNF-02, RNF-09 |
| Consolidado | Prevenir duplicidade de eventos | `eventos_processados` + transação atômica com a projeção | RF-07, RNF-04 |
| Ambos | Isolar comerciantes | Identidade do JWT e filtro obrigatório por `id_comerciante` | RF-06 |

Linguagem ubíqua do domínio: lançamento, comerciante, crédito, débito, valor em centavos, data de lançamento, data de competência, saldo diário, consolidado.

## 3. Componentes internos

Cada serviço é organizado em camadas sem framework de injeção de dependência:

- `dominio`: tipos, validação, regras de negócio e erros.
- `aplicacao`: casos de uso e portas de repositório/projeção.
- `infraestrutura`: HTTP (Fastify), banco (PostgreSQL com SQL explícito) e mensageria (topologia, publicador, worker e consumidor).
- `configuracao`, `app.ts` e `main.ts`: validação de ambiente com Zod, composição manual, inicialização e encerramento gracioso.

No MVP, API e worker/consumidor rodam no mesmo processo de cada serviço.

## 4. Comunicação e integração

- **HTTP/REST/JSON** com Fastify e Zod. Lançamentos: `POST/GET /api/v1/lancamentos`. Consolidado: `GET /api/v1/saldos-diarios/:data`. Operacionais: `/health` e `/ready`.
- **Autenticação**: `Authorization: Bearer <token>`. No MVP o payload é decodificado sem validação criptográfica e `id_comerciante` é a única fonte de identidade; na arquitetura alvo a autenticação é feita pelo Keycloak via OAuth 2.
- **Erros**: envelope `{ erro: { codigo, mensagem, detalhes?, id_correlacao } }`.
- **Rastreabilidade**: `X-Correlation-Id` validado (1 a 128 caracteres ASCII), propagado por HTTP, logs e evento; inválido retorna 400.
- **RabbitMQ**: exchange `lancamentos.eventos` (topic, durável), routing key `lancamento.criado.v1`, fila `consolidado.lancamentos`, retry com TTL de 10s e DLQ. Até 6 tentativas (1 inicial + 5 retries).
- **Evento `lancamento.criado.v1`**: `id_evento`, `tipo_evento`, `ocorrido_em`, `id_correlacao` e `dados` (`id_lancamento`, `id_comerciante`, `tipo`, `valor_centavos`, `data_lancamento`, `data_competencia`). Mudanças compatíveis adicionam campos opcionais; quebra cria `.v2`.
- **Garantias**: publicação só após commit do lançamento + outbox; publisher confirms e mensagens persistentes; ack manual; entrega at-least-once com idempotência por `id_evento`; topologia declarada pelos dois serviços.

```mermaid
flowchart LR
    OutboxWorker[Worker do Outbox] -->|routing key lancamento.criado.v1| Exchange[lancamentos.eventos<br/>topic durable]
    Exchange --> Fila[consolidado.lancamentos<br/>durable]
    Fila --> Consumidor[Consumidor idempotente]
    Consumidor -->|falha transitória| Retry[consolidado.lancamentos.retry<br/>TTL 10s]
    Retry -->|expira e volta| Fila
    Consumidor -->|payload inválido ou 6 tentativas| DLQ[consolidado.lancamentos.dlq<br/>durable]
```

## 5. Fluxos principais

### 5.1 Escrita de lançamento

```mermaid
sequenceDiagram
    participant C as Cliente
    participant L as API Lancamentos
    participant DB as PostgreSQL (lancamentos)
    participant W as Worker Outbox
    participant MQ as RabbitMQ

    C->>L: POST /api/v1/lancamentos + token + Idempotency-Key
    L->>L: valida token e payload (sem data/hora)
    L->>DB: BEGIN
    L->>DB: INSERT lancamento com data_lancamento = now()
    alt primeiro envio
        L->>DB: INSERT outbox_eventos
        DB-->>L: COMMIT
        L-->>C: 201 Created
    else reenvio idempotente
        DB-->>L: registro existente + hash igual
        L-->>C: 200 OK + Idempotency-Replayed
    else mesma chave com payload diferente
        DB-->>L: hash diferente
        L-->>C: 409 CONFLITO_IDEMPOTENCIA
    end
    loop a cada 2 segundos
        W->>DB: SELECT pendentes FOR UPDATE SKIP LOCKED
        W->>MQ: publish com confirm
        W->>DB: UPDATE publicado_em + COMMIT
    end
```

Lançamento e outbox são gravados na mesma transação; o worker publica com confirm e só então marca `publicado_em`.

### 5.2 Consolidação idempotente

```mermaid
sequenceDiagram
    participant MQ as RabbitMQ
    participant K as Consumidor Consolidado
    participant DB as PostgreSQL (consolidado)

    MQ->>K: mensagem lancamento.criado.v1
    K->>K: valida envelope
    alt evento válido
        K->>DB: BEGIN
        K->>DB: INSERT eventos_processados ON CONFLICT DO NOTHING
        alt evento novo
            K->>DB: UPSERT saldos_diarios (soma aditiva)
            DB-->>K: COMMIT
            K->>MQ: ack
        else duplicado
            DB-->>K: COMMIT
            K->>MQ: ack
        end
    else falha transitória
        K->>MQ: publish na fila de retry com confirm + ack da original
    else evento inválido
        K->>MQ: publish na DLQ com confirm + ack da original
    end
```

`eventos_processados` e `saldos_diarios` são atualizados na mesma transação; o ack ocorre depois do commit.

### 5.3 Consulta de saldo

```mermaid
sequenceDiagram
    participant C as Cliente
    participant A as API Consolidado
    participant DB as PostgreSQL (consolidado)
    participant R as Redis (alvo)

    C->>A: GET /api/v1/saldos-diarios/:data + token
    A->>A: valida token e data UTC
    A->>R: GET saldo:{id_comerciante}:{data}
    alt cache hit
        R-->>A: saldo
    else cache miss
        A->>DB: SELECT por PK (id_comerciante, data)
        DB-->>A: saldo ou ausente
        A->>R: SET com TTL 20s + jitter
    end
    A-->>C: 200 com totais e atualizado_em (zeros se ausente)
```

No MVP a consulta vai direto ao PostgreSQL; o cache-aside Redis é parte da arquitetura alvo.

## 6. Dados e consistência

- **Lançamentos**: append-only; `data_lancamento` e `data_competencia` definidas pelo servidor; `valor_centavos BIGINT`; trigger bloqueia `UPDATE` e `DELETE`.
- **Outbox**: índice parcial `WHERE publicado_em IS NULL`; polling com `FOR UPDATE SKIP LOCKED`.
- **Consolidado**: `saldos_diarios` com PK `(id_comerciante, data)` e `saldo_centavos` gerado; `eventos_processados` para deduplicação.
- **Transações e consistência**: escrita forte com lançamento + outbox atômicos; leitura eventual com projeção idempotente, sem meta quantitativa de defasagem no MVP.
- **Retenção e LGPD (alvo)**: retenção conforme obrigação legal/fiscal, limpeza periódica de `eventos_processados` e `outbox_eventos`, descrição fora de eventos e logs.

## 7. Escalabilidade, resiliência e continuidade

- **Escala**: serviços stateless atrás de load balancer, múltiplas réplicas, múltiplos consumidores concorrentes e `FOR UPDATE SKIP LOCKED` no outbox; cache Redis cache-aside (TTL 20s + jitter) na alvo.
- **Resiliência**: RabbitMQ em cluster com quorum queues; PostgreSQL Multi-AZ com standby síncrono; outbox com retry indefinido; consumidor com retry limitado, DLQ e replay manual auditado; graceful shutdown.
- **Continuidade**: RPO 0 para falhas físicas de instância/AZ via commit síncrono e standby síncrono Multi-AZ; PITR e backups cobrem corrupção lógica e erro humano com RPO maior que zero conforme a janela de WAL arquivado.
- **Operação e observabilidade**: logs JSON, `/health` e `/ready` no MVP; na alvo, OpenTelemetry, métricas RED, alertas de outbox/fila/DLQ, dashboards e runbooks.

## 8. Segurança e critérios de integração

- **Identidade**: na arquitetura alvo, autenticação e autorização pelo Keycloak via OAuth 2, mantendo `id_comerciante` como identidade do comerciante; no MVP, o JWT fictício sem validação criptográfica é usado apenas para simular essa identidade e é inseguro fora do ambiente local.
- **Borda e transporte**: HTTPS/TLS obrigatório, API Gateway com WAF e rate limiting, mTLS entre serviços, AMQPS, gestão de segredos em vault, containers non-root e imagens fixadas.
- **Dados e banco**: criptografia em trânsito e em repouso, usuários de banco com menor privilégio por schema/serviço, logs sem payload ou dados pessoais, retenção conforme LGPD.
- **Integração**: contratos versionados (`/api/v1`, `.v1`), `Idempotency-Key` em escrita, tratamento de 409/429/5xx, timeouts, retry com backoff apenas em operações idempotentes e correlação via `X-Correlation-Id`.

## 9. Limitações do MVP

- JWT fictício sem validação de assinatura; substituir pela autenticação do Keycloak via OAuth 2 antes de produção.
- Sem cache Redis, OpenTelemetry/Grafana, HA multi-AZ e API Gateway.
- Um PostgreSQL local com dois schemas e usuários separados; produção deve usar instâncias dedicadas.
- Paginação por offset; filtro por período e cursor/keyset estão em evoluções futuras.
- O teste de carga mede apenas a leitura local do consolidado; resultados são linha de base, não garantia de produção.
