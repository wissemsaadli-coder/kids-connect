import type { Request } from 'express';
import { TWO_FACTOR_REQUIRED_ROLES, type Role } from '@kc/shared';
import { decrypt, encrypt, lookupHash } from '../../lib/crypto.js';
import { AppError } from '../../lib/errors.js';
import { verifyPassword } from '../../lib/password.js';
import {
  generateRecoveryCodes,
  generateTotpSecret,
  normalizeRecoveryCode,
  otpauthUri,
  verifyTotp,
} from '../../lib/totp.js';
import { appLink, sendEmail } from '../../mail/mailer.js';
import { UserModel, type User } from '../../models/user.model.js';
import { audit } from '../../services/audit.service.js';
import { getSettings } from '../../services/settings.service.js';

type TwoFactorUser = User & {
  twoFactorSecretEnc?: string;
  twoFactorPendingEnc?: string;
  twoFactorLastStep?: number;
  twoFactorRecovery?: string[];
  passwordHash?: string;
  failedLoginCount?: number;
  lockedUntil?: Date;
};

const SECRET_FIELDS =
  '+twoFactorSecretEnc +twoFactorPendingEnc +twoFactorLastStep +twoFactorRecovery';

/** Students cannot use it: their accounts are run by a teacher or parent. */
export const canUseTwoFactor = (role: Role) => role !== 'student';

/** Must this account turn on two-step sign-in before using the platform? */
export async function mustSetUpTwoFactor(user: Pick<User, 'role' | 'twoFactorEnabledAt'>) {
  if (user.twoFactorEnabledAt) return false;
  if (!(TWO_FACTOR_REQUIRED_ROLES as readonly Role[]).includes(user.role)) return false;
  return (await getSettings()).twoFactorRequired;
}

export async function loadTwoFactorUser(id: string, extra = '') {
  const user = await UserModel.findById(id)
    .select(`${SECRET_FIELDS} ${extra}`.trim())
    .lean<TwoFactorUser>();
  if (!user) throw new AppError('NOT_FOUND');
  return user;
}

export async function status(user: User) {
  return {
    enabled: Boolean(user.twoFactorEnabledAt),
    enabledAt: user.twoFactorEnabledAt ?? undefined,
    required: (TWO_FACTOR_REQUIRED_ROLES as readonly Role[]).includes(user.role)
      ? (await getSettings()).twoFactorRequired
      : false,
    recoveryCodesLeft: user.twoFactorEnabledAt
      ? ((await loadTwoFactorUser(String(user._id))).twoFactorRecovery?.length ?? 0)
      : undefined,
  };
}

/** Starts setup: a new secret, kept aside until the first code confirms it. */
export async function startSetup(req: Request, user: User) {
  if (!canUseTwoFactor(user.role)) throw new AppError('FORBIDDEN');
  if (user.twoFactorEnabledAt) throw new AppError('CONFLICT', 'Two-step sign-in is already on');
  const secret = generateTotpSecret();
  await UserModel.updateOne({ _id: user._id }, { $set: { twoFactorPendingEnc: encrypt(secret) } });
  await audit(req, { action: 'auth.2fa_setup_started', actorId: String(user._id) });
  const account = user.email ?? user.username ?? String(user._id);
  return { secret, uri: otpauthUri(account, secret) };
}

async function newRecoveryCodes(userId: User['_id']) {
  const codes = generateRecoveryCodes();
  await UserModel.updateOne(
    { _id: userId },
    { $set: { twoFactorRecovery: codes.map((c) => lookupHash(normalizeRecoveryCode(c))) } },
  );
  return codes;
}

/** Confirms setup with a first code; returns the recovery codes (shown once). */
export async function enable(req: Request, userId: string, code: string) {
  const user = await loadTwoFactorUser(userId);
  if (user.twoFactorEnabledAt) throw new AppError('CONFLICT', 'Two-step sign-in is already on');
  if (!user.twoFactorPendingEnc) throw new AppError('CONFLICT', 'Start the setup first');
  const secret = decrypt(user.twoFactorPendingEnc);
  const step = verifyTotp(secret, code.replace(/\s/g, ''));
  if (step === undefined) {
    await audit(req, { action: 'auth.2fa_setup_failed', actorId: userId });
    throw new AppError('TWO_FACTOR_INVALID', 'Wrong code');
  }
  // The token version bump ends every other session, which signed in without the code.
  const updated = await UserModel.findOneAndUpdate(
    { _id: user._id, twoFactorEnabledAt: { $exists: false } },
    {
      $set: {
        twoFactorEnabledAt: new Date(),
        twoFactorSecretEnc: user.twoFactorPendingEnc,
        twoFactorLastStep: step,
      },
      $unset: { twoFactorPendingEnc: 1 },
      $inc: { tokenVersion: 1 },
    },
    { returnDocument: 'after' },
  ).lean<User>();
  if (!updated) throw new AppError('CONFLICT', 'Two-step sign-in is already on');
  const recoveryCodes = await newRecoveryCodes(user._id);
  await audit(req, { action: 'auth.2fa_enabled', actorId: userId });
  if (user.email) {
    await sendEmail(user.email, 'two_factor_on', user.language, {
      name: user.firstName,
      link: appLink('/app/security'),
    });
  }
  return { user: updated, recoveryCodes };
}

