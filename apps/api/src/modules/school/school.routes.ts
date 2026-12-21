import { Router, type Request } from 'express';
import { schoolScopeQuerySchema } from '@kc/shared';
import { AppError, forbidden, notFound } from '../../lib/errors.js';
import { authenticate, requirePermission } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { SchoolModel, toPublicSchool, type School } from '../../models/school.model.js';
import { schoolStats } from '../../services/schoolStats.service.js';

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
