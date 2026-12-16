import type { RequestHandler } from 'express';
import { AppError } from '../lib/errors.js';
import { getSettings } from '../services/settings.service.js';
import { authenticate } from './auth.js';

function hasOperatorKey(value: unknown, depth = 0): boolean {
  if (depth > 20) return true;
  if (Array.isArray(value)) return value.some((v) => hasOperatorKey(v, depth + 1));
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (
        k.startsWith('$') ||
        k.includes('.') ||
        k === '__proto__' ||
        k === 'constructor' ||
        k === 'prototype'
      )
        return true;
      if (hasOperatorKey(v, depth + 1)) return true;
    }
  }
  return false;
}

/** Blocks NoSQL operator injection and prototype pollution keys in input. */
export const rejectOperators: RequestHandler = (req, _res, next) => {
  if (hasOperatorKey(req.body) || hasOperatorKey(req.query)) {
    return next(new AppError('VALIDATION_FAILED', 'Forbidden characters in input keys'));
  }
  next();
};

/** When maintenance mode is on, only admins and auth/health routes go through. */
export const maintenanceGate: RequestHandler = async (req, _res, next) => {
  const settings = await getSettings();
  if (!settings.maintenanceMode) return next();
  if (req.path.startsWith('/auth')) return next();
  if (!req.headers.authorization)
    return next(new AppError('MAINTENANCE', 'The platform is under maintenance'));
  // Admins keep working during maintenance; everyone else gets 503.
  await authenticate(req, _res, (err?: unknown) => {
    if (err) return next(err);
    if (req.user?.role === 'admin') return next();
    next(new AppError('MAINTENANCE', 'The platform is under maintenance'));
  });
};
