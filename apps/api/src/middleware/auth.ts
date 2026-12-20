import type { RequestHandler } from 'express';
import jwt from 'jsonwebtoken';
import { hasPermission, isApplicantRole, type Permission, type Role } from '@kc/shared';
import { AppError } from '../lib/errors.js';
import { verifyAccessToken } from '../lib/tokens.js';
import { UserModel, type User } from '../models/user.model.js';
import { mustSetUpTwoFactor } from '../modules/auth/twoFactor.service.js';

export interface AuthUser {
  id: string;
  role: Role;
  schoolId?: string | undefined;
  doc: User;
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: AuthUser;
  }
}

function readBearer(header: string | undefined): string | undefined {
  if (!header) return undefined;
  const [scheme, token] = header.split(' ');
  return scheme?.toLowerCase() === 'bearer' && token ? token : undefined;
}

/**
 * Verifies the access token and loads the user. The user is re-checked on
 * every request so a suspension, rejection or "log out everywhere" takes
 * effect immediately instead of when the token expires.
 */
function makeAuthenticate(allowPendingTeacher: boolean): RequestHandler {
  return async (req, _res, next) => {
    const token = readBearer(req.headers.authorization);
    if (!token) return next(new AppError('UNAUTHENTICATED', 'Missing access token'));
    let claims;
    try {
      claims = verifyAccessToken(token);
    } catch (err) {
      if (err instanceof jwt.TokenExpiredError) return next(new AppError('TOKEN_EXPIRED'));
      return next(new AppError('UNAUTHENTICATED', 'Invalid access token'));
    }
    const user = await UserModel.findById(claims.sub).lean<User>();
    if (!user || user.tokenVersion !== claims.tv || user.role !== claims.role) {
      return next(new AppError('UNAUTHENTICATED', 'Session is no longer valid'));
    }
    const pendingTeacher = user.status === 'pending' && isApplicantRole(user.role);
    if (user.status !== 'active' && !(allowPendingTeacher && pendingTeacher)) {
      return next(
        new AppError(
          user.status === 'suspended'
            ? 'ACCOUNT_SUSPENDED'
            : pendingTeacher
              ? 'ACCOUNT_PENDING'
              : 'FORBIDDEN',
        ),
      );
    }
    // Admins and directors use nothing else until two-step sign-in is on.
    if (!allowPendingTeacher && (await mustSetUpTwoFactor(user))) {
      return next(new AppError('TWO_FACTOR_REQUIRED', 'Turn on two-step sign-in first'));
    }
    req.user = {
      id: String(user._id),
      role: user.role,
      schoolId: user.directorProfile?.school?.toString() ?? user.teacherProfile?.school?.toString(),
      doc: user,
    };
    next();
  };
}

/** Active accounts only. Used by every route unless stated otherwise. */
export const authenticate = makeAuthenticate(false);
/**
 * Also lets in teachers whose account is pending, for the few routes they
 * need to complete their application (profile, documents, submit), and
 * admins and directors who still have to turn on two-step sign-in.
 */
export const authenticateApplicant = makeAuthenticate(true);

export function requireRole(...roles: Role[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.user) return next(new AppError('UNAUTHENTICATED'));
    if (!roles.includes(req.user.role)) return next(new AppError('FORBIDDEN'));
    next();
  };
}

/** Passes when the user's role has at least one of the given permissions. */
export function requirePermission(...permissions: Permission[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.user) return next(new AppError('UNAUTHENTICATED'));
    if (!permissions.some((p) => hasPermission(req.user!.role, p))) {
      return next(new AppError('FORBIDDEN'));
    }
    next();
  };
}
