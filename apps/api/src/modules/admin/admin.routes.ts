import { Router } from 'express';
import { ClassModel } from '../../models/class.model.js';
import { z } from 'zod';
import {
  ACCOUNT_STATUSES,
  ROLES,
  GRADES,
  adminUserUpdateSchema,
  mailSettingsSchema,
  objectIdSchema,
  type AdminUserUpdateInput,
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
import { deleteAccount } from '../../services/accountDeletion.service.js';
import { resetStudentPassword } from '../../services/students.service.js';
import { sendResetLink } from '../auth/auth.service.js';
import { SubjectModel } from '../../models/subject.model.js';
import { AssignmentModel } from '../../models/assignment.model.js';
import { CourseModel } from '../../models/course.model.js';
import { SchoolModel, type School } from '../../models/school.model.js';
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
    const user = await UserModel.findOneAndUpdate(
      { _id: { $eq: id }, status: { $ne: 'deleted' } },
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
  /** An exact action, or a family such as "auth." or "teacher.". */
  action: z
    .string()
    .regex(/^[a-z0-9_.]{1,60}$/)
    .optional(),
  actor: objectIdSchema.optional(),
  target: z
    .string()
    .regex(/^[a-zA-Z0-9_-]{1,64}$/)
    .optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
adminRouter.get(
  '/audit',
  requirePermission('platform:audit:read'),
  validate({ query: auditQuery }),
  async (req, res) => {
    const q = req.valid.query as z.infer<typeof auditQuery>;
    const filter: Record<string, unknown> = {};
    if (q.action)
      filter.action = q.action.endsWith('.')
        ? { $regex: `^${q.action.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}` }
        : { $eq: q.action };
    if (q.actor) filter.actor = { $eq: q.actor };
    if (q.target) filter.targetId = { $eq: q.target };
    if (q.from || q.to)
      filter.createdAt = { ...(q.from ? { $gte: q.from } : {}), ...(q.to ? { $lte: q.to } : {}) };
    const { skip, limit } = paginate(q.page, q.limit);
    const [items, total] = await Promise.all([
      AuditLogModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      AuditLogModel.countDocuments(filter),
    ]);
    const actorIds = [
      ...new Set(
        items
          .map((i) => i.actor)
          .filter(Boolean)
          .map(String),
      ),
    ];
    const actors = await UserModel.find({ _id: { $in: actorIds } })
      .select('firstName lastName role')
      .lean<User[]>();
    const who = new Map(actors.map((a) => [String(a._id), a]));
    res.json({
      items: items.map((i) => {
        const a = i.actor ? who.get(String(i.actor)) : undefined;
        return {
          id: String(i._id),
          action: i.action,
          createdAt: i.createdAt,
          actor: i.actor
            ? {
                id: String(i.actor),
                name: a ? `${a.firstName} ${a.lastName}` : '',
                role: a?.role,
              }
            : undefined,
          targetType: i.targetType ?? undefined,
          targetId: i.targetId ?? undefined,
          meta: i.meta ?? undefined,
          ip: i.ip ?? undefined,
        };
      }),
      page: q.page,
      limit,
      total,
    });
  },
);

/* ------------------------------ People ------------------------------ */

const idParam = z.object({ id: objectIdSchema });

/** Corrects someone's name, e-mail, phone or language. */
adminRouter.patch(
  '/users/:id',
  requirePermission('users:manage'),
  validate({ params: idParam, body: adminUserUpdateSchema }),
  async (req, res) => {
    const { id } = req.valid.params as { id: string };
    const input = req.valid.body as AdminUserUpdateInput;
    const user = await UserModel.findOne({ _id: { $eq: id }, status: { $ne: 'deleted' } });
    if (!user) throw notFound('User');
    if (input.email !== undefined) {
      if (user.role === 'student')
        throw new AppError('VALIDATION_FAILED', 'Pupils sign in with a username', [
          { path: 'email', message: 'Not for pupils' },
        ]);
      if (input.email !== user.email) {
        if (await UserModel.exists({ email: { $eq: input.email }, _id: { $ne: user._id } }))
          throw new AppError('EMAIL_TAKEN', 'Email already in use');
        user.email = input.email;
        // The admin vouches for the new address; sessions tied to the old one end.
        user.emailVerifiedAt = new Date();
        user.tokenVersion = (user.tokenVersion ?? 0) + 1;
        await RefreshTokenModel.updateMany(
          { user: user._id, revokedAt: { $exists: false } },
          { $set: { revokedAt: new Date() } },
        );
      }
    }
    if (input.firstName !== undefined) user.firstName = input.firstName;
    if (input.lastName !== undefined) user.lastName = input.lastName;
    if (input.language !== undefined) user.language = input.language;
    if (input.phone !== undefined) user.phone = input.phone ?? undefined;
    await user.save();
    await audit(req, {
      action: 'user.updated',
      actorId: req.user!.id,
      targetType: 'user',
      targetId: id,
      meta: { fields: Object.keys(input) },
    });
    res.json({ user: toPublicUser(user.toObject() as User) });
  },
);

/**
 * Helps someone who cannot sign in: adults get a reset link by e-mail
 * (the admin never sees or chooses their password); pupils get a new
 * password shown once to the admin. Lockouts are lifted either way.
 */
adminRouter.post(
  '/users/:id/password-reset',
  requirePermission('users:manage'),
  validate({ params: idParam }),
  async (req, res) => {
    const { id } = req.valid.params as { id: string };
    const user = await UserModel.findOneAndUpdate(
      { _id: { $eq: id }, status: { $nin: ['deleted', 'suspended'] } },
      { $set: { failedLoginCount: 0 }, $unset: { lockedUntil: 1 } },
      { returnDocument: 'after' },
    ).lean<User>();
    if (!user) throw notFound('User');
    if (user.role === 'student') {
      res.json({ password: await resetStudentPassword(req, id) });
      return;
    }
    if (!user.email) throw new AppError('CONFLICT', 'This account has no e-mail address');
    await sendResetLink(user);
    await audit(req, {
      action: 'user.password_reset_sent',
      actorId: req.user!.id,
      targetType: 'user',
      targetId: id,
    });
    res.json({ sentTo: user.email });
  },
);

adminRouter.delete(
  '/users/:id',
  requirePermission('users:manage'),
  validate({ params: idParam }),
  async (req, res) => {
    const { id } = req.valid.params as { id: string };
    await deleteAccount(req, id);
    res.status(204).end();
  },
);

/* ------------------------------ Subjects ------------------------------ */

const subjectPatch = z
  .object({
    name: z
      .object({
        ar: z.string().trim().min(2).max(60),
        fr: z.string().trim().min(2).max(60),
        en: z.string().trim().min(2).max(60),
      })
      .strict()
      .optional(),
    grades: z
      .array(z.union(GRADES.map((g) => z.literal(g))))
      .min(1)
      .max(6)
      .optional(),
    active: z.boolean().optional(),
    order: z.number().int().min(0).max(1000).optional(),
  })
  .strict();

adminRouter.get('/subjects', requirePermission('platform:settings:manage'), async (_req, res) => {
  const items = await SubjectModel.find().sort({ order: 1 }).lean();
  res.json({
    items: items.map((s) => ({
      code: s.code,
      name: s.name,
      grades: s.grades,
      active: s.active,
      order: s.order,
    })),
  });
});

const newSubject = z
  .object({
    name: z
      .object({
        ar: z.string().trim().min(2).max(60),
        fr: z.string().trim().min(2).max(60),
        en: z.string().trim().min(2).max(60),
      })
      .strict(),
    grades: z
      .array(z.union(GRADES.map((g) => z.literal(g))))
      .min(1)
      .max(6),
  })
  .strict();

/** A code made from the English name ("Computer science" -> computer_science), unique. */
async function subjectCode(name: string) {
  const base =
    name
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(Boolean)
      .join('_')
      .replace(/^(\d)/, 's_$1')
      .slice(0, 30) || 'subject';
  for (let n = 1; n < 100; n++) {
    const code = n === 1 ? base : `${base}_${n}`;
    if (!(await SubjectModel.exists({ code }))) return code;
  }
  throw new AppError('CONFLICT', 'Choose another name');
}

/** Admins add a subject (a new school subject, or one the defaults miss). */
adminRouter.post(
  '/subjects',
  requirePermission('platform:settings:manage'),
  validate({ body: newSubject }),
  async (req, res) => {
    const body = req.valid.body as z.infer<typeof newSubject>;
    const last = await SubjectModel.findOne().sort({ order: -1 }).select('order').lean();
    const s = await SubjectModel.create({
      code: await subjectCode(body.name.en),
      name: body.name,
      grades: [...new Set(body.grades)].sort(),
      active: true,
      order: (last?.order ?? 0) + 1,
    });
    await audit(req, {
      action: 'subject.created',
      actorId: req.user!.id,
      targetType: 'subject',
      targetId: s.code,
    });
    res.status(201).json({
      subject: { code: s.code, name: s.name, grades: s.grades, active: s.active, order: s.order },
    });
  },
);

/**
 * Admins rename a subject (in all three languages), change its grades,
 * reorder or hide it. The code is an internal id that nobody sees; it stays
 * so existing classes, courses and marks keep pointing at the subject.
 */
adminRouter.patch(
  '/subjects/:code',
  requirePermission('platform:settings:manage'),
  validate({
    params: z.object({ code: z.string().regex(/^[a-z_]{2,40}$/) }),
    body: subjectPatch,
  }),
  async (req, res) => {
    const { code } = req.valid.params as { code: string };
    const patch = req.valid.body as z.infer<typeof subjectPatch>;
    const set: Record<string, unknown> = {};
    if (patch.name) set.name = patch.name;
    if (patch.grades) set.grades = [...new Set(patch.grades)].sort();
    if (patch.active !== undefined) set.active = patch.active;
    if (patch.order !== undefined) set.order = patch.order;
    const s = await SubjectModel.findOneAndUpdate(
      { code: { $eq: code } },
      { $set: set },
      { returnDocument: 'after' },
    ).lean();
    if (!s) throw notFound('Subject');
    await audit(req, {
      action: 'subject.updated',
      actorId: req.user!.id,
      targetType: 'subject',
      targetId: code,
      meta: { fields: Object.keys(set) },
    });
    res.json({
      subject: { code: s.code, name: s.name, grades: s.grades, active: s.active, order: s.order },
    });
  },
);

/* ------------------------------ Content ------------------------------ */

const contentQuery = z.object({
  type: z.enum(['course', 'assignment', 'class']),
  q: z.string().trim().max(100).optional(),
  schoolId: objectIdSchema.optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

/**
 * Every course or assignment on the platform, to find and remove content
 * that breaks the rules. Removal uses the normal delete routes.
 */
adminRouter.get(
  '/content',
  requirePermission('courses:manage:any'),
  validate({ query: contentQuery }),
  async (req, res) => {
    const q = req.valid.query as z.infer<typeof contentQuery>;
    const filter: Record<string, unknown> = {};
    const search = q.q ? new RegExp(q.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') : undefined;
    if (search) filter[q.type === 'class' ? 'name' : 'title'] = search;
    if (q.schoolId) filter.school = { $eq: q.schoolId };
    const { skip, limit } = paginate(q.page, q.limit);
    type Row = {
      _id: unknown;
      title: string;
      subject: string;
      grade: number;
      status: string;
      teacher: unknown;
      school?: unknown;
      updatedAt: Date;
    };
    let rows: Row[];
    let total: number;
    if (q.type === 'class') {
      // Classes are removed by archiving them (marks and history are kept).
      const [classes, count] = await Promise.all([
        ClassModel.find(filter)
          .select('name subjects grade archived teacher school updatedAt')
          .sort({ updatedAt: -1 })
          .skip(skip)
          .limit(limit)
          .lean(),
        ClassModel.countDocuments(filter),
      ]);
      rows = classes.map((c) => ({
        _id: c._id,
        title: c.name,
        subject: c.subjects[0] ?? '',
        grade: c.grade,
        status: c.archived ? 'archived' : 'active',
        teacher: c.teacher,
        school: c.school,
        updatedAt: (c as { updatedAt: Date }).updatedAt,
      }));
      total = count;
    } else {
      const model = (q.type === 'course' ? CourseModel : AssignmentModel) as typeof CourseModel;
      [rows, total] = await Promise.all([
        model
          .find(filter)
          .select('title subject grade status teacher school createdAt updatedAt')
          .sort({ updatedAt: -1 })
          .skip(skip)
          .limit(limit)
          .lean<Row[]>(),
        model.countDocuments(filter),
      ]);
    }
    const [teachers, schools] = await Promise.all([
      UserModel.find({ _id: { $in: rows.map((r) => r.teacher) } })
        .select('firstName lastName')
        .lean<User[]>(),
      SchoolModel.find({ _id: { $in: rows.map((r) => r.school).filter(Boolean) } })
        .select('name')
        .lean<School[]>(),
    ]);
    const tName = new Map(teachers.map((t) => [String(t._id), `${t.firstName} ${t.lastName}`]));
    const sName = new Map(schools.map((s) => [String(s._id), s.name]));
    res.json({
      items: rows.map((r) => ({
        id: String(r._id),
        type: q.type,
        title: r.title,
        subject: r.subject,
        grade: r.grade,
        status: r.status,
        teacher: tName.get(String(r.teacher)) ?? '',
        school: r.school ? (sName.get(String(r.school)) ?? '') : '',
        updatedAt: r.updatedAt,
      })),
      page: q.page,
      limit,
      total,
    });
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
