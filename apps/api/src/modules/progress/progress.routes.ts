import { Router } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { objectIdSchema } from '@kc/shared';
import { notFound } from '../../lib/errors.js';
import { authenticate } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import {
  AttendanceModel,
  ClassMemberModel,
  ClassModel,
  type Class,
} from '../../models/class.model.js';
import { UserModel, type User } from '../../models/user.model.js';
import { coursesForStudent } from '../../services/courses.service.js';
import { studentGradebook } from '../../services/gradebook.service.js';
import { syncRewards } from '../../services/rewards.service.js';
import { getSettings } from '../../services/settings.service.js';
import { canSeeStudent } from '../../services/students.service.js';

const scaleSchema = z.coerce
  .number()
  .refine((n) => [10, 20, 100].includes(n), 'Scale is 10, 20 or 100')
  .default(20);

/** Months back shown in the trend. */
const TREND_MONTHS = 6;
const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * One page with how a pupil is doing: marks by subject and over time,
 * course progress, work handed in or missed, attendance and badges. Seen by
 * the pupil, linked parents, the pupil's teachers, the director and admins.
 */
export const progressRouter = Router();
progressRouter.use(authenticate);

progressRouter.get(
  '/:id',
  validate({ params: z.object({ id: objectIdSchema }), query: z.object({ scale: scaleSchema }) }),
  async (req, res) => {
    const { id } = req.valid.params as { id: string };
    const { scale } = req.valid.query as { scale: number };
    if (!(await canSeeStudent(req.user!, id))) throw notFound('Student');
    const sid = new Types.ObjectId(id);
    const classIds = await ClassMemberModel.find({ student: sid }).distinct('class');
    const since = new Date();
    since.setMonth(since.getMonth() - 10);
    const [student, classes, marks, courses, sheets, settings] = await Promise.all([
      UserModel.findById(sid).select('firstName lastName studentProfile.grade').lean<User>(),
      ClassModel.find({ _id: { $in: classIds }, archived: false })
        .select('name grade')
        .lean<Class[]>(),
      studentGradebook(id, scale),
      coursesForStudent(id),
      AttendanceModel.find({
        'records.student': sid,
        date: { $gte: since.toISOString().slice(0, 10) },
      })
        .select('date records class')
        .lean(),
      getSettings(),
    ]);
    if (!student) throw notFound('Student');

    // Work: handed in, still to do, or missed.
    const now = Date.now();
    let done = 0;
    let toDo = 0;
    let missed = 0;
    for (const i of marks.items) {
      if (i.submitted) done += 1;
      else if (i.dueAt && new Date(i.dueAt).getTime() < now) missed += 1;
      else toDo += 1;
    }

    // Average per month of the deadline (work without one is left out).
    const months = new Map<string, { sum: number; n: number }>();
    const first = new Date();
    first.setMonth(first.getMonth() - (TREND_MONTHS - 1), 1);
    const firstKey = first.toISOString().slice(0, 7);
    for (const i of marks.items) {
      if (!i.cell || !i.dueAt) continue;
      const key = new Date(i.dueAt).toISOString().slice(0, 7);
      if (key < firstKey) continue;
      const m = months.get(key) ?? { sum: 0, n: 0 };
      m.sum += (i.cell.score / i.cell.max) * scale;
      m.n += 1;
      months.set(key, m);
    }

    const attendance = { present: 0, absent: 0, late: 0 };
    const recent: { date: string; status: 'absent' | 'late' }[] = [];
    for (const sheet of sheets) {
      for (const r of sheet.records) {
        if (String(r.student) !== id) continue;
        attendance[r.status] += 1;
        if (r.status !== 'present') recent.push({ date: sheet.date, status: r.status });
      }
    }
    recent.sort((a, b) => b.date.localeCompare(a.date));

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      student: {
        id,
        firstName: student.firstName,
        lastName: student.lastName,
        grade: student.studentProfile?.grade ?? undefined,
      },
      classes: classes.map((c) => ({ id: String(c._id), name: c.name, grade: c.grade })),
      scale,
      average: marks.average,
      bySubject: marks.bySubject,
      trend: [...months]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([month, m]) => ({ month, average: round2(m.sum / m.n), marks: m.n })),
      work: { done, toDo, missed, total: marks.items.length },
      recentMarks: marks.items
        .filter((i) => i.cell)
        .slice(-8)
        .reverse()
        .map((i) => ({
          id: i.id,
          title: i.title,
          subject: i.subject,
          score: i.cell!.score,
          max: i.cell!.max,
          dueAt: i.dueAt,
        })),
      courses: courses.map((c) => ({
        id: c.id,
        title: c.title,
        subject: c.subject,
        progress: c.progress,
      })),
      attendance: { ...attendance, recent: recent.slice(0, 10) },
      rewards: settings.rewardsEnabled ? await syncRewards(id) : undefined,
    });
  },
);
