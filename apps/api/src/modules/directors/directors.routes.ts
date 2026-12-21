import { Router } from 'express';
import { z } from 'zod';
import {
  ACCOUNT_STATUSES,
  objectIdSchema,
  reviewTeacherSchema,
  type ReviewTeacherInput,
} from '@kc/shared';
import { notFound } from '../../lib/errors.js';
import { paginate } from '../../lib/http.js';
import { authenticate, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { SchoolModel, type School } from '../../models/school.model.js';
import { toPublicDocument } from '../../models/teacherDocument.model.js';
import { UserModel, toPublicUser, type User } from '../../models/user.model.js';
import { reviewApplication } from '../../services/applications.service.js';
import { listDocuments, sendDocument } from '../../services/teacherDocuments.service.js';

const listQuery = z.object({
  status: z.enum(ACCOUNT_STATUSES).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
const idParams = z.object({ id: objectIdSchema });
const docParams = z.object({ id: objectIdSchema, docId: objectIdSchema });

async function findDirector(id: string) {
  const d = await UserModel.findOne({ _id: { $eq: id }, role: 'director' });
  if (!d) throw notFound('Director');
  return d;
}

/** Admins review the school directors who asked for an account. */
export const directorsRouter = Router();
directorsRouter.use(authenticate, requirePermission('directors:manage'));

directorsRouter.get('/', validate({ query: listQuery }), async (req, res) => {
  const q = req.valid.query as z.infer<typeof listQuery>;
  const filter: Record<string, unknown> = { role: 'director' };
  if (q.status) filter.status = q.status;
  if (q.status === 'pending') filter['directorProfile.applicationStatus'] = 'submitted';
  const { skip, limit } = paginate(q.page, q.limit);
  const [items, total] = await Promise.all([
    UserModel.find(filter)
      .sort({ 'directorProfile.submittedAt': 1, createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean<User[]>(),
    UserModel.countDocuments(filter),
  ]);
  const schools = await SchoolModel.find({
    _id: { $in: items.map((d) => d.directorProfile?.school) },
  })
    .select('name')
    .lean<School[]>();
  const names = new Map(schools.map((s) => [String(s._id), s.name]));
  res.json({
    items: items.map((d) => ({
      ...toPublicUser(d),
      schoolName: names.get(String(d.directorProfile?.school)) ?? '',
    })),
    page: q.page,
    limit,
    total,
  });
});

directorsRouter.get('/:id', validate({ params: idParams }), async (req, res) => {
  const { id } = req.valid.params as { id: string };
  const d = await findDirector(id);
  const [docs, school, others] = await Promise.all([
    listDocuments(id),
    SchoolModel.findById(d.directorProfile?.school).lean<School>(),
    // Helps the admin notice a school that already has a director.
    UserModel.countDocuments({
      _id: { $ne: d._id },
      role: 'director',
      status: 'active',
      'directorProfile.school': d.directorProfile?.school,
    }),
  ]);
  res.json({
    user: toPublicUser(d.toObject() as User),
    school: school ? { id: String(school._id), name: school.name, type: school.type } : null,
    otherActiveDirectors: others,
    documents: docs.map(toPublicDocument),
  });
});

directorsRouter.get(
  '/:id/documents/:docId/file',
  validate({ params: docParams }),
  async (req, res) => {
    const { id, docId } = req.valid.params as { id: string; docId: string };
    await findDirector(id);
    await sendDocument(req, res, id, docId);
  },
);

directorsRouter.post(
  '/:id/review',
  validate({ params: idParams, body: reviewTeacherSchema }),
  async (req, res) => {
    const { id } = req.valid.params as { id: string };
    const d = await findDirector(id);
    res.json({ user: await reviewApplication(req, d, req.valid.body as ReviewTeacherInput) });
  },
);
