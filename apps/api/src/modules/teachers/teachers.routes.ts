import { Router, type Request } from 'express';
import { z } from 'zod';
import {
  ACCOUNT_STATUSES,
  objectIdSchema,
  reviewTeacherSchema,
  type ReviewTeacherInput,
} from '@kc/shared';
import { authenticate, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { AppError, forbidden, notFound } from '../../lib/errors.js';
import { paginate } from '../../lib/http.js';
import { appLink, sendEmail } from '../../mail/mailer.js';
import { RefreshTokenModel } from '../../models/refreshToken.model.js';
import { toPublicDocument } from '../../models/teacherDocument.model.js';
import { UserModel, toPublicUser, type User } from '../../models/user.model.js';
import { audit } from '../../services/audit.service.js';
import {
  listDocuments,
  markDecided,
  sendDocument,
} from '../../services/teacherDocuments.service.js';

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
    const profile = teacher.teacherProfile!;
    if (teacher.status !== 'pending' || profile.applicationStatus !== 'submitted') {
      throw new AppError('CONFLICT', 'Only submitted applications can be reviewed');
    }

    if (input.decision === 'request_changes') {
      profile.applicationStatus = 'changes_requested';
      profile.changesReason = input.reason;
    } else {
      teacher.status = input.decision === 'approve' ? 'active' : 'rejected';
      profile.applicationStatus = 'decided';
      profile.rejectionReason = input.decision === 'reject' ? input.reason : undefined;
    }
    profile.reviewedBy = req.user!.id as unknown as typeof profile.reviewedBy;
    profile.reviewedAt = new Date();
    if (input.decision === 'reject') {
      teacher.tokenVersion = (teacher.tokenVersion ?? 0) + 1;
      await RefreshTokenModel.updateMany(
        { user: teacher._id, revokedAt: { $exists: false } },
        { $set: { revokedAt: new Date() } },
      );
    }
    await teacher.save();
    if (input.decision !== 'request_changes') await markDecided(id);

    const kind = {
      approve: 'teacher_approved',
      reject: 'teacher_rejected',
      request_changes: 'teacher_changes_requested',
    } as const;
    if (teacher.email) {
      await sendEmail(teacher.email, kind[input.decision], teacher.language, {
        name: teacher.firstName,
        reason: 'reason' in input ? input.reason : undefined,
        link:
          input.decision === 'reject'
            ? undefined
            : appLink(input.decision === 'approve' ? '/login' : '/app/application'),
      });
    }
    await audit(req, {
      action:
        input.decision === 'approve'
          ? 'teacher.approved'
          : input.decision === 'reject'
            ? 'teacher.rejected'
            : 'teacher.changes_requested',
      actorId: req.user!.id,
      targetType: 'user',
      targetId: id,
    });
    res.json({ user: toPublicUser(teacher.toObject() as User) });
  },
);
