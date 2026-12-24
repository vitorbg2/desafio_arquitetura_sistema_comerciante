export class ErroEventoInvalido extends Error {
  constructor(mensagem = 'Evento de lançamento inválido') {
    super(mensagem);
    this.name = 'ErroEventoInvalido';
  }
}
