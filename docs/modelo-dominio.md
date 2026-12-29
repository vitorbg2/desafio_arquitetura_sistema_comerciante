# Modelo de Domínio - Controle de Fluxo de Caixa

Documento complementar aos [requisitos](./requisitos.md), à [arquitetura alvo](./arquitetura-alvo.md) e aos [ADRs](./adrs/). Cobre os contextos delimitados, a linguagem ubíqua e o BIAN como referência.

## 1. Contextos delimitados

| Contexto | Papel | Responsabilidade | Consistência e fonte da verdade |
| --- | --- | --- | --- |
| Lançamentos | Core | Registrar fatos financeiros do comerciante, validar, preservar imutabilidade e evitar duplicidade | Forte (ACID); `lancamentos.lancamentos` |
| Consolidado | Supporting | Projetar o saldo diário a partir dos eventos e responder consultas | Eventual; derivado de `lancamentos.lancamentos` e materializado em `consolidado.saldos_diarios` |
| Identidade e acesso | Generic | Autenticar a requisição e fornecer `id_comerciante` | JWT fictício no MVP; Keycloak/OAuth 2 no alvo |

Relações entre os contextos:

- **Lançamentos é upstream de Consolidado** e publica `lancamento.criado.v1` após o commit do lançamento e do outbox. É a única dependência entre os modelos: Consolidado valida o próprio contrato em `consolidado/src/dominio/evento-lancamento.ts` e não lê o schema `lancamentos`.
- **Identidade e acesso** fornece `id_comerciante` pelo token nas APIs; no consumo assíncrono, o valor já chega no evento. Nenhum serviço aceita identidade em body, query ou path.
- **Não há escrita cruzada.** Consolidado não altera lançamentos e uma falha na projeção não bloqueia a escrita. Outbox e worker são infraestrutura de Lançamentos, não um contexto à parte.

A fronteira segue domínio e operação, não camadas: Lançamentos é dono dos fatos financeiros e exige consistência forte; Consolidado é projeção derivada, eventual e com carga de leitura própria.

## 2. Linguagem ubíqua

Termos usados em código, API, banco, eventos e documentação.

| Termo | Significado no domínio | Não confundir com |
| --- | --- | --- |
| Comerciante | Titular dos lançamentos e do saldo diário. No MVP é apenas o `id_comerciante` extraído do token, sem cadastro, KYC ou múltiplos usuários por comerciante. | Usuário autenticado, cliente pessoa física, conta bancária |
| Lançamento | Fato financeiro imutável de crédito ou débito de um comerciante, com `tipo`, `valor_centavos`, `descricao` opcional, `data_lancamento` e `data_competencia`. | Evento, mensagem, linha do outbox, transação bancária |
| Crédito | Lançamento que aumenta o total de créditos do dia. O valor é sempre positivo; o sinal vem do `tipo`. | Valor positivo genérico, depósito bancário |
| Débito | Lançamento que aumenta o total de débitos do dia. O valor é sempre positivo; o sinal vem do `tipo`. | Valor negativo, saque, pagamento |
| `valor_centavos` | Inteiro positivo em centavos, sem casas decimais e sem ponto flutuante. | Valor em reais, `float`, valor com sinal |
| `data_lancamento` | Instante UTC definido pelo servidor no registro (`now()`). O cliente nunca envia data ou hora. | Data escolhida pelo cliente, data local do navegador |
| `data_competencia` | Dia calendário UTC ao qual o lançamento pertence para o saldo diário. No MVP é o dia UTC de `data_lancamento`. | Data de pagamento, data de faturamento, data local |
| Saldo diário | Totais de créditos, de débitos e o líquido (`créditos - débitos`) de um comerciante em uma data. Pode ser negativo. | Saldo acumulado, saldo inicial ou final, extrato, saldo de conta |
| Consolidado | Visão de saldos diários mantida pelo contexto de Consolidado a partir dos eventos. Também nomeia o contexto e o serviço. | Fechamento contábil, lançamento, relatório exportado |
| Evento `lancamento.criado.v1` | Mensagem de integração de um lançamento já confirmado, com `id_evento`, `tipo_evento`, `ocorrido_em`, `id_correlacao` e `dados`. | Comando, intenção de registrar, o próprio lançamento |
| Chave de idempotência | Cabeçalho `Idempotency-Key`, escopado por comerciante. Mesma chave e mesmo payload retornam o lançamento existente; payload diferente é conflito. | ID do lançamento, `id_evento`, chave global |
| Estorno | Futuro lançamento de sinal oposto que referencia o original. Fora do MVP. | Alteração ou exclusão de lançamento |

Um crédito de R$ 150,00 em 24/12/2026 tem `tipo: "credito"`, `valor_centavos: 15000` e `data_competencia: "2026-12-24"`.

## 3. BIAN como referência

O BIAN entra só como vocabulário para posicionar as capacidades. O sistema não implementa service domains do BIAN nem segue suas operações de serviço.

| Capacidade aqui | Referência BIAN | Limite |
| --- | --- | --- |
| Registrar e consultar lançamentos | Position Keeping | Não é Payment Order nem Payment Execution: não inicia, autoriza ou liquida pagamento. |
| Consolidar e consultar saldo diário | Position Keeping (visão de posição) | Não é contabilidade de partidas dobradas, conciliação nem demonstração de fluxo de caixa. |
| Identificar o comerciante | Party Reference Data / Party Authentication | Apenas o claim `id_comerciante`; sem cadastro, KYC ou onboarding. |

