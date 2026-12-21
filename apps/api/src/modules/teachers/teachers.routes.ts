import { Router, type Request } from 'express';
import { z } from 'zod';
import {
  ACCOUNT_STATUSES,
  objectIdSchema,
  reviewTeacherSchema,
  teacherStatusSchema,
  handoverSchema,
  type HandoverInput,
  type ReviewTeacherInput,
  type TeacherStatusInput,
} from '@kc/shared';
import { authenticate, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { AppError, forbidden, notFound } from '../../lib/errors.js';
import { paginate } from '../../lib/http.js';
import { RefreshTokenModel } from '../../models/refreshToken.model.js';
import { toPublicDocument } from '../../models/teacherDocument.model.js';
import { UserModel, toPublicUser, type User } from '../../models/user.model.js';
import { audit } from '../../services/audit.service.js';
import { reviewApplication } from '../../services/applications.service.js';
import {
  announceHandover,
  findReceivingTeacher,
  handOverClasses,
} from '../../services/handover.service.js';
import { ClassModel } from '../../models/class.model.js';
import { listDocuments, sendDocument } from '../../services/teacherDocuments.service.js';

const listQuery = z.object({
  status: z.enum(ACCOUNT_STATUSES).optional(),
  schoolId: objectIdSchema.optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
const idParams = z.object({ id: objectIdSchema });
const docParams = z.object({ id: objectIdSchema, docId: objectIdSchema });

/**
 * Directors see and review only their own school's teachers; admins see all.
 * The school scope is forced on the server, whatever the client sends.
 */
function scopeSchool(req: Request, requested?: string): string | undefined {
  if (req.user!.role === 'admin') return requested;
  if (!req.user!.schoolId) throw forbidden('No school assigned');
  return req.user!.schoolId;
}

/** Loads one teacher inside the caller's scope; other schools answer 404. */
async function findScopedTeacher(req: Request, id: string) {
  const school = scopeSchool(req);
  const filter: Record<string, unknown> = { _id: { $eq: id }, role: 'teacher' };
  if (school) filter['teacherProfile.school'] = school;
  const teacher = await UserModel.findOne(filter);
  if (!teacher) throw notFound('Teacher');
  return teacher;
}

export const teachersRouter = Router();
teachersRouter.use(
  authenticate,
  requirePermission('teachers:review:any', 'teachers:review:own-school'),
);

teachersRouter.get('/', validate({ query: listQuery }), async (req, res) => {
  const q = req.valid.query as z.infer<typeof listQuery>;
  const school = scopeSchool(req, q.schoolId);
  const filter: Record<string, unknown> = { role: 'teacher' };
  if (school) filter['teacherProfile.school'] = school;
  if (q.status) filter.status = q.status;
  // Reviewers only see pending applications once the teacher has submitted them.
  if (q.status === 'pending') filter['teacherProfile.applicationStatus'] = 'submitted';
  const { skip, limit } = paginate(q.page, q.limit);
  const [items, total] = await Promise.all([
    UserModel.find(filter)
      .sort({ 'teacherProfile.submittedAt': 1, createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean<User[]>(),
    UserModel.countDocuments(filter),
  ]);
  res.json({ items: items.map(toPublicUser), page: q.page, limit, total });
});

teachersRouter.get('/:id', validate({ params: idParams }), async (req, res) => {
  const { id } = req.valid.params as { id: string };
  const teacher = await findScopedTeacher(req, id);
  const docs = await listDocuments(id);
  res.json({
    user: toPublicUser(teacher.toObject() as User),
    documents: docs.map(toPublicDocument),
  });
});

teachersRouter.get(
  '/:id/documents/:docId/file',
  validate({ params: docParams }),
  async (req, res) => {
    const { id, docId } = req.valid.params as { id: string; docId: string };
    await findScopedTeacher(req, id);
    await sendDocument(req, res, id, docId);
  },
);

teachersRouter.post(
  '/:id/review',
  validate({ params: idParams, body: reviewTeacherSchema }),
  async (req, res) => {
    const { id } = req.valid.params as { id: string };
    const input = req.valid.body as ReviewTeacherInput;
    const teacher = await findScopedTeacher(req, id);
    res.json({ user: await reviewApplication(req, teacher, input) });
  },
);

/**
 * Removes a teacher who left the school (or takes them back). Their account
 * is suspended and signed out everywhere; their classes, courses and marks
 * stay, so pupils keep their history.
 */
teachersRouter.post(
  '/:id/status',
  validate({ params: idParams, body: teacherStatusSchema }),
  async (req, res) => {
    const { id } = req.valid.params as { id: string };
    const input = req.valid.body as TeacherStatusInput;
    const teacher = await findScopedTeacher(req, id);
    const profile = teacher.teacherProfile!;
    const from = input.status === 'suspended' ? 'active' : 'suspended';
    if (teacher.status !== from)
      throw new AppError('CONFLICT', `Only ${from} teachers can be changed this way`);
    teacher.status = input.status;
    if (input.status === 'suspended') {
      profile.removedAt = new Date();
      profile.removedBy = req.user!.id as unknown as typeof profile.removedBy;
      profile.removedReason = input.reason;
      teacher.tokenVersion = (teacher.tokenVersion ?? 0) + 1;
      await RefreshTokenModel.updateMany(
        { user: teacher._id, revokedAt: { $exists: false } },
        { $set: { revokedAt: new Date() } },
      );
    } else {
      profile.removedAt = undefined;
      profile.removedBy = undefined;
      profile.removedReason = undefined;
    }
    await teacher.save();
    await audit(req, {
      action: input.status === 'suspended' ? 'teacher.removed' : 'teacher.reinstated',
      actorId: req.user!.id,
      targetType: 'user',
      targetId: id,
      meta: input.status === 'suspended' ? { reason: input.reason } : undefined,
    });
    res.json({ user: toPublicUser(teacher.toObject() as User) });
  },
);

/**
 * A teacher leaves (or changes school): their classes, with the pupils,
 * courses, assignments, marks and Homes, go to a colleague of the same school.
 * Archived classes go too, so their history stays with someone at the school.
 */
teachersRouter.post(
  '/:id/handover',
  validate({ params: idParams, body: handoverSchema }),
  async (req, res) => {
    const { id } = req.valid.params as { id: string };
    const { teacherId } = req.valid.body as HandoverInput;
    const from = await findScopedTeacher(req, id);
    const schoolId = String(from.teacherProfile?.school ?? '');
    if (!schoolId) throw new AppError('CONFLICT', 'This teacher has no school');
    const to = await findReceivingTeacher(teacherId, schoolId);
    const classIds = (await ClassModel.find({ teacher: from._id }).select('_id').lean()).map((c) =>
      String(c._id),
    );
    const moved = await handOverClasses({
      fromId: id,
      toId: String(to._id),
      classIds,
      everything: true,
    });
    await audit(req, {
      action: 'teacher.handed_over',
      actorId: req.user!.id,
      targetType: 'user',
      targetId: id,
      meta: { to: String(to._id), ...moved },
    });
    await announceHandover(String(to._id), `${from.firstName} ${from.lastName}`, classIds);
    res.json({ moved });
  },
);
