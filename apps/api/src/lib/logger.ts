import { createRequire } from 'node:module';
import { pino } from 'pino';
import { env } from '../config/env.js';

/** Pretty logs only in development, and only when pino-pretty is installed. */
function prettyAvailable(): boolean {
  if (env.NODE_ENV !== 'development') return false;
  try {
    createRequire(import.meta.url).resolve('pino-pretty');
    return true;
  } catch {
    return false;
  }
}

export const logger = pino({
  level: env.LOG_LEVEL,
  base: { service: 'kids-connect-api' },
  // Never write secrets or personal data to logs.
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'res.headers["set-cookie"]',
      '*.password',
      '*.currentPassword',
      '*.newPassword',
      '*.token',
      '*.refreshToken',
    ],
    censor: '[redacted]',
  },
  ...(prettyAvailable()
    ? { transport: { target: 'pino-pretty', options: { singleLine: true } } }
    : {}),
});
