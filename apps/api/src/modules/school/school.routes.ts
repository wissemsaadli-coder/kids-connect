import { Router, type Request } from 'express';
import { directorSchoolSchema, schoolScopeQuerySchema, type DirectorSchoolInput } from '@kc/shared';
import { AppError, forbidden, notFound } from '../../lib/errors.js';
import { authenticate, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { SchoolModel, toPublicSchool, type School } from '../../models/school.model.js';
import { schoolStats } from '../../services/schoolStats.service.js';
import { audit } from '../../services/audit.service.js';
import { imageUpload, removeImage, storeImage } from '../../services/images.service.js';

/**
 * The school a request is about: a director's own school, whatever they
 * send; an admin must name one.
 */
export function ownSchool(req: Request, requested?: string): string {
  if (req.user!.role === 'admin') {
    if (!requested)
      throw new AppError('VALIDATION_FAILED', 'Choose a school', [
        { path: 'schoolId', message: 'Required' },
      ]);
    return requested;
  }
  if (req.user!.role !== 'director' || !req.user!.schoolId) throw forbidden('No school assigned');
  return req.user!.schoolId;
}

export const schoolRouter = Router();
schoolRouter.use(authenticate, requirePermission('schools:stats:own', 'schools:manage'));

schoolRouter.get('/stats', validate({ query: schoolScopeQuerySchema }), async (req, res) => {
  const { schoolId } = req.valid.query as { schoolId?: string };
  const id = ownSchool(req, schoolId);
  const school = await SchoolModel.findOne({ _id: { $eq: id } }).lean<School>();
  if (!school) throw notFound('School');
  res.json({ school: toPublicSchool(school), ...(await schoolStats(id)) });
});

/** The school's profile, for its director (or an admin naming the school). */
schoolRouter.get('/', validate({ query: schoolScopeQuerySchema }), async (req, res) => {
  const { schoolId } = req.valid.query as { schoolId?: string };
  const school = await SchoolModel.findOne({
    _id: { $eq: ownSchool(req, schoolId) },
  }).lean<School>();
  if (!school) throw notFound('School');
  res.json({ school: toPublicSchool(school) });
});

const SCHOOL_FIELDS = ['nameAr', 'delegation', 'regionalDirectorate', 'phone', 'address'] as const;
type SchoolField = (typeof SCHOOL_FIELDS)[number];

schoolRouter.patch(
  '/',
  validate({ query: schoolScopeQuerySchema, body: directorSchoolSchema }),
  async (req, res) => {
    const { schoolId } = req.valid.query as { schoolId?: string };
    const id = ownSchool(req, schoolId);
    const body = req.valid.body as DirectorSchoolInput;
    // Only these fields can change; each is written by its literal name.
    const set: Partial<Record<SchoolField, string>> = {};
    const unset: Partial<Record<SchoolField, 1>> = {};
    for (const field of SCHOOL_FIELDS) {
      const value = body[field];
      if (value === undefined) continue;
      if (value === null) unset[field] = 1;
      else set[field] = value;
    }
    const school = await SchoolModel.findOneAndUpdate(
      { _id: { $eq: id } },
      {
        ...(Object.keys(set).length ? { $set: set } : {}),
        ...(Object.keys(unset).length ? { $unset: unset } : {}),
      },
      { returnDocument: 'after' },
    ).lean<School>();
    if (!school) throw notFound('School');
    await audit(req, {
      action: 'school.updated',
      actorId: req.user!.id,
      targetType: 'school',
      targetId: id,
      meta: { fields: Object.keys(body) },
    });
    res.json({ school: toPublicSchool(school) });
  },
);

schoolRouter.put(
  '/logo',
  validate({ query: schoolScopeQuerySchema }),
  imageUpload,
  async (req, res) => {
    const { schoolId } = req.valid.query as { schoolId?: string };
    const id = ownSchool(req, schoolId);
    if (!req.file)
      throw new AppError('VALIDATION_FAILED', 'No file', [{ path: 'file', message: 'Required' }]);
    const img = await storeImage(req.file.buffer, 'logo', req.user!.id);
    const before = await SchoolModel.findOneAndUpdate(
      { _id: { $eq: id } },
      { $set: { logo: img._id } },
    ).lean<School>();
    if (!before) {
      await removeImage(img._id);
      throw notFound('School');
    }
    await removeImage(before.logo);
    await audit(req, {
      action: 'school.updated',
      actorId: req.user!.id,
      targetType: 'school',
      targetId: id,
      meta: { fields: ['logo'] },
    });
    const after = await SchoolModel.findById(id).lean<School>();
    res.json({ school: toPublicSchool(after!) });
  },
);

schoolRouter.delete('/logo', validate({ query: schoolScopeQuerySchema }), async (req, res) => {
  const { schoolId } = req.valid.query as { schoolId?: string };
  const id = ownSchool(req, schoolId);
  const before = await SchoolModel.findOneAndUpdate(
    { _id: { $eq: id } },
    { $unset: { logo: 1 } },
  ).lean<School>();
  if (!before) throw notFound('School');
  await removeImage(before.logo);
  const after = await SchoolModel.findById(id).lean<School>();
  res.json({ school: toPublicSchool(after!) });
});
