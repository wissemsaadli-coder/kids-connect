import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import mongoose from 'mongoose';
import multer from 'multer';
import type { ApiErrorBody } from '@kc/shared';
import { AppError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';

export const notFoundHandler: RequestHandler = (_req, _res, next) => {
  next(new AppError('NOT_FOUND', 'Route not found'));
};

function normalise(err: unknown): AppError {
  if (err instanceof AppError) return err;
  if (err instanceof ZodError) {
    return new AppError(
      'VALIDATION_FAILED',
      'Invalid input',
      err.issues.map((i) => ({ path: i.path.join('.'), message: i.message, code: i.code })),
    );
  }
  if (err instanceof multer.MulterError) {
    return err.code === 'LIMIT_FILE_SIZE'
      ? new AppError('PAYLOAD_TOO_LARGE', 'File is too large')
      : new AppError('VALIDATION_FAILED', 'Invalid upload');
  }
  if (err instanceof mongoose.Error.CastError)
    return new AppError('VALIDATION_FAILED', 'Invalid id');
  if (err instanceof mongoose.Error.ValidationError)
    return new AppError('VALIDATION_FAILED', 'Invalid data');
  if (typeof err === 'object' && err !== null) {
    const e = err as { type?: string; code?: number };
    if (e.type === 'entity.too.large') return new AppError('PAYLOAD_TOO_LARGE');
    if (e.type === 'entity.parse.failed')
      return new AppError('VALIDATION_FAILED', 'Malformed JSON');
    if (e.code === 11000) return new AppError('CONFLICT', 'Duplicate value');
  }
  return new AppError('INTERNAL', 'Something went wrong');
}

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  const appErr = normalise(err);
  if (appErr.status >= 500) {
    logger.error({ err, reqId: req.id }, 'unhandled error');
  }
  const body: ApiErrorBody = {
    error: {
      code: appErr.code,
      message: appErr.message,
      ...(appErr.details !== undefined ? { details: appErr.details } : {}),
      requestId: req.id ? String(req.id) : undefined,
    },
  };
  res.status(appErr.status).json(body);
};
