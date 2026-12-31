/**
 * Stable error codes returned by the API as `{ error: { code, message } }`.
 * The web app translates codes, so messages are for developers only.
 */
export const ERROR_CODES = [
  'VALIDATION_FAILED',
  'UNAUTHENTICATED',
  'TOKEN_EXPIRED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'RATE_LIMITED',
  'INVALID_CREDENTIALS',
  'ACCOUNT_LOCKED',
  'ACCOUNT_PENDING',
  'ACCOUNT_REJECTED',
  'ACCOUNT_SUSPENDED',
  'EMAIL_NOT_VERIFIED',
  'TOKEN_INVALID',
  'FILE_INVALID',
  'APPLICATION_INCOMPLETE',
  'APPLICATION_LOCKED',
  'KEY_INVALID',
  'PARENT_LIMIT_REACHED',
  'CLASS_FULL',
  'EMAIL_TAKEN',
  'USERNAME_TAKEN',
  'REFRESH_INVALID',
  'MAINTENANCE',
  'TWO_FACTOR_REQUIRED',
  'TWO_FACTOR_INVALID',
  'FILE_INFECTED',
  'SCAN_UNAVAILABLE',
  'PAYLOAD_TOO_LARGE',
  'DEMO_LOCKED',
  'INTERNAL',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export interface ApiErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    details?: unknown;
    requestId?: string;
  };
}
