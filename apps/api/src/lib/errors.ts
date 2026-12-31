import type { ErrorCode } from '@kc/shared';

const STATUS: Record<ErrorCode, number> = {
  VALIDATION_FAILED: 400,
  UNAUTHENTICATED: 401,
  TOKEN_EXPIRED: 401,
  INVALID_CREDENTIALS: 401,
  REFRESH_INVALID: 401,
  FORBIDDEN: 403,
  ACCOUNT_PENDING: 403,
  DEMO_LOCKED: 403,
  ACCOUNT_REJECTED: 403,
  ACCOUNT_SUSPENDED: 403,
  EMAIL_NOT_VERIFIED: 403,
  APPLICATION_LOCKED: 409,
  APPLICATION_INCOMPLETE: 422,
  TOKEN_INVALID: 400,
  FILE_INVALID: 415,
  NOT_FOUND: 404,
  CONFLICT: 409,
  KEY_INVALID: 400,
  PARENT_LIMIT_REACHED: 409,
  CLASS_FULL: 409,
  EMAIL_TAKEN: 409,
  USERNAME_TAKEN: 409,
  PAYLOAD_TOO_LARGE: 413,
  ACCOUNT_LOCKED: 423,
  RATE_LIMITED: 429,
  INTERNAL: 500,
  MAINTENANCE: 503,
  TWO_FACTOR_REQUIRED: 403,
  TWO_FACTOR_INVALID: 401,
  FILE_INFECTED: 422,
  SCAN_UNAVAILABLE: 503,
};

export class AppError extends Error {
  readonly status: number;
  constructor(
    readonly code: ErrorCode,
    message?: string,
    readonly details?: unknown,
  ) {
    super(message ?? code);
    this.name = 'AppError';
    this.status = STATUS[code];
  }
}

export const notFound = (what = 'Resource') => new AppError('NOT_FOUND', `${what} not found`);
export const forbidden = (msg = 'Not allowed') => new AppError('FORBIDDEN', msg);
