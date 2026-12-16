import { Router, type CookieOptions, type Response } from 'express';
import {
  changePasswordSchema,
  emailOnlySchema,
  resetPasswordSchema,
  verifyEmailSchema,
  type ResetPasswordInput,
  loginSchema,
  parentRegisterSchema,
  teacherRegisterSchema,
  updateProfileSchema,
  type LoginInput,
  type ParentRegisterInput,
  type TeacherRegisterInput,
} from '@kc/shared';
import type { z } from 'zod';
import { isProd } from '../../config/env.js';
import { authenticateApplicant } from '../../middleware/auth.js';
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
    sendSession(res, await auth.login(req, req.valid.body as LoginInput));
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

authRouter.patch(
  '/me',
  authenticateApplicant,
  validate({ body: updateProfileSchema }),
  async (req, res) => {
    const body = req.valid.body as z.infer<typeof updateProfileSchema>;
    // Explicit allowlist of editable fields, each a validated string.
    const patch: Record<string, string> = {};
    for (const key of ['firstName', 'lastName', 'language', 'phone'] as const) {
      const v = body[key];
      if (typeof v === 'string') patch[key] = v;
    }
    const user = await UserModel.findByIdAndUpdate(
      req.user!.id,
      { $set: patch },
      { returnDocument: 'after' },
    ).lean<User>();
    if (!user) throw new AppError('NOT_FOUND');
    res.json({ user: toPublicUser(user) });
  },
);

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
