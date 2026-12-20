import { Types } from 'mongoose';
import {
  BADGES,
  GOOD_GRADE_RATIO,
  POINTS,
  levelOf,
  type RewardStats,
  type RewardSummary,
} from '@kc/shared';
import { logger } from '../lib/logger.js';
import { AssignmentModel, SubmissionModel } from '../models/assignment.model.js';
import { LessonProgressModel } from '../models/course.model.js';
import { PostModel } from '../models/home.model.js';
import { StudentBadgeModel, type StudentBadge } from '../models/reward.model.js';
import { UserModel, type User } from '../models/user.model.js';
import { coursesForStudent } from './courses.service.js';
import { notify, parentsOf } from './notifications.service.js';
import { getSettings } from './settings.service.js';

const oid = (s: string | Types.ObjectId) => new Types.ObjectId(String(s));

/** What the student has done, counted from the records themselves. */
export async function rewardStats(studentId: string | Types.ObjectId): Promise<RewardStats> {
  const sid = oid(studentId);
  const [lessons, submitted, published, posts, courses] = await Promise.all([
    LessonProgressModel.countDocuments({ student: sid }),
    SubmissionModel.distinct('assignment', { student: sid, status: 'submitted' }),
    SubmissionModel.find({
      student: sid,
      status: 'submitted',
      publishedAt: { $lte: new Date() },
      score: { $type: 'number' },
    } as Record<string, unknown>)
      .select('assignment score')
      .lean<{ assignment: Types.ObjectId; score: number }[]>(),
    PostModel.countDocuments({ author: sid, status: 'approved' }),
    coursesForStudent(sid),
  ]);
  // Best published mark per assignment, as a share of its maximum.
  const maxScores = new Map(
    (
      await AssignmentModel.find({ _id: { $in: published.map((p) => p.assignment) } })
        .select('maxScore')
        .lean<{ _id: Types.ObjectId; maxScore: number }[]>()
    ).map((a) => [String(a._id), a.maxScore]),
  );
  const best = new Map<string, number>();
  for (const p of published) {
    const max = maxScores.get(String(p.assignment));
    if (!max) continue;
    const ratio = p.score / max;
    best.set(String(p.assignment), Math.max(best.get(String(p.assignment)) ?? 0, ratio));
  }
  const ratios = [...best.values()];
  return {
    lessons,
    submissions: submitted.length,
    goodGrades: ratios.filter((r) => r >= GOOD_GRADE_RATIO).length,
    perfectGrades: ratios.filter((r) => r >= 1).length,
    coursesDone: courses.filter(
      (c) => !!c.progress && c.progress.total > 0 && c.progress.done >= c.progress.total,
    ).length,
    posts,
  };
}

export function pointsOf(s: RewardStats) {
  return (
    s.lessons * POINTS.lesson +
    s.submissions * POINTS.submission +
    s.goodGrades * POINTS.goodGrade +
    s.perfectGrades * POINTS.perfectGrade +
    s.posts * POINTS.post
  );
}

/**
 * Counts the student's points, records any badge newly reached, and tells
 * the student and their parents about new badges. Safe to call often and
 * concurrently: a badge is stored once (unique index) and announced once.
 */
export async function syncRewards(studentId: string): Promise<RewardSummary | undefined> {
  if (!Types.ObjectId.isValid(studentId)) return undefined;
  const sid = oid(studentId);
  // Independent reads run together: the badges page is opened often.
  const [student, stats, stored] = await Promise.all([
    UserModel.findOne({ _id: sid, role: 'student' }).select('firstName lastName').lean<User>(),
    rewardStats(sid),
    StudentBadgeModel.find({ student: sid }).sort({ earnedAt: 1 }).lean<StudentBadge[]>(),
  ]);
  if (!student) return undefined;
  const points = pointsOf(stats);
  const values: Record<string, number> = { ...stats, points };
  const reached = BADGES.filter((b) => (values[b.stat] ?? 0) >= b.goal).map((b) => b.code);
  const now = new Date();
  const fresh: string[] = [];
  const have = new Set(stored.map((b) => b.badge));
  for (const badge of reached.filter((b) => !have.has(b))) {
    try {
      const res = await StudentBadgeModel.updateOne(
        { student: sid, badge },
        { $setOnInsert: { earnedAt: now } },
        { upsert: true },
      );
      // Only the call that created the badge announces it.
      if (res.upsertedCount) fresh.push(badge);
    } catch (e) {
      if ((e as { code?: number }).code !== 11000) throw e;
    }
  }
  if (fresh.length && (await getSettings()).rewardsEnabled) {
    const link = '/app/rewards';
    await notify(
      'badge_earned',
      fresh.map((badge) => ({
        userId: studentId,
        params: { badge },
        link: `${link}?badge=${badge}`,
      })),
    );
    const parents = await parentsOf([studentId]);
    await notify(
      'badge_earned',
      parents.flatMap((p) =>
        fresh.map((badge) => ({
          userId: p.parent,
          params: { badge, childName: p.childName },
          link: `${link}?child=${p.child}&badge=${badge}`,
        })),
      ),
    );
  }
  // Read again only when a badge was added (by this call or a concurrent one).
  const badges = reached.some((b) => !have.has(b))
    ? await StudentBadgeModel.find({ student: sid }).sort({ earnedAt: 1 }).lean<StudentBadge[]>()
    : stored;
  return {
    student: { id: studentId, firstName: student.firstName, lastName: student.lastName },
    points,
    ...levelOf(points),
    stats,
    badges: badges.map((b) => ({ code: b.badge, earnedAt: b.earnedAt.toISOString() })),
  };
}

/** Fire-and-forget after something that can earn points. Never fails the request. */
export function rewardsChanged(studentIds: string[]) {
  for (const id of new Set(studentIds))
    syncRewards(id).catch((err: unknown) => logger.warn({ err }, 'reward sync failed'));
}
