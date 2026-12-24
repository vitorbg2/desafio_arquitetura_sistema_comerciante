export class ErroConflitoIdempotencia extends Error {
  constructor() {
    super('Chave de idempotência reutilizada com payload diferente');
    this.name = 'ErroConflitoIdempotencia';
  }
}
