import { Router, type CookieOptions, type Response } from 'express';
import { verifyPassword } from '../../lib/password.js';
import { deleteAccount } from '../../services/accountDeletion.service.js';
import { assertSubjects } from '../../services/reference.service.js';
import {
  changePasswordSchema,
  emailOnlySchema,
  resetPasswordSchema,
  verifyEmailSchema,
  type ResetPasswordInput,
  loginSchema,
  PASSWORD_MAX,
  twoFactorCodeSchema,
  twoFactorLoginSchema,
  type TwoFactorLoginInput,
  parentRegisterSchema,
  teacherRegisterSchema,
  directorRegisterSchema,
  type DirectorRegisterInput,
  updateProfileSchema,
  type LoginInput,
  type ParentRegisterInput,
  type TeacherRegisterInput,
} from '@kc/shared';
import { z } from 'zod';
import { isProd } from '../../config/env.js';
import { authenticate, authenticateApplicant } from '../../middleware/auth.js';
import {
  authLimiter,
  emailLimiter,
  loginIdentifierLimiter,
  refreshLimiter,
} from '../../middleware/rateLimit.js';
import { validate } from '../../middleware/validate.js';
import { AppError } from '../../lib/errors.js';
import { UserModel, toPublicUser, type User } from '../../models/user.model.js';
import * as auth from './auth.service.js';
import multer from 'multer';
import { IMAGE_MAX_BYTES, removeImage, storeImage } from '../../services/images.service.js';
import * as twoFactor from './twoFactor.service.js';

export const REFRESH_COOKIE = 'kc_rt';
const COOKIE_PATH = '/api/v1/auth';

function cookieOptions(expires?: Date): CookieOptions {
  return {
    httpOnly: true,
    secure: isProd,
    sameSite: 'strict',
    path: COOKIE_PATH,
    ...(expires ? { expires } : {}),
  };
}

function sendSession(res: Response, session: auth.Session, status = 200) {
  res.cookie(REFRESH_COOKIE, session.refreshToken, cookieOptions(session.refreshExpiresAt));
  res.status(status).json({ accessToken: session.accessToken, user: session.user });
}

function readRefreshCookie(cookies: unknown): string | undefined {
  const value = (cookies as Record<string, unknown> | undefined)?.[REFRESH_COOKIE];
  return typeof value === 'string' && value.length <= 128 ? value : undefined;
}

export const authRouter = Router();

authRouter.post(
  '/login',
  authLimiter,
  loginIdentifierLimiter,
  validate({ body: loginSchema }),
  async (req, res) => {
    const result = await auth.login(req, req.valid.body as LoginInput);
    if ('twoFactorRequired' in result) {
      res.setHeader('Cache-Control', 'no-store');
      res.json(result);
      return;
    }
    sendSession(res, result);
  },
);

/** Second sign-in step for accounts with two-step sign-in. */
authRouter.post(
  '/login/2fa',
  authLimiter,
  validate({ body: twoFactorLoginSchema }),
  async (req, res) => {
    sendSession(res, await auth.loginTwoFactor(req, req.valid.body as TwoFactorLoginInput));
  },
);

authRouter.post(
  '/register/parent',
  authLimiter,
  validate({ body: parentRegisterSchema }),
  async (req, res) => {
    res.status(202).json(await auth.registerParent(req, req.valid.body as ParentRegisterInput));
  },
);

authRouter.post(
  '/register/director',
  authLimiter,
  validate({ body: directorRegisterSchema }),
  async (req, res) => {
    res.status(202).json(await auth.registerDirector(req, req.valid.body as DirectorRegisterInput));
  },
);

authRouter.post(
  '/register/teacher',
  authLimiter,
  validate({ body: teacherRegisterSchema }),
  async (req, res) => {
    res.status(202).json(await auth.registerTeacher(req, req.valid.body as TeacherRegisterInput));
  },
);

authRouter.post('/refresh', refreshLimiter, async (req, res) => {
  try {
    sendSession(res, await auth.refresh(req, readRefreshCookie(req.cookies)));
  } catch (err) {
    res.clearCookie(REFRESH_COOKIE, cookieOptions());
    throw err;
  }
});

