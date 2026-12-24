import { carregarAmbiente } from './configuracao/ambiente';
import { criarAplicacao } from './app';

async function principal(): Promise<void> {
  const ambiente = carregarAmbiente();
  const aplicacao = criarAplicacao(ambiente);
  let encerrando = false;

  const encerrar = async (sinal: string): Promise<void> => {
    if (encerrando) {
      return;
    }
    encerrando = true;
    aplicacao.logger.info({ sinal }, 'encerrando serviço de consolidado');
    try {
      await aplicacao.encerrar();
      process.exit(0);
    } catch (erro) {
      aplicacao.logger.error({ erro }, 'falha no encerramento do serviço de consolidado');
      process.exit(1);
    }
  };

  process.on('SIGTERM', () => {
    void encerrar('SIGTERM');
  });
  process.on('SIGINT', () => {
    void encerrar('SIGINT');
  });

  await aplicacao.servidor.listen({ port: ambiente.PORTA, host: '0.0.0.0' });
  aplicacao.consumidor.iniciar();
  aplicacao.logger.info({ porta: ambiente.PORTA }, 'serviço de consolidado iniciado');
}

principal().catch((erro) => {
  console.error('Falha ao iniciar serviço de consolidado', erro);
  process.exit(1);
});
