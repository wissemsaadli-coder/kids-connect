import { Router } from 'express';
import type { z } from 'zod';
import {
  createDirectorSchema,
  createSchoolSchema,
  objectIdSchema,
  schoolListQuerySchema,
  updateSchoolSchema,
  type CreateDirectorInput,
  type CreateSchoolInput,
} from '@kc/shared';
import { z as zod } from 'zod';
import { authenticate, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { AppError, notFound } from '../../lib/errors.js';
import { paginate } from '../../lib/http.js';
import { hashPassword } from '../../lib/password.js';
import { SchoolModel, toPublicSchool, type School } from '../../models/school.model.js';
import { UserModel, toPublicUser, type User } from '../../models/user.model.js';
import { audit } from '../../services/audit.service.js';

const idParams = zod.object({ id: objectIdSchema });
type ListQuery = z.infer<typeof schoolListQuerySchema>;

const SCHOOL_FIELDS = [
  'name',
  'nameAr',
  'type',
  'governorate',
  'delegation',
  'code',
  'active',
] as const;

/**
 * Builds a $set update from known keys only, keeping only primitive values.
 * The body is already validated by Zod; this keeps updates explicit too.
 */
function pickStrings(body: Record<string, unknown>, keys: readonly string[]) {
  const out: Record<string, string | boolean> = {};
  for (const key of keys) {
    const v = body[key];
    if (typeof v === 'string' || typeof v === 'boolean') out[key] = v;
  }
  return out;
}

function escapeRegex(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function listFilter(q: ListQuery, onlyActive: boolean) {
  const filter: Record<string, unknown> = {};
  if (onlyActive) filter.active = true;
  if (q.governorate) filter.governorate = q.governorate;
  if (q.q) {
    const rx = new RegExp(escapeRegex(q.q), 'i');
    filter.$or = [{ name: rx }, { nameAr: rx }, { delegation: rx }];
  }
  return filter;
}

/** Public: lets teachers pick their school when they sign up. */
export const publicSchoolsRouter = Router();
publicSchoolsRouter.get('/', validate({ query: schoolListQuerySchema }), async (req, res) => {
  const q = req.valid.query as ListQuery;
  const { skip, limit } = paginate(q.page, q.limit);
  const filter = listFilter(q, true);
  const [items, total] = await Promise.all([
    SchoolModel.find(filter).sort({ name: 1 }).skip(skip).limit(limit).lean<School[]>(),
    SchoolModel.countDocuments(filter),
  ]);
  res.json({ items: items.map(toPublicSchool), page: q.page, limit, total });
});

/** Admin: manage schools and their directors. */
export const adminSchoolsRouter = Router();
adminSchoolsRouter.use(authenticate, requirePermission('schools:manage'));

adminSchoolsRouter.get('/', validate({ query: schoolListQuerySchema }), async (req, res) => {
  const q = req.valid.query as ListQuery;
  const { skip, limit } = paginate(q.page, q.limit);
  const filter = listFilter(q, false);
  const [items, total] = await Promise.all([
    SchoolModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean<School[]>(),
    SchoolModel.countDocuments(filter),
  ]);
  res.json({ items: items.map(toPublicSchool), page: q.page, limit, total });
});

adminSchoolsRouter.post('/', validate({ body: createSchoolSchema }), async (req, res) => {
  const input = req.valid.body as CreateSchoolInput;
  if (input.code && (await SchoolModel.exists({ code: { $eq: input.code } }))) {
    throw new AppError('CONFLICT', 'A school with this code already exists');
  }
  const school = await SchoolModel.create({ ...input, createdBy: req.user!.id });
  await audit(req, {
    action: 'school.created',
    actorId: req.user!.id,
    targetType: 'school',
    targetId: String(school._id),
  });
  res.status(201).json({ school: toPublicSchool(school.toObject() as School) });
});

adminSchoolsRouter.patch(
  '/:id',
  validate({
    params: idParams,
    body: updateSchoolSchema.extend({ active: zod.boolean().optional() }),
  }),
  async (req, res) => {
    const { id } = req.valid.params as { id: string };
    const school = await SchoolModel.findByIdAndUpdate(
      id,
      { $set: pickStrings(req.valid.body as Record<string, unknown>, SCHOOL_FIELDS) },
      { returnDocument: 'after', runValidators: true },
    ).lean<School>();
    if (!school) throw notFound('School');
    await audit(req, {
      action: 'school.updated',
      actorId: req.user!.id,
      targetType: 'school',
      targetId: id,
    });
    res.json({ school: toPublicSchool(school) });
  },
);

adminSchoolsRouter.get('/:id/directors', validate({ params: idParams }), async (req, res) => {
  const { id } = req.valid.params as { id: string };
  const directors = await UserModel.find({ role: 'director', 'directorProfile.school': id }).lean<
    User[]
  >();
  res.json({ items: directors.map(toPublicUser) });
});

adminSchoolsRouter.post(
  '/:id/directors',
  validate({ params: idParams, body: createDirectorSchema }),
  async (req, res) => {
    const { id } = req.valid.params as { id: string };
    const input = req.valid.body as CreateDirectorInput;
    if (!(await SchoolModel.exists({ _id: { $eq: id } }))) throw notFound('School');
    if (await UserModel.exists({ email: { $eq: input.email } }))
      throw new AppError('EMAIL_TAKEN', 'Email already in use');
    const director = await UserModel.create({
      role: 'director',
      status: 'active',
      firstName: input.firstName,
      lastName: input.lastName,
      email: input.email,
      phone: input.phone,
      language: input.language,
      passwordHash: await hashPassword(input.password),
      passwordChangedAt: new Date(),
      directorProfile: { school: id },
      // An admin creates and vouches for director accounts.
      emailVerifiedAt: new Date(),
    });
    await audit(req, {
      action: 'director.created',
      actorId: req.user!.id,
      targetType: 'user',
      targetId: String(director._id),
      meta: { school: id },
    });
    res.status(201).json({ user: toPublicUser(director.toObject() as User) });
  },
);