authRouter.post('/logout', async (req, res) => {
  await auth.logout(readRefreshCookie(req.cookies));
  res.clearCookie(REFRESH_COOKIE, cookieOptions());
  res.status(204).end();
});

authRouter.post('/logout-all', authenticateApplicant, async (req, res) => {
  await auth.logoutAll(req, req.user!.id);
  res.clearCookie(REFRESH_COOKIE, cookieOptions());
  res.status(204).end();
});

authRouter.get('/me', authenticateApplicant, (req, res) => {
  res.json({ user: toPublicUser(req.user!.doc) });
});

const codeBody = z.object({ code: twoFactorCodeSchema });

authRouter.get('/2fa', authenticateApplicant, async (req, res) => {
  res.json({ twoFactor: await twoFactor.status(req.user!.doc) });
});

authRouter.post('/2fa/setup', authenticateApplicant, authLimiter, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(await twoFactor.startSetup(req, req.user!.doc));
});

/** Turns it on. Other sessions end; this one gets a new session. */
authRouter.post(
  '/2fa/enable',
  authenticateApplicant,
  authLimiter,
  validate({ body: codeBody }),
  async (req, res) => {
    const { code } = req.valid.body as { code: string };
    const { user, recoveryCodes } = await twoFactor.enable(req, req.user!.id, code);
    await auth.revokeRefreshTokens(req.user!.id);
    const session = await auth.issueSession(req, user);
    res.cookie(REFRESH_COOKIE, session.refreshToken, cookieOptions(session.refreshExpiresAt));
    res.setHeader('Cache-Control', 'no-store');
    res.json({ accessToken: session.accessToken, user: session.user, recoveryCodes });
  },
);

authRouter.post(
  '/2fa/recovery-codes',
  authenticateApplicant,
  authLimiter,
  validate({ body: codeBody }),
  async (req, res) => {
    const { code } = req.valid.body as { code: string };
    res.setHeader('Cache-Control', 'no-store');
    res.json({ recoveryCodes: await twoFactor.regenerateRecoveryCodes(req, req.user!.id, code) });
  },
);

authRouter.post(
  '/2fa/disable',
  authenticateApplicant,
  authLimiter,
  validate({
    body: z.object({ password: z.string().min(1).max(PASSWORD_MAX), code: twoFactorCodeSchema }),
  }),
  async (req, res) => {
    const { password, code } = req.valid.body as { password: string; code: string };
    await twoFactor.disable(req, req.user!.id, password, code);
    res.json({
      twoFactor: await twoFactor.status({ ...req.user!.doc, twoFactorEnabledAt: undefined }),
    });
  },
);

authRouter.patch(
  '/me',
  authenticateApplicant,
  validate({ body: updateProfileSchema }),
  async (req, res) => {
    const body = req.valid.body as z.infer<typeof updateProfileSchema>;
    // Explicit allowlist of editable fields, each a validated string.
    const patch: Record<string, unknown> = {};
    const unset: Record<string, 1> = {};
    for (const key of ['firstName', 'lastName', 'language', 'phone'] as const) {
      const v = body[key];
      if (typeof v === 'string') patch[key] = v;
    }
    const teacherOnly = (['bio', 'subjects', 'grades', 'yearsOfExperience'] as const).filter(
      (k) => body[k] !== undefined,
    );
    if (teacherOnly.length && req.user!.role !== 'teacher')
      throw new AppError(
        'VALIDATION_FAILED',
        'Only teachers have these profile fields',
        teacherOnly.map((path) => ({ path, message: 'Teachers only' })),
      );
    if (typeof body.bio === 'string') {
      if (body.bio) patch['teacherProfile.bio'] = body.bio;
      else unset['teacherProfile.bio'] = 1;
    }
    if (body.subjects) {
      await assertSubjects(body.subjects, true);
      patch['teacherProfile.subjects'] = [...new Set(body.subjects)];
    }
    if (body.grades) patch['teacherProfile.grades'] = [...new Set(body.grades)].sort();
    if (body.yearsOfExperience === null) unset['teacherProfile.yearsOfExperience'] = 1;
    else if (body.yearsOfExperience !== undefined)
      patch['teacherProfile.yearsOfExperience'] = body.yearsOfExperience;
    const user = await UserModel.findByIdAndUpdate(
      req.user!.id,
      { $set: patch, ...(Object.keys(unset).length ? { $unset: unset } : {}) },
      { returnDocument: 'after' },
    ).lean<User>();
    if (!user) throw new AppError('NOT_FOUND');
    res.json({ user: toPublicUser(user) });
  },
);

