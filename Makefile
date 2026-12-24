.PHONY: e2e k6

e2e:
	node testes-e2e/fluxo-completo.mjs

k6:
	docker compose exec -T postgres psql -U postgres -d fluxo_caixa < carga/massa.sql
	docker run --rm --network host -v "$$PWD/carga:/carga:ro" grafana/k6 run /carga/consolidado.js
