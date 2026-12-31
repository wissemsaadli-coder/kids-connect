import { randomUUID } from 'node:crypto';
import { assertSubjects } from '../../services/reference.service.js';
import type { Request } from 'express';
import {
  isApplicantRole,
  type DirectorRegisterInput,
  type LoginInput,
  type ParentRegisterInput,
  type TeacherRegisterInput,
  type TwoFactorLoginInput,
} from '@kc/shared';
import { env } from '../../config/env.js';
import { AppError } from '../../lib/errors.js';
import { clientIp } from '../../lib/http.js';
import {
  burnPasswordCheck,
  hashPassword,
  needsRehash,
  verifyPassword,
} from '../../lib/password.js';
import {
  generateOpaqueToken,
  sha256,
  signAccessToken,
  signTwoFactorTicket,
  verifyTwoFactorTicket,
} from '../../lib/tokens.js';
import { checkCode, loadTwoFactorUser } from './twoFactor.service.js';
import { RefreshTokenModel } from '../../models/refreshToken.model.js';
import { SchoolModel } from '../../models/school.model.js';
import { UserModel, toPublicUser, type User } from '../../models/user.model.js';
import { audit } from '../../services/audit.service.js';
import { getSettings } from '../../services/settings.service.js';
import { appLink, sendEmail } from '../../mail/mailer.js';
import { consumeEmailToken, createEmailToken } from '../../services/emailToken.service.js';

export interface Session {
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
  user: ReturnType<typeof toPublicUser>;
}

export async function issueSession(
  req: Request,
  user: User,
  family: string = randomUUID(),
): Promise<Session> {
  const refreshToken = generateOpaqueToken();
  const refreshExpiresAt = new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 86_400_000);
  await RefreshTokenModel.create({
    user: user._id,
    tokenHash: sha256(refreshToken),
    family,
    expiresAt: refreshExpiresAt,
    ip: clientIp(req),
    userAgent: req.headers['user-agent']?.slice(0, 300),
  });
  return {
    accessToken: signAccessToken({
      sub: String(user._id),
      role: user.role,
      tv: user.tokenVersion ?? 0,
    }),
    refreshToken,
    refreshExpiresAt,
    user: toPublicUser(user),
  };
}

/**
 * Which accounts may hold a session. Pending teachers may sign in, but only
 * to complete their application (see authenticate({ allowPending })).
 */
function statusError(user: Pick<User, 'status' | 'role'>): AppError | undefined {
  switch (user.status) {
    case 'active':
      return undefined;
    case 'pending':
      return isApplicantRole(user.role)
        ? undefined
        : new AppError('ACCOUNT_PENDING', 'Your account is waiting for approval');
    case 'rejected':
      return new AppError('ACCOUNT_REJECTED', 'Your account request was rejected');
    case 'suspended':
      return new AppError('ACCOUNT_SUSPENDED', 'Your account is suspended');
    case 'deleted':
      return new AppError('INVALID_CREDENTIALS', 'Wrong identifier or password');
  }
}

/** A correct password on an account with two-step sign-in: a code is still needed. */
export interface TwoFactorChallenge {
  twoFactorRequired: true;
  ticket: string;
}

/** Counts a wrong password or code; locks the account after too many. */
async function recordFailure(
  req: Request,
  user: User & { failedLoginCount?: number },
  reason?: string,
) {
  // Demo accounts are shared: one visitor's typing mistakes must not lock out the others.
  if (env.DEMO_MODE) return;
  const settings = await getSettings();
  const failed = (user.failedLoginCount ?? 0) + 1;
  const lock = failed >= settings.loginMaxAttempts;
  await UserModel.updateOne(
    { _id: user._id },
    lock
      ? {
          $set: {
            failedLoginCount: 0,
            lockedUntil: new Date(Date.now() + settings.loginLockMinutes * 60_000),
          },
        }
      : { $set: { failedLoginCount: failed } },
  );
  await audit(req, {
    action: lock ? 'auth.locked' : 'auth.login_failed',
    actorId: String(user._id),
    meta: { failed, ...(reason ? { reason } : {}) },
  });
}

async function completeLogin(
  req: Request,
  user: User & { passwordHash: string },
  password?: string,
) {
  const update: Record<string, unknown> = { failedLoginCount: 0, lastLoginAt: new Date() };
  if (password && needsRehash(user.passwordHash))
    update.passwordHash = await hashPassword(password);
  await UserModel.updateOne({ _id: user._id }, { $set: update, $unset: { lockedUntil: 1 } });
  await audit(req, { action: 'auth.login', actorId: String(user._id) });
  return issueSession(req, user);
}