/** Profile photo of adults (pupils have none: their accounts are run for them). */
const photoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: IMAGE_MAX_BYTES, files: 1, fields: 0, parts: 1 },
});

authRouter.put(
  '/me/avatar',
  authenticateApplicant,
  authLimiter,
  photoUpload.single('file'),
  async (req, res) => {
    if (req.user!.role === 'student') throw new AppError('FORBIDDEN');
    if (!req.file)
      throw new AppError('VALIDATION_FAILED', 'No file', [{ path: 'file', message: 'Required' }]);
    const img = await storeImage(req.file.buffer, 'avatar', req.user!.id);
    const before = await UserModel.findByIdAndUpdate(req.user!.id, { $set: { avatar: img._id } })
      .select('avatar')
      .lean<User>();
    await removeImage(before?.avatar);
    const user = await UserModel.findById(req.user!.id).lean<User>();
    res.json({ user: toPublicUser(user!) });
  },
);

authRouter.delete('/me/avatar', authenticateApplicant, async (req, res) => {
  const before = await UserModel.findByIdAndUpdate(req.user!.id, {
    $unset: { avatar: 1, avatarUrl: 1 },
  })
    .select('avatar')
    .lean<User>();
  await removeImage(before?.avatar);
  const user = await UserModel.findById(req.user!.id).lean<User>();
  res.json({ user: toPublicUser(user!) });
});

authRouter.post(
  '/change-password',
  authenticateApplicant,
  authLimiter,
  validate({ body: changePasswordSchema }),
  async (req, res) => {
    const { currentPassword, newPassword } = req.valid.body as z.infer<typeof changePasswordSchema>;
    sendSession(res, await auth.changePassword(req, req.user!.id, currentPassword, newPassword));
  },
);

authRouter.post(
  '/verify-email',
  authLimiter,
  validate({ body: verifyEmailSchema }),
  async (req, res) => {
    await auth.verifyEmail(req, (req.valid.body as { token: string }).token);
    res.json({ verified: true });
  },
);

authRouter.post(
  '/resend-verification',
  authLimiter,
  emailLimiter,
  validate({ body: emailOnlySchema }),
  async (req, res) => {
    await auth.resendVerification((req.valid.body as { email: string }).email);
    res.status(202).json({ status: 'sent_if_applicable' });
  },
);

authRouter.post(
  '/forgot-password',
  authLimiter,
  emailLimiter,
  validate({ body: emailOnlySchema }),
  async (req, res) => {
    await auth.forgotPassword(req, (req.valid.body as { email: string }).email);
    res.status(202).json({ status: 'sent_if_applicable' });
  },
);

authRouter.post(
  '/reset-password',
  authLimiter,
  validate({ body: resetPasswordSchema }),
  async (req, res) => {
    const { token, password } = req.valid.body as ResetPasswordInput;
    await auth.resetPassword(req, token, password);
    res.clearCookie(REFRESH_COOKIE, cookieOptions());
    res.json({ reset: true });
  },
);

/**
 * A parent closes their own account (Loi organique 2004-63). The password is
 * asked again. Their children's accounts stay: teachers still run them, and
 * another parent can still link with the child's key.
 */
authRouter.post(
  '/me/delete',
  authenticate,
  authLimiter,
  validate({ body: z.object({ password: z.string().min(1).max(200) }).strict() }),
  async (req, res) => {
    if (req.user!.role !== 'parent')
      throw new AppError('FORBIDDEN', 'Ask the school or an admin to close this account');
    const me = await UserModel.findById(req.user!.id).select('passwordHash').lean<User>();
    const { password } = req.valid.body as { password: string };
    if (!me?.passwordHash || !(await verifyPassword(me.passwordHash, password)))
      throw new AppError('INVALID_CREDENTIALS', 'Wrong password');
    await deleteAccount(req, req.user!.id, { self: true });
    res.clearCookie(REFRESH_COOKIE, cookieOptions());
    res.status(204).end();
  },
);
