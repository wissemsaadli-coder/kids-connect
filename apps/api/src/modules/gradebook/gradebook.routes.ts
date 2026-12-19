import { Router } from 'express';
import { z } from 'zod';
import { objectIdSchema } from '@kc/shared';
import { AppError, notFound } from '../../lib/errors.js';
import { authenticate } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { ClassMemberModel, ClassModel, type Class } from '../../models/class.model.js';
import { ParentLinkModel } from '../../models/parentLink.model.js';
import { UserModel, type User } from '../../models/user.model.js';
import { classGradebook, studentGradebook } from '../../services/gradebook.service.js';

const scaleSchema = z.coerce
  .number()
  .refine((n) => [10, 20, 100].includes(n), 'Scale is 10, 20 or 100')
  .default(20);

export const gradebookRouter = Router();
gradebookRouter.use(authenticate);

/** A class's marks: for its teacher, the school's director and admins. */
gradebookRouter.get(
  '/class/:id',
  validate({ params: z.object({ id: objectIdSchema }), query: z.object({ scale: scaleSchema }) }),
  async (req, res) => {
    const { id } = req.valid.params as { id: string };
    const { scale } = req.valid.query as { scale: number };
    const cls = await ClassModel.findOne({ _id: { $eq: id } }).lean<Class>();
    const u = req.user!;
    const allowed =
      cls &&
      (u.role === 'admin' ||
        (u.role === 'teacher' && String(cls.teacher) === u.id) ||
        (u.role === 'director' && String(cls.school) === u.schoolId));
    if (!cls || !allowed) throw notFound('Class');
    const members = await ClassMemberModel.find({ class: cls._id }).distinct('student');
    const students = await UserModel.find({ _id: { $in: members }, role: 'student' })
      .select('firstName lastName')
      .sort({ lastName: 1, firstName: 1 })
      .lean<User[]>();
    res.json({
      class: { id: String(cls._id), name: cls.name, grade: cls.grade },
      ...(await classGradebook(cls, students, scale)),
    });
  },
);

/** A student's own published marks, or a linked child's for a parent. */
gradebookRouter.get(
  '/student',
  validate({ query: z.object({ child: objectIdSchema.optional(), scale: scaleSchema }) }),
  async (req, res) => {
    const { child, scale } = req.valid.query as { child?: string; scale: number };
    const u = req.user!;
    let studentId: string;
    if (u.role === 'student') studentId = u.id;
    else if (u.role === 'parent') {
      if (!child) throw new AppError('VALIDATION_FAILED', 'child is required');
      if (!(await ParentLinkModel.exists({ parent: u.id, student: { $eq: child } })))
        throw notFound('Child');
      studentId = child;
    } else throw notFound('Student');
    res.json(await studentGradebook(studentId, scale));
  },
);