export async function login(
  req: Request,
  input: LoginInput,
): Promise<Session | TwoFactorChallenge> {
  const isEmail = input.identifier.includes('@');
  const user = await UserModel.findOne(
    isEmail ? { email: { $eq: input.identifier } } : { username: { $eq: input.identifier } },
  )
    .select('+passwordHash +failedLoginCount +lockedUntil')
    .lean<User & { passwordHash: string; failedLoginCount?: number; lockedUntil?: Date }>();

  if (!user) {
    await burnPasswordCheck(input.password);
    await audit(req, { action: 'auth.login_failed', meta: { reason: 'unknown_identifier' } });
    throw new AppError('INVALID_CREDENTIALS', 'Wrong login or password');
  }

  if (user.lockedUntil && user.lockedUntil > new Date()) {
    throw new AppError('ACCOUNT_LOCKED', 'Too many failed attempts, try again later', {
      retryAt: user.lockedUntil.toISOString(),
    });
  }

  const ok = await verifyPassword(user.passwordHash, input.password);
  if (!ok) {
    await recordFailure(req, user);
    throw new AppError('INVALID_CREDENTIALS', 'Wrong login or password');
  }

  // Status is only revealed after a correct password, so it cannot be probed.
  const blocked = statusError(user);
  if (blocked) throw blocked;
  if (user.email && !user.emailVerifiedAt) {
    throw new AppError('EMAIL_NOT_VERIFIED', 'Please confirm your e-mail address first');
  }

  if (user.twoFactorEnabledAt) {
    // Failures are not reset yet: wrong codes count towards the same lockout.
    if (needsRehash(user.passwordHash)) {
      await UserModel.updateOne(
        { _id: user._id },
        { $set: { passwordHash: await hashPassword(input.password) } },
      );
    }
    return {
      twoFactorRequired: true,
      ticket: signTwoFactorTicket(String(user._id), user.tokenVersion ?? 0),
    };
  }
  return completeLogin(req, user, input.password);
}

/** Second step: the ticket from the password step and a code from the app. */
export async function loginTwoFactor(req: Request, input: TwoFactorLoginInput): Promise<Session> {
  const claims = verifyTwoFactorTicket(input.ticket);
  if (!claims) throw new AppError('UNAUTHENTICATED', 'Sign in again');
  const user = await loadTwoFactorUser(
    claims.sub,
    '+passwordHash +failedLoginCount +lockedUntil',
  ).catch(() => undefined);
  if (!user || (user.tokenVersion ?? 0) !== claims.tv || !user.twoFactorEnabledAt) {
    throw new AppError('UNAUTHENTICATED', 'Sign in again');
  }
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    throw new AppError('ACCOUNT_LOCKED', 'Too many failed attempts, try again later', {
      retryAt: user.lockedUntil.toISOString(),
    });
  }
  const blocked = statusError(user);
  if (blocked) throw blocked;
  if (!(await checkCode(user, input.code))) {
    await recordFailure(req, user, 'two_factor');
    throw new AppError('TWO_FACTOR_INVALID', 'Wrong code');
  }
  return completeLogin(req, user as User & { passwordHash: string });
}

/** Ends every refresh token of a user (access tokens end with a tokenVersion bump). */
export async function revokeRefreshTokens(userId: string) {
  await RefreshTokenModel.updateMany(
    { user: userId, revokedAt: { $exists: false } },
    { $set: { revokedAt: new Date() } },
  );
}

/**
 * Rotates a refresh token. Reusing a rotated token means it was copied:
 * the whole family is revoked and the user must sign in again.
 */
export async function refresh(req: Request, token: string | undefined): Promise<Session> {
  if (!token) throw new AppError('REFRESH_INVALID', 'No session');
  const row = await RefreshTokenModel.findOne({ tokenHash: sha256(token) });
  if (!row || row.expiresAt < new Date()) throw new AppError('REFRESH_INVALID', 'Session expired');

  if (row.revokedAt) {
    await RefreshTokenModel.updateMany(
      { family: row.family, revokedAt: { $exists: false } },
      { $set: { revokedAt: new Date() } },
    );
    await audit(req, {
      action: 'auth.refresh_reuse',
      actorId: String(row.user),
      meta: { family: row.family },
    });
    throw new AppError('REFRESH_INVALID', 'Session revoked');
  }

  const user = await UserModel.findById(row.user).lean<User>();
  if (!user) throw new AppError('REFRESH_INVALID', 'Session expired');
  const blocked = statusError(user);
  if (blocked) {
    row.revokedAt = new Date();
    await row.save();
    throw blocked;
  }

  // Atomic claim so two parallel refreshes cannot both succeed.
  const claimed = await RefreshTokenModel.findOneAndUpdate(
    { _id: row._id, revokedAt: { $exists: false } },
    { $set: { revokedAt: new Date() } },
  );
  if (!claimed) throw new AppError('REFRESH_INVALID', 'Session already used');

  const session = await issueSession(req, user, row.family);
  await RefreshTokenModel.updateOne(
    { _id: row._id },
    { $set: { replacedBy: sha256(session.refreshToken) } },
  );
  return session;
}

