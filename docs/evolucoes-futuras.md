# Evoluções futuras possíveis

Itens fora do MVP entregue e fora da arquitetura alvo de produção descrita em [arquitetura-alvo.md](./arquitetura-alvo.md). São opcionais ou condicionados a evidência de carga, requisito de negócio ou decisão futura.

Itens necessários para a solução em produção, como autenticação via Keycloak com OAuth 2, API Gateway, TLS/mTLS, segredos, PostgreSQL Multi-AZ com standby síncrono e PITR, RabbitMQ com quorum queues, observabilidade e operação de DLQ, permanecem na arquitetura alvo.

## 1. Reconexão com backoff exponencial

Substituir o intervalo fixo de reconexão do worker do outbox e do consumidor por backoff exponencial com teto e jitter, reduzindo tempestade de reconexão quando o broker volta em cenários com múltiplas réplicas.

## 2. Filtro por período e paginação por cursor

Adicionar filtro por período à consulta de lançamentos e evoluir a paginação por offset para cursor/keyset em volumes maiores. Também inclui versionamento de contrato da API.

## 3. Estorno compensatório

Registrar estorno como novo lançamento de sinal oposto, referenciando o lançamento original, com unicidade para impedir duplo estorno e política de data de competência definida.

## 4. Outbox em escala

Arquivamento e particionamento de eventos publicados, métrica de idade do evento pendente mais antigo, separação do worker em processo dedicado e estudo de CDC/Debezium ou `LISTEN/NOTIFY` para menor latência.

## 5. Resiliência avançada

Testes de caos automatizados, circuit breaker, bulkhead e degradação controlada.

## 6. Dados e LGPD

Retenção e arquivamento conforme obrigação legal/fiscal, anonimização, read replicas para relatórios e event sourcing como possível evolução para auditoria completa.

## 7. Kafka

Reavaliar se surgir necessidade de replay histórico, múltiplos consumidores independentes sobre o mesmo log ou throughput muito superior.

## 8. Região secundária (DR)

Replicação cross-region para RTO/RPO mais agressivos em caso de perda da região primária.
