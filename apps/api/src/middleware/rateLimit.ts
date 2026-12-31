import { ipKeyGenerator, rateLimit, type Options } from 'express-rate-limit';
import { RedisStore, type RedisReply } from 'rate-limit-redis';
import { AppError } from '../lib/errors.js';
import { getRedis } from '../lib/redis.js';
import { env, isTest } from '../config/env.js';

function store(prefix: string): Options['store'] | undefined {
  const redis = getRedis();
  if (!redis) return undefined; // In-memory store: fine for a single instance.
  return new RedisStore({
    prefix: `rl:${prefix}:`,
    sendCommand: (command: string, ...args: string[]) =>
      redis.call(command, ...args) as Promise<RedisReply>,
  });
}

function limiter(
  prefix: string,
  windowMs: number,
  limit: number,
  keyGenerator?: Options['keyGenerator'],
  extra: Partial<Options> = {},
) {
  return rateLimit({
    ...extra,
    windowMs,
    limit,
    ...(keyGenerator ? { keyGenerator } : {}),
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    store: store(prefix),
    // If Redis is unreachable, keep serving (and log) instead of failing every
    // request; account lockout still protects sign-in in that case.
    passOnStoreError: true,
    // Tests exercise the limiter explicitly via a header switch.
    skip: (req) => isTest && req.headers['x-test-rate-limit'] !== 'on',
    handler: (_req, _res, next) => next(new AppError('RATE_LIMITED', 'Too many requests')),
  });
}

/*
 * A whole school often shares one public IP (NAT), so per-IP limits must
 * allow a full class signing in at once. Brute force on one account is
 * stopped by the per-identifier limit and by account lockout.
 */

/** Whole API, per IP: about 250 pupils of one school clicking every few seconds; stops floods. */
export const globalLimiter = limiter('global', 60_000, env.RATE_LIMIT_API_PER_MINUTE);
/** Sign-in and sign-up, per IP: high enough for a whole school signing in behind one IP. */
export const authLimiter = limiter('auth', 15 * 60_000, env.RATE_LIMIT_SIGNIN_PER_15_MIN);
/** Sign-in, per IP and identifier: stops password guessing on one account. */
const LOGINS_PER_ACCOUNT = env.DEMO_MODE ? 500 : 10; // Demo accounts are shared by a whole room.
export const loginIdentifierLimiter = limiter(
  'login-id',
  15 * 60_000,
  LOGINS_PER_ACCOUNT,
  (req) => {
    const identifier =
      typeof req.body?.identifier === 'string'
        ? req.body.identifier.trim().toLowerCase().slice(0, 254)
        : '';
    return `${ipKeyGenerator(req.ip ?? 'unknown')}:${identifier}`;
  },
);
/** Session refresh, per IP: every page load refreshes, so this is loose. */
export const refreshLimiter = limiter('refresh', 60_000, 600);

/** E-mail sending endpoints, per IP and address: stops mail bombing one inbox. */
export const emailLimiter = limiter('email', 60 * 60_000, 5, (req) => {
  const email =
    typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase().slice(0, 254) : '';
  return `${ipKeyGenerator(req.ip ?? 'unknown')}:${email}`;
});

/**
 * Parent key attempts, per account: only failures count, so a family linking
 * three children is never blocked, but guessing keys is (10 wrong per hour).
 */
export const parentKeyLimiter = limiter(
  'parent-key',
  60 * 60_000,
  10,
  (req) => `user:${req.user?.id ?? ipKeyGenerator(req.ip ?? 'unknown')}`,
  { skipSuccessfulRequests: true },
);

/** Wrong class codes: 20 failed attempts per hour per student, so codes can't be guessed. */
export const joinCodeLimiter = limiter(
  'join-code',
  60 * 60_000,
  20,
  (req) => `user:${req.user?.id ?? ipKeyGenerator(req.ip ?? 'unknown')}`,
  { skipSuccessfulRequests: true },
);

/** Messages, per signed-in user: plenty for a real conversation, stops floods. */
export const messageLimiter = limiter('msg', 60_000, 20, (req) => `u:${req.user?.id ?? 'anon'}`);

/** Home posts, comments, uploads and reports: per user. */
export const homeWriteLimiter = limiter('home', 60_000, 30, (req) => `u:${req.user?.id ?? 'anon'}`);
export const homeUploadLimiter = limiter(
  'home-up',
  60 * 60_000,
  40,
  (req) => `u:${req.user?.id ?? 'anon'}`,
);
