import { createHash, randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import type { Role } from '@kc/shared';
import { env } from '../config/env.js';

const ISSUER = 'kids-connect';
const AUDIENCE = 'kids-connect-web';

export interface AccessClaims {
  sub: string;
  role: Role;
  /** Token version: bumped to revoke every token of a user at once. */
  tv: number;
}

export function signAccessToken(claims: AccessClaims): string {
  return jwt.sign(claims, env.JWT_ACCESS_SECRET, {
    algorithm: 'HS256',
    expiresIn: env.ACCESS_TOKEN_TTL as jwt.SignOptions['expiresIn'],
    issuer: ISSUER,
    audience: AUDIENCE,
  });
}

export function verifyAccessToken(token: string): AccessClaims {
  const payload = jwt.verify(token, env.JWT_ACCESS_SECRET, {
    algorithms: ['HS256'],
    issuer: ISSUER,
    audience: AUDIENCE,
  });
  if (typeof payload === 'string') throw new jwt.JsonWebTokenError('Unexpected payload');
  return payload as unknown as AccessClaims;
}

/** Opaque refresh token: 256 bits of randomness. Only its SHA-256 is stored. */
export const generateOpaqueToken = () => randomBytes(32).toString('base64url');
export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

const TWO_FACTOR_AUDIENCE = 'kids-connect-2fa';

/**
 * Proof that the password was right, exchanged for a session together with
 * a code from the authenticator app. Valid 5 minutes; never an access token
 * (different audience).
 */
export function signTwoFactorTicket(sub: string, tv: number): string {
  return jwt.sign({ sub, tv }, env.JWT_ACCESS_SECRET, {
    algorithm: 'HS256',
    expiresIn: '5m',
    issuer: ISSUER,
    audience: TWO_FACTOR_AUDIENCE,
  });
}

export function verifyTwoFactorTicket(ticket: string): { sub: string; tv: number } | undefined {
  try {
    const payload = jwt.verify(ticket, env.JWT_ACCESS_SECRET, {
      algorithms: ['HS256'],
      issuer: ISSUER,
      audience: TWO_FACTOR_AUDIENCE,
    });
    if (typeof payload === 'string' || typeof payload.sub !== 'string') return undefined;
    return { sub: payload.sub, tv: Number((payload as { tv?: unknown }).tv ?? -1) };
  } catch {
    return undefined;
  }
}
