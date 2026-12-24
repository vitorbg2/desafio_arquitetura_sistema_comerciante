# ADR-01 - Comunicação assíncrona via RabbitMQ

Decidimos usar RabbitMQ para a comunicação assíncrona entre o serviço de lançamentos e o serviço de consolidado diário, desacoplando escrita e leitura no volume de pico de 50 RPS. Em troca, abrimos mão de recursos de streaming, replay histórico e múltiplos consumidores independentes sobre o mesmo log oferecidos pelo Kafka, além de assumirmos um broker com menor apelo para cenários de altíssimo throughput; no entanto, para o volume atual e sem necessidade de replay, o RabbitMQ entrega simplicidade operacional, sendo essa a troca aceita.
