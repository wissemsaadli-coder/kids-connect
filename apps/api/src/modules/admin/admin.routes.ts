import { Router } from 'express';
import { z } from 'zod';
import {
  ACCOUNT_STATUSES,
  ROLES,
  mailSettingsSchema,
  objectIdSchema,
  type MailSettingsInput,
} from '@kc/shared';
import { env } from '../../config/env.js';
import { createSmtpTransport } from '../../mail/mailer.js';
import { logger } from '../../lib/logger.js';
import {
  activeMailConfig,
  mailSettingsView,
  saveMailSettings,
} from '../../services/mailSettings.service.js';
import { authenticate, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { AppError, notFound } from '../../lib/errors.js';
import { paginate } from '../../lib/http.js';
import { AuditLogModel } from '../../models/auditLog.model.js';
import { RefreshTokenModel } from '../../models/refreshToken.model.js';
import { UserModel, toPublicUser, type User } from '../../models/user.model.js';
import { audit } from '../../services/audit.service.js';
import { adminReset } from '../auth/twoFactor.service.js';
import {
  getSettings,
  settingsPatchSchema,
  updateSettings,
  type Settings,
} from '../../services/settings.service.js';

export const adminRouter = Router();
adminRouter.use(authenticate);

adminRouter.get('/settings', requirePermission('platform:settings:manage'), async (_req, res) => {
  res.json({ settings: await getSettings() });
});

adminRouter.patch(
  '/settings',
  requirePermission('platform:settings:manage'),
  validate({ body: settingsPatchSchema }),
  async (req, res) => {
    const patch = req.valid.body as Partial<Settings>;
    const settings = await updateSettings(patch, req.user!.id);
    await audit(req, {
      action: 'settings.updated',
      actorId: req.user!.id,
      meta: { keys: Object.keys(patch) },
    });
    res.json({ settings });
  },
);

/* ----------------------------- Mail server ----------------------------- */

adminRouter.get('/mail', requirePermission('platform:settings:manage'), async (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ mail: await mailSettingsView() });
});

adminRouter.put(
  '/mail',
  requirePermission('platform:settings:manage'),
  validate({ body: mailSettingsSchema }),
  async (req, res) => {
    const input = req.valid.body as MailSettingsInput;
    // Passwords must not cross the network in clear text on a live platform.
    if (env.NODE_ENV === 'production' && input.security === 'none')
      throw new AppError('VALIDATION_FAILED', 'Use TLS or STARTTLS', [
        { path: 'security', message: 'Encryption is required' },
      ]);
    const mail = await saveMailSettings(input, req.user!.id);
    await audit(req, {
      action: 'settings.mail_updated',
      actorId: req.user!.id,
      // Never the password; only whether it changed.
      meta: {
        enabled: input.enabled,
        host: input.host,
        port: input.port,
        security: input.security,
        passwordChanged: input.password !== undefined,
      },
    });
    res.json({ mail });
  },
);

/** Sends a test e-mail with the saved settings to the admin's own address. */
let lastTest = 0;
adminRouter.post('/mail/test', requirePermission('platform:settings:manage'), async (req, res) => {
  const to = req.user!.doc.email;
  if (!to) throw new AppError('VALIDATION_FAILED', 'Your account has no e-mail address');
  const cfg = await activeMailConfig(true);
  if (!cfg) throw new AppError('CONFLICT', 'Save the mail server settings first');
  if (Date.now() - lastTest < 5_000) throw new AppError('RATE_LIMITED', 'Wait a few seconds');
  lastTest = Date.now();
  await audit(req, { action: 'settings.mail_tested', actorId: req.user!.id });
  if (env.NODE_ENV === 'test') {
    res.json({ ok: true, to });
    return;
  }
  const transport = createSmtpTransport(cfg);
  try {
    await transport.verify();
    await transport.sendMail({
      from: { name: cfg.fromName, address: cfg.fromAddress },
      to,
      subject: 'Kids Connect: test e-mail',
      text: 'This test e-mail shows that Kids Connect can send e-mails with these settings.',
    });
    res.json({ ok: true, to });
  } catch (err) {
    const e = err as { code?: string; responseCode?: number; message?: string };
    logger.warn({ err }, 'test e-mail failed');
    // The server's answer helps the admin fix the settings; it holds no secret.
    res.json({
      ok: false,
      to,
      error: [e.code, e.responseCode, e.message?.slice(0, 200)].filter(Boolean).join(' · '),
    });
  } finally {
    transport.close();
  }
});

