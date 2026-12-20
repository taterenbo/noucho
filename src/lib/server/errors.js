export class Problem extends Error {
  constructor(status, message, code = "invalid_request") {
    super(message);
    this.status = status;
    this.code = code;
  }
}
export function assert(condition, message, status = 400) {
  if (!condition) throw new Problem(status, message);
}
