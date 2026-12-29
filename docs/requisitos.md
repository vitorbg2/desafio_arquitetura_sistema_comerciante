# Capacidades de negócio e domínios

## Domínio de Lançamentos / Fluxo de Caixa

- **Capacidades de negócio**: registrar lançamentos de crédito e débito, validar os dados dos lançamentos, consultar lançamentos, preservar a imutabilidade e o histórico, prevenir duplicidade e isolar os dados por comerciante.
- **Responsabilidade**: manter a fonte da verdade dos fatos financeiros do comerciante, garantindo consistência forte na escrita.

## Domínio de Consolidado Diário

- **Capacidades de negócio**: consolidar o saldo diário por comerciante e data (total de créditos, total de débitos e saldo), disponibilizar a consulta do saldo consolidado, refletir os lançamentos registrados e suportar picos de 50 requisições por segundo.
- **Responsabilidade**: oferecer a visão de leitura e consulta do saldo consolidado, com consistência eventual em relação aos lançamentos.

# Requisitos Funcionais e Não Funcionais

## Requisitos Funcionais (RF)

| ID | Requisito | Descrição | MVP |
| --- | --- | --- | --- |
| **RF-01** | **Registrar lançamento financeiro** | Permitir que o comerciante registre movimentações de crédito ou débito, informando tipo, valor em centavos e descrição opcional. A data de lançamento e a data de competência são definidas pelo servidor. | Sim |
| **RF-02** | **Imutabilidade dos lançamentos** | Lançamentos confirmados não podem ser alterados nem excluídos. Correções devem ser feitas por meio de um novo lançamento de estorno ou ajuste, preservando o histórico. | Parcial (estorno fora do MVP) |
| **RF-03** | **Consultar lançamentos** | Permitir que o comerciante consulte seus lançamentos de forma paginada. O filtro por período está previsto como evolução futura. | Sim |
| **RF-04** | **Consolidação diária** | Manter atualizada a visão consolidada diária do comerciante com o total de créditos, o total de débitos e o saldo do dia (créditos menos débitos). | Sim |
| **RF-05** | **Consultar saldo diário consolidado** | Disponibilizar a consulta do saldo diário consolidado do comerciante por data. | Sim |
| **RF-06** | **Isolamento entre comerciantes** | Garantir que cada comerciante acesse apenas seus próprios lançamentos e saldos consolidados. | Sim |
| **RF-07** | **Prevenção de duplicidade** | Garantir que o reenvio de um mesmo lançamento ou o reprocessamento de uma atualização não crie lançamentos duplicados nem altere indevidamente o saldo consolidado. | Sim |

Evoluções futuras possíveis, como filtro por período na consulta de lançamentos, estão em [evolucoes-futuras.md](./evolucoes-futuras.md).

## Requisitos Não Funcionais (RNF)

| ID | Categoria | Métrica / Meta | Estratégia Arquitetural | MVP |
| --- | --- | --- | --- | --- |
| **RNF-01** | **Resiliência e isolamento** | O serviço de lançamentos não pode ficar indisponível se o consolidado cair. | Desacoplamento via mensageria assíncrona (RabbitMQ) + bancos/schemas independentes. | Sim |
| **RNF-02** | **Desempenho do consolidado** | Suportar pico de 50 RPS com no máximo 5% de perda de requisições. Latência alvo `p95 < 150 ms`. | Leitura via projeção materializada por `(merchant_id, date)` + cache-aside com TTL de 20s previsto na arquitetura alvo. | Parcial (cache fora do MVP) |
| **RNF-03** | **Confiabilidade e perda zero** | 0% de perda de dados para lançamentos confirmados. Disponibilidade alvo de 99,9%. | Transação ACID no PostgreSQL + Transactional Outbox + entrega at-least-once com retry e DLQ. Worker com polling de 2s e índice parcial; `SKIP LOCKED` para múltiplos workers. | Parcial (`SKIP LOCKED` como evolução) |
| **RNF-04** | **Idempotência** | Sem duplicidade financeira em retries de rede ou reentrega de fila. | `Idempotency-Key` gerada pelo cliente na API de escrita; tabela de eventos processados no consumidor. | Sim |
| **RNF-05** | **Consistência** | Escrita com consistência forte (ACID); consolidado com consistência eventual. Sem meta quantitativa de defasagem no MVP; a defasagem decorre do polling de 2s. | Escrever lançamento + outbox na mesma transação; consumir eventos de forma idempotente. | Sim |
| **RNF-06** | **Precisão monetária e fuso horário** | Zero erro de arredondamento e corte diário inequívoco. | Valores em `BIGINT` (centavos); armazenamento, tráfego e data de competência em UTC-0. | Sim |
| **RNF-07** | **Segurança** | Proteção de tráfego, identidade e dados sensíveis; critérios de segurança para integração entre serviços. | Autenticação e autorização, criptografia em trânsito e repouso, proteção contra ataques e mascaramento de dados em logs. Evolução: API Gateway com rate limiting, autenticação via Keycloak com OAuth 2, mTLS interno. | Não (prevista na arquitetura, sem implementação em código no MVP) |
| **RNF-08** | **Observabilidade** | Rastreabilidade ponta a ponta e detecção proativa de falhas. | Logs estruturados com `trace_id`/`correlation_id`, métricas RED (Rate, Errors, Duration), alertas de lag da fila, outbox e DLQ. | Não (prevista na arquitetura, sem OpenTelemetry/Grafana no MVP) |
| **RNF-09** | **Escalabilidade** | Suportar aumento de carga sem degradação significativa de desempenho. | Serviços stateless, dimensionamento horizontal, balanceamento de carga e estratégia de cache; consumo escala de forma independente. | Parcial (sem cache; escala distribuída prevista na arquitetura) |
| **RNF-10** | **Testabilidade** | Solução com testes automatizados. | Testes unitários, de integração (outbox, idempotência, consumo) e de carga no cenário de pico. | Sim |