export async function logout(token: string | undefined) {
  if (!token) return;
  await RefreshTokenModel.updateOne(
    { tokenHash: sha256(token), revokedAt: { $exists: false } },
    { $set: { revokedAt: new Date() } },
  );
}

/** Ends every session: bumps tokenVersion (access tokens) and revokes refresh tokens. */
export async function logoutAll(req: Request, userId: string) {
  await UserModel.updateOne({ _id: userId }, { $inc: { tokenVersion: 1 } });
  await RefreshTokenModel.updateMany(
    { user: userId, revokedAt: { $exists: false } },
    { $set: { revokedAt: new Date() } },
  );
  await audit(req, { action: 'auth.logout_all', actorId: userId });
}

export const VERIFICATION_SENT = { status: 'verification_sent' } as const;

/**
 * If the e-mail already has an account, tell its owner by e-mail and answer
 * the caller exactly as for a new account, so sign-up cannot be used to
 * find out which addresses are registered.
 */
async function handleExistingEmail(email: string): Promise<boolean> {
  const existing = await UserModel.findOne({ email: { $eq: email } }).lean<User>();
  if (!existing) return false;
  await sendEmail(email, 'account_exists', existing.language, {
    name: existing.firstName,
    link: appLink('/forgot-password'),
  });
  return true;
}

export async function sendVerificationEmail(
  user: Pick<User, '_id' | 'email' | 'firstName' | 'language'>,
) {
  if (!user.email) return;
  const token = await createEmailToken(String(user._id), 'verify_email');
  await sendEmail(user.email, 'verify_email', user.language, {
    name: user.firstName,
    link: appLink('/verify-email', token),
  });
}

export async function registerParent(req: Request, input: ParentRegisterInput) {
  const settings = await getSettings();
  if (!settings.parentSignupOpen) throw new AppError('FORBIDDEN', 'Parent sign-up is closed');
  if (await handleExistingEmail(input.email)) return VERIFICATION_SENT;
  const user = await UserModel.create({
    role: 'parent',
    // null (not missing) marks an account that must confirm its e-mail; see migrations.ts.
    emailVerifiedAt: null,
    status: 'active',
    firstName: input.firstName,
    lastName: input.lastName,
    email: input.email,
    phone: input.phone,
    language: input.language,
    passwordHash: await hashPassword(input.password),
    passwordChangedAt: new Date(),
  });
  await audit(req, {
    action: 'user.registered',
    actorId: String(user._id),
    meta: { role: 'parent' },
  });
  await sendVerificationEmail(user.toObject() as User);
  return VERIFICATION_SENT;
}

/**
 * Teacher accounts start as pending. After confirming their e-mail they sign
 * in, upload their documents and submit; the school's director or an admin
 * then approves or rejects.
 */
export async function registerTeacher(req: Request, input: TeacherRegisterInput) {
  const settings = await getSettings();
  if (!settings.teacherSignupOpen) throw new AppError('FORBIDDEN', 'Teacher sign-up is closed');
  const school = await SchoolModel.exists({ _id: { $eq: input.schoolId }, active: true });
  if (!school)
    throw new AppError('VALIDATION_FAILED', 'Unknown school', [
      { path: 'schoolId', message: 'Unknown school' },
    ]);
  await assertSubjects(input.subjects, true);
  if (await handleExistingEmail(input.email)) return VERIFICATION_SENT;
  const user = await UserModel.create({
    role: 'teacher',
    // null (not missing) marks an account that must confirm its e-mail; see migrations.ts.
    emailVerifiedAt: null,
    status: 'pending',
    firstName: input.firstName,
    lastName: input.lastName,
    email: input.email,
    phone: input.phone,
    language: input.language,
    passwordHash: await hashPassword(input.password),
    passwordChangedAt: new Date(),
    teacherProfile: {
      school: input.schoolId,
      grades: input.grades,
      subjects: input.subjects,
      applicationStatus: 'draft',
    },
  });
  await audit(req, {
    action: 'user.registered',
    actorId: String(user._id),
    meta: { role: 'teacher' },
  });
  await sendVerificationEmail(user.toObject() as User);
  return VERIFICATION_SENT;
}