/**
 * Checks a code from the app, or a recovery code (used up). Returns false
 * for a wrong code; the caller counts failures.
 */
export async function checkCode(user: TwoFactorUser, raw: string): Promise<boolean> {
  if (!user.twoFactorEnabledAt || !user.twoFactorSecretEnc) return false;
  const code = raw.replace(/\s/g, '');
  if (/^\d{6}$/.test(code)) {
    const step = verifyTotp(decrypt(user.twoFactorSecretEnc), code, user.twoFactorLastStep ?? -1);
    if (step === undefined) return false;
    // Only one request can move the step forward, so a code cannot be replayed.
    const res = await UserModel.updateOne(
      {
        _id: user._id,
        $or: [{ twoFactorLastStep: { $lt: step } }, { twoFactorLastStep: { $exists: false } }],
      },
      { $set: { twoFactorLastStep: step } },
    );
    return res.modifiedCount === 1;
  }
  const hash = lookupHash(normalizeRecoveryCode(code));
  const res = await UserModel.updateOne(
    { _id: user._id, twoFactorRecovery: hash },
    { $pull: { twoFactorRecovery: hash } },
  );
  return res.modifiedCount === 1;
}

/** New recovery codes; the old ones stop working. Needs a current code. */
export async function regenerateRecoveryCodes(req: Request, userId: string, code: string) {
  const user = await loadTwoFactorUser(userId);
  if (!user.twoFactorEnabledAt) throw new AppError('CONFLICT', 'Two-step sign-in is off');
  if (!(await checkCode(user, code))) throw new AppError('TWO_FACTOR_INVALID', 'Wrong code');
  const recoveryCodes = await newRecoveryCodes(user._id);
  await audit(req, { action: 'auth.2fa_recovery_regenerated', actorId: userId });
  return recoveryCodes;
}

const CLEAR = {
  $unset: {
    twoFactorEnabledAt: 1,
    twoFactorSecretEnc: 1,
    twoFactorPendingEnc: 1,
    twoFactorLastStep: 1,
    twoFactorRecovery: 1,
  },
};

/** Turns it off with the password and a code, unless the role must keep it. */
export async function disable(req: Request, userId: string, password: string, code: string) {
  const user = await loadTwoFactorUser(userId, '+passwordHash');
  if (!user.twoFactorEnabledAt) throw new AppError('CONFLICT', 'Two-step sign-in is off');
  if (await mustSetUpTwoFactor({ role: user.role, twoFactorEnabledAt: undefined })) {
    throw new AppError('FORBIDDEN', 'Your role must use two-step sign-in');
  }
  if (!(await verifyPassword(user.passwordHash!, password))) {
    throw new AppError('INVALID_CREDENTIALS', 'Wrong password');
  }
  if (!(await checkCode(user, code))) throw new AppError('TWO_FACTOR_INVALID', 'Wrong code');
  await UserModel.updateOne({ _id: user._id }, CLEAR);
  await audit(req, { action: 'auth.2fa_disabled', actorId: userId });
  if (user.email) {
    await sendEmail(user.email, 'two_factor_off', user.language, {
      name: user.firstName,
      link: appLink('/app/security'),
    });
  }
}

/**
 * An admin turns it off for someone who lost their phone and codes. Every
 * session of that person ends; they set it up again at next sign-in.
 */
export async function adminReset(req: Request, targetId: string) {
  if (targetId === req.user!.id) {
    throw new AppError('FORBIDDEN', 'Another admin must reset your two-step sign-in');
  }
  const user = await UserModel.findOneAndUpdate(
    { _id: { $eq: targetId }, role: { $ne: 'student' } },
    { ...CLEAR, $inc: { tokenVersion: 1 } },
  ).lean<User>();
  if (!user) throw new AppError('NOT_FOUND', 'User not found');
  await audit(req, {
    action: 'auth.2fa_reset',
    actorId: req.user!.id,
    targetType: 'user',
    targetId,
  });
  if (user.email && user.twoFactorEnabledAt) {
    await sendEmail(user.email, 'two_factor_off', user.language, {
      name: user.firstName,
      link: appLink('/app/security'),
    });
  }
}
