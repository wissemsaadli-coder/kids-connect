import type { RequestHandler } from 'express';
import type { z } from 'zod';

interface Schemas<B, Q, P> {
  body?: z.ZodType<B>;
  query?: z.ZodType<Q>;
  params?: z.ZodType<P>;
}

declare module 'express-serve-static-core' {
  interface Request {
    valid: { body?: unknown; query?: unknown; params?: unknown };
  }
}

/**
 * Parses body, query and params with Zod. Parsed (and stripped) values
 * are put on req.valid; anything not in the schema is dropped.
 * ZodErrors go to the error handler as 400 VALIDATION_FAILED.
 */
export function validate<B = unknown, Q = unknown, P = unknown>(
  schemas: Schemas<B, Q, P>,
): RequestHandler {
  return (req, _res, next) => {
    req.valid = {
      body: schemas.body ? schemas.body.parse(req.body ?? {}) : undefined,
      query: schemas.query ? schemas.query.parse(req.query) : undefined,
      params: schemas.params ? schemas.params.parse(req.params) : undefined,
    };
    next();
  };
}
