import type { RequestHandler } from 'express';
import { DEMO_ACCOUNTS } from '@kc/shared';
import { AppError } from '../lib/errors.js';
import { demoId } from '../services/demo.service.js';

/**
 * Closed on the public demo: what would lock other visitors out of a shared
 * account, collect a stranger's personal data, or reach another server.
 */
const LOCKED = [
  /^\/auth\/(register|2fa)(\/|$)/,
  /^\/auth\/(forgot-password|resend-verification|reset-password|change-password|logout-all)\/?$/,
  /^\/auth\/me\/delete\/?$/,
  /^\/admin\/(settings|mail)(\/|$)/,
];
const ACCOUNT_IDS = new Set(DEMO_ACCOUNTS.map((a) => String(demoId(a.identifier))));

export const demoGuard: RequestHandler = (req, _res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  // Express matches routes without regard to case, so the check must too.
  let path: string;
  try {
    path = decodeURIComponent(req.path).toLowerCase();
  } catch {
    return next(new AppError('NOT_FOUND'));
  }
  // Changes to a sign-in account itself: suspend, delete, reset its password, remove from class...
  const touchesAccount = path.split('/').some((part) => ACCOUNT_IDS.has(part));
  if (touchesAccount || LOCKED.some((rx) => rx.test(path)))
    return next(new AppError('DEMO_LOCKED', 'Not available on the demo'));
  next();
};
