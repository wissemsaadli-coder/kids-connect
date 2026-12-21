import { Router } from 'express';
import { GOVERNORATES, GRADE_LABELS, GRADES } from '@kc/shared';
import { SubjectModel } from '../../models/subject.model.js';

export const referenceRouter = Router();

/** Public reference data used by sign-up forms and filters. Cached by browsers for 1 hour. */
referenceRouter.get('/', async (_req, res) => {
  // Hidden subjects are listed too (marked inactive), so old classes and
  // marks still show their name; forms offer only active ones.
  const subjects = await SubjectModel.find({}, { _id: 0, code: 1, name: 1, grades: 1, active: 1 })
    .sort({ order: 1 })
    .lean();
  res.set('Cache-Control', 'public, max-age=3600');
  res.json({
    governorates: GOVERNORATES,
    grades: GRADES.map((g) => ({ value: g, label: GRADE_LABELS[g] })),
    subjects,
  });
});