const usersQuery = z.object({
  role: z.enum(ROLES).optional(),
  status: z.enum(ACCOUNT_STATUSES).optional(),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

adminRouter.get(
  '/users',
  requirePermission('users:manage'),
  validate({ query: usersQuery }),
  async (req, res) => {
    const q = req.valid.query as z.infer<typeof usersQuery>;
    const filter: Record<string, unknown> = {};
    if (q.role) filter.role = q.role;
    if (q.status) filter.status = q.status;
    if (q.q) {
      const rx = new RegExp(q.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ firstName: rx }, { lastName: rx }, { email: rx }, { username: rx }];
    }
    const { skip, limit } = paginate(q.page, q.limit);
    const [items, total] = await Promise.all([
      UserModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean<User[]>(),
      UserModel.countDocuments(filter),
    ]);
    res.json({ items: items.map(toPublicUser), page: q.page, limit, total });
  },
);

const statusBody = z.object({ status: z.enum(['active', 'suspended']) });
adminRouter.patch(
  '/users/:id/status',
  requirePermission('users:manage'),
  validate({ params: z.object({ id: objectIdSchema }), body: statusBody }),
  async (req, res) => {
    const { id } = req.valid.params as { id: string };
    const { status } = req.valid.body as z.infer<typeof statusBody>;
    if (id === req.user!.id) throw new AppError('FORBIDDEN', 'You cannot change your own status');
    const user = await UserModel.findByIdAndUpdate(
      id,
      { $set: { status }, ...(status === 'suspended' ? { $inc: { tokenVersion: 1 } } : {}) },
      { returnDocument: 'after' },
    ).lean<User>();
    if (!user) throw notFound('User');
    if (status === 'suspended') {
      await RefreshTokenModel.updateMany(
        { user: id, revokedAt: { $exists: false } },
        { $set: { revokedAt: new Date() } },
      );
    }
    await audit(req, {
      action: 'user.status_changed',
      actorId: req.user!.id,
      targetType: 'user',
      targetId: id,
      meta: { status },
    });
    res.json({ user: toPublicUser(user) });
  },
);

/** For someone who lost both their phone and their recovery codes. */
adminRouter.post(
  '/users/:id/two-factor/reset',
  requirePermission('users:manage'),
  validate({ params: z.object({ id: objectIdSchema }) }),
  async (req, res) => {
    const { id } = req.valid.params as { id: string };
    await adminReset(req, id);
    await RefreshTokenModel.updateMany(
      { user: id, revokedAt: { $exists: false } },
      { $set: { revokedAt: new Date() } },
    );
    const user = await UserModel.findById(id).lean<User>();
    res.json({ user: toPublicUser(user!) });
  },
);

const auditQuery = z.object({
  action: z.string().max(60).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
adminRouter.get(
  '/audit',
  requirePermission('platform:audit:read'),
  validate({ query: auditQuery }),
  async (req, res) => {
    const q = req.valid.query as z.infer<typeof auditQuery>;
    const filter = q.action ? { action: q.action } : {};
    const { skip, limit } = paginate(q.page, q.limit);
    const items = await AuditLogModel.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean();
    res.json({ items, page: q.page, limit });
  },
);

adminRouter.get('/stats', requirePermission('users:manage'), async (_req, res) => {
  const byRole = await UserModel.aggregate<{ _id: string; count: number }>([
    { $group: { _id: '$role', count: { $sum: 1 } } },
  ]);
  const pendingTeachers = await UserModel.countDocuments({ role: 'teacher', status: 'pending' });
  res.json({
    usersByRole: Object.fromEntries(byRole.map((r) => [r._id, r.count])),
    pendingTeachers,
  });
});
