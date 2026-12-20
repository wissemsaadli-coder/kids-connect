import { Router, type Request } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { BADGES, levelOf, objectIdSchema, type ClassRewardRow } from '@kc/shared';
import { AppError, notFound } from '../../lib/errors.js';
import { authenticate } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { ClassMemberModel, ClassModel, type Class } from '../../models/class.model.js';
import { ParentLinkModel } from '../../models/parentLink.model.js';
import { StudentBadgeModel } from '../../models/reward.model.js';
import { UserModel, type User } from '../../models/user.model.js';
import { pointsOf, rewardStats, syncRewards } from '../../services/rewards.service.js';
import { getSettings } from '../../services/settings.service.js';

/**
 * Badges and points. A student sees their own; a linked parent, the
 * student's teachers, the school's director and the admin see a student's;
 * teachers, directors and admins see a class overview. Other students'
 * points are never shown to students or parents.
 */
export const rewardsRouter = Router();
rewardsRouter.use(authenticate);
rewardsRouter.use(async (_req, _res, next) => {
  if (!(await getSettings()).rewardsEnabled)
    return next(new AppError('FORBIDDEN', 'Badges and points are turned off'));
  next();
});

const idParams = z.object({ id: objectIdSchema });
const oid = (s: string | Types.ObjectId) => new Types.ObjectId(String(s));

rewardsRouter.get('/badges', (_req, res) => {
  res.json({ items: BADGES });
});

rewardsRouter.get('/me', async (req, res) => {
  if (req.user!.role !== 'student') throw new AppError('FORBIDDEN', 'Students only');
  res.setHeader('Cache-Control', 'no-store');
  res.json({ rewards: await syncRewards(req.user!.id) });
});

/** May this user see the student's badges? */
async function canSeeStudent(req: Request, studentId: string) {
  const u = req.user!;
  const sid = oid(studentId);
  const student = await UserModel.findOne({ _id: sid, role: 'student' }).select('_id').lean<User>();
  if (!student) return false;
  if (u.role === 'admin') return true;
  if (u.role === 'parent')
    return !!(await ParentLinkModel.exists({ parent: oid(u.id), student: sid }));
  const classIds = await ClassMemberModel.find({ student: sid }).distinct('class');
  if (u.role === 'teacher')
    return !!(await ClassModel.exists({ _id: { $in: classIds }, teacher: oid(u.id) }));
  if (u.role === 'director' && u.schoolId)
    return !!(await ClassModel.exists({ _id: { $in: classIds }, school: oid(u.schoolId) }));
  return false;
}

rewardsRouter.get('/students/:id', validate({ params: idParams }), async (req, res) => {
  const { id } = req.valid.params as { id: string };
  if (!(await canSeeStudent(req, id))) throw notFound('Student');
  res.setHeader('Cache-Control', 'no-store');
  res.json({ rewards: await syncRewards(id) });
});

/** Points and badges of every student in a class, for its teacher, director or the admin. */
rewardsRouter.get('/classes/:id', validate({ params: idParams }), async (req, res) => {
  const { id } = req.valid.params as { id: string };
  const u = req.user!;
  const cls = await ClassModel.findOne({ _id: { $eq: id } }).lean<Class>();
  const allowed =
    !!cls &&
    (u.role === 'admin' ||
      (u.role === 'teacher' && String(cls.teacher) === u.id) ||
      (u.role === 'director' && !!u.schoolId && String(cls.school) === u.schoolId));
  if (!allowed) throw notFound('Class');
  const ids = await ClassMemberModel.find({ class: cls._id }).distinct('student');
  const [students, badges] = await Promise.all([
    UserModel.find({ _id: { $in: ids }, role: 'student' })
      .select('firstName lastName')
      .sort({ firstName: 1, lastName: 1 })
      .lean<User[]>(),
    StudentBadgeModel.find({ student: { $in: ids } })
      .select('student badge')
      .lean<{ student: Types.ObjectId; badge: string }[]>(),
  ]);
  const byStudent = new Map<string, string[]>();
  for (const b of badges)
    byStudent.set(String(b.student), [...(byStudent.get(String(b.student)) ?? []), b.badge]);
  const rows: ClassRewardRow[] = [];
  for (const s of students) {
    const points = pointsOf(await rewardStats(s._id));
    rows.push({
      student: { id: String(s._id), firstName: s.firstName, lastName: s.lastName },
      points,
      level: levelOf(points).level,
      badges: byStudent.get(String(s._id)) ?? [],
    });
  }
  res.setHeader('Cache-Control', 'no-store');
  res.json({ items: rows });
});
