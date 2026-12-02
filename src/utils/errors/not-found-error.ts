export default class NotFoundError extends Error {
  public readonly status: number;

  constructor(message?: string) {
    super(message || 'Not found');
    this.name = this.constructor.name;
    this.status = 404;
  }
}
