export class DomainError extends Error {
  constructor(public code: string, message: string, public details?: Record<string, unknown>) { super(message); }
  toJSON() { return { code: this.code, message: this.message, ...(this.details ? { details: this.details } : {}) }; }
}
