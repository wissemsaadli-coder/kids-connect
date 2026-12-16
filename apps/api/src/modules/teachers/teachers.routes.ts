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
import { forbidden, notFound } from '../../lib/errors.js';
import { paginate } from '../../lib/http.js';
import { RefreshTokenModel } from '../../models/refreshToken.model.js';
import { UserModel, toPublicUser, type User } from '../../models/user.model.js';
import { audit } from '../../services/audit.service.js';

const listQuery = z.object({
  status: z.enum(ACCOUNT_STATUSES).optional(),
  schoolId: objectIdSchema.optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
const idParams = z.object({ id: objectIdSchema });

/**
 * Directors see and review only their own school's teachers; admins see all.
 * The school scope is forced on the server, whatever the client sends.
 */
function scopeSchool(req: Request, requested?: string): string | undefined {
  if (req.user!.role === 'admin') return requested;
  if (!req.user!.schoolId) throw forbidden('No school assigned');
  return req.user!.schoolId;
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
  const { skip, limit } = paginate(q.page, q.limit);
  const [items, total] = await Promise.all([
    UserModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean<User[]>(),
    UserModel.countDocuments(filter),
  ]);
  res.json({ items: items.map(toPublicUser), page: q.page, limit, total });
});

teachersRouter.post(
  '/:id/review',
  validate({ params: idParams, body: reviewTeacherSchema }),
  async (req, res) => {
    const { id } = req.valid.params as { id: string };
    const input = req.valid.body as ReviewTeacherInput;
    const school = scopeSchool(req);
    const filter: Record<string, unknown> = { _id: id, role: 'teacher' };
    if (school) filter['teacherProfile.school'] = school;

    const teacher = await UserModel.findOne(filter);
    // Same answer for "missing" and "other school", so ids cannot be probed.
    if (!teacher) throw notFound('Teacher');

    teacher.status = input.decision === 'approve' ? 'active' : 'rejected';
    if (teacher.teacherProfile) {
      teacher.teacherProfile.reviewedBy = req.user!
        .id as unknown as typeof teacher.teacherProfile.reviewedBy;
      teacher.teacherProfile.reviewedAt = new Date();
      teacher.teacherProfile.rejectionReason =
        input.decision === 'reject' ? input.reason : undefined;
    }
    if (input.decision === 'reject') {
      teacher.tokenVersion = (teacher.tokenVersion ?? 0) + 1;
      await RefreshTokenModel.updateMany(
        { user: teacher._id, revokedAt: { $exists: false } },
        { $set: { revokedAt: new Date() } },
      );
    }
    await teacher.save();
    await audit(req, {
      action: input.decision === 'approve' ? 'teacher.approved' : 'teacher.rejected',
      actorId: req.user!.id,
      targetType: 'user',
      targetId: id,
    });
    res.json({ user: toPublicUser(teacher.toObject() as User) });
  },
);