/**
 * A school director asks for an account the same way: confirm the e-mail,
 * upload documents, submit. An admin decides.
 */
export async function registerDirector(req: Request, input: DirectorRegisterInput) {
  const settings = await getSettings();
  if (!settings.directorSignupOpen) throw new AppError('FORBIDDEN', 'Director sign-up is closed');
  const school = await SchoolModel.exists({ _id: { $eq: input.schoolId }, active: true });
  if (!school)
    throw new AppError('VALIDATION_FAILED', 'Unknown school', [
      { path: 'schoolId', message: 'Unknown school' },
    ]);
  if (await handleExistingEmail(input.email)) return VERIFICATION_SENT;
  const user = await UserModel.create({
    role: 'director',
    emailVerifiedAt: null,
    status: 'pending',
    firstName: input.firstName,
    lastName: input.lastName,
    email: input.email,
    phone: input.phone,
    language: input.language,
    passwordHash: await hashPassword(input.password),
    passwordChangedAt: new Date(),
    directorProfile: { school: input.schoolId, applicationStatus: 'draft' },
  });
  await audit(req, {
    action: 'user.registered',
    actorId: String(user._id),
    meta: { role: 'director' },
  });
  await sendVerificationEmail(user.toObject() as User);
  return VERIFICATION_SENT;
}

export async function verifyEmail(req: Request, token: string) {
  const userId = await consumeEmailToken(token, 'verify_email');
  await UserModel.updateOne(
    { _id: userId, emailVerifiedAt: null },
    { $set: { emailVerifiedAt: new Date() } },
  );
  await audit(req, { action: 'auth.email_verified', actorId: userId });
}

/** Always answers the same way; sends only to unverified accounts. */
export async function resendVerification(email: string) {
  const user = await UserModel.findOne({ email: { $eq: email } }).lean<User>();
  if (user && !user.emailVerifiedAt && user.status !== 'suspended')
    await sendVerificationEmail(user);
}

/** Always answers the same way, whether or not the e-mail has an account. */
export async function forgotPassword(req: Request, email: string) {
  const user = await UserModel.findOne({ email: { $eq: email } }).lean<User>();
  if (!user || user.status === 'suspended' || user.status === 'deleted') return;
  await sendResetLink(user);
  await audit(req, { action: 'auth.password_reset_requested', actorId: String(user._id) });
}

/** E-mails a single-use link to choose a new password. */
export async function sendResetLink(user: Pick<User, '_id' | 'email' | 'firstName' | 'language'>) {
  const email = user.email!;
  const token = await createEmailToken(String(user._id), 'reset_password');
  await sendEmail(email, 'reset_password', user.language, {
    name: user.firstName,
    link: appLink('/reset-password', token),
  });
}

/**
 * Sets a new password from a reset link. The link proves the user owns the
 * mailbox, so it also verifies the e-mail and lifts any lockout. Every
 * existing session is ended.
 */
export async function resetPassword(req: Request, token: string, password: string) {
  const userId = await consumeEmailToken(token, 'reset_password');
  const user = await UserModel.findById(userId);
  if (!user) throw new AppError('TOKEN_INVALID', 'This link is invalid or has expired');
  user.passwordHash = await hashPassword(password);
  user.passwordChangedAt = new Date();
  user.tokenVersion = (user.tokenVersion ?? 0) + 1;
  user.emailVerifiedAt ??= new Date();
  user.failedLoginCount = 0;
  user.lockedUntil = undefined;
  await user.save();
  await RefreshTokenModel.updateMany(
    { user: userId, revokedAt: { $exists: false } },
    { $set: { revokedAt: new Date() } },
  );
  await audit(req, { action: 'auth.password_reset', actorId: userId });
}

export async function changePassword(
  req: Request,
  userId: string,
  currentPassword: string,
  newPassword: string,
) {
  const user = await UserModel.findById(userId).select('+passwordHash');
  if (!user || !(await verifyPassword(user.passwordHash, currentPassword))) {
    throw new AppError('INVALID_CREDENTIALS', 'Current password is wrong');
  }
  user.passwordHash = await hashPassword(newPassword);
  user.passwordChangedAt = new Date();
  user.tokenVersion = (user.tokenVersion ?? 0) + 1;
  await user.save();
  await RefreshTokenModel.updateMany(
    { user: userId, revokedAt: { $exists: false } },
    { $set: { revokedAt: new Date() } },
  );
  await audit(req, { action: 'auth.password_changed', actorId: userId });
  return issueSession(req, user.toObject() as User);
}
