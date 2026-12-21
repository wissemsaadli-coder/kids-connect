import { Types } from 'mongoose';
import {
  EMAIL_NOTIFICATION_DEFAULTS,
  type Language,
  type NotificationItem,
  type NotificationParams,
  type NotificationType,
} from '@kc/shared';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';
import { publish } from '../lib/realtime.js';
import { appLink, sendEmail } from '../mail/mailer.js';
import { notificationText } from '../mail/notificationText.js';
import { AssignmentModel, SubmissionModel, type Assignment } from '../models/assignment.model.js';
import { ClassMemberModel } from '../models/class.model.js';
import { CourseModel, type Course } from '../models/course.model.js';
import { NotificationModel, type Notification } from '../models/notification.model.js';
import { ParentLinkModel } from '../models/parentLink.model.js';
import { UserModel, type User } from '../models/user.model.js';
import { rewardsChanged } from './rewards.service.js';

export interface Recipient {
  userId: string;
  params: NotificationParams;
  /** Path in the web app, starting with /app/. */
  link?: string;
}

export function toNotificationItem(n: Notification): NotificationItem {
  return {
    id: String(n._id),
    type: n.type,
    params: n.params ?? {},
    link: n.link ?? undefined,
    read: !!n.readAt,
    createdAt: n.createdAt.toISOString(),
  };
}

export async function unreadCounts(userIds: Types.ObjectId[]) {
  const rows = await NotificationModel.aggregate<{ _id: Types.ObjectId; n: number }>([
    { $match: { user: { $in: userIds }, readAt: { $exists: false } } },
    { $group: { _id: '$user', n: { $sum: 1 } } },
  ]);
  return new Map(rows.map((r) => [String(r._id), r.n]));
}

/* --------------------------- E-mail, in background -------------------------- */

const queue: (() => Promise<void>)[] = [];
let running = 0;
const CONCURRENCY = 4;

function pump() {
  while (running < CONCURRENCY && queue.length) {
    const job = queue.shift()!;
    running++;
    job()
      .catch((err) => logger.error({ err }, 'notification e-mail failed'))
      .finally(() => {
        running--;
        pump();
      });
  }
}

/** Tests send at once so they can read the outbox; elsewhere the request does not wait. */
async function enqueue(jobs: (() => Promise<void>)[]) {
  if (env.NODE_ENV === 'test') {
    for (const job of jobs) await job();
    return;
  }
  queue.push(...jobs);
  pump();
}

function wantsEmail(u: Pick<User, 'notificationPrefs'>, type: NotificationType) {
  const def = EMAIL_NOTIFICATION_DEFAULTS[type];
  if (def === undefined) return false;
  const pref = (u.notificationPrefs as Partial<Record<NotificationType, boolean>> | undefined)?.[
    type
  ];
  return typeof pref === 'boolean' ? pref : def;
}

/**
 * Stores in-app notifications, pushes them to open browsers and e-mails the
 * people who want it. Never throws: a notification problem must not break
 * the action that caused it.
 */
export async function notify(type: NotificationType, recipients: Recipient[], exclude?: string) {
  try {
    // One notice per person and page (a parent of two children gets two).
    const seen = new Set<string>();
    const list = recipients.filter((r) => {
      const key = `${r.userId}|${r.link ?? ''}`;
      if (r.userId === exclude || seen.has(key) || !Types.ObjectId.isValid(r.userId)) return false;
      seen.add(key);
      return true;
    });
    if (!list.length) return;
    const docs = await NotificationModel.insertMany(
      list.map((r) => ({
        user: new Types.ObjectId(r.userId),
        type,
        params: r.params,
        ...(r.link ? { link: r.link } : {}),
      })),
    );
    const userIds = [...new Set(list.map((r) => r.userId))].map((u) => new Types.ObjectId(u));
    const counts = await unreadCounts(userIds);
    await publish(
      list.map((r) => r.userId),
      docs.map((d, i) => ({
        type: 'notification' as const,
        unread: counts.get(list[i]!.userId) ?? 0,
        notification: toNotificationItem(d.toObject() as unknown as Notification),
      })),
    );

    if (EMAIL_NOTIFICATION_DEFAULTS[type] === undefined) return;
    const users = await UserModel.find({
      _id: { $in: userIds },
      status: 'active',
      email: { $type: 'string' },
    })
      .select('email firstName language notificationPrefs')
      .lean<User[]>();
    const byId = new Map(users.map((u) => [String(u._id), u]));
    await enqueue(
      list
        .map((r) => ({ r, u: byId.get(r.userId) }))
        .filter(({ u }) => u && wantsEmail(u, type))
        .map(({ r, u }) => async () => {
          const lang = (u!.language ?? 'ar') as Language;
          const text = notificationText(type, lang, r.params);
          await sendEmail(u!.email!, 'notification', lang, {
            name: u!.firstName,
            link: appLink(r.link ?? '/app/notifications'),
            ...text,
          });
        }),
    );
  } catch (err) {
    logger.error({ err, type }, 'notify failed');
  }
}

/* ----------------------------- Who to tell ----------------------------- */

export async function studentsOfClasses(classIds: Types.ObjectId[]) {
  if (!classIds.length) return [];
  const ids = await ClassMemberModel.find({ class: { $in: classIds } }).distinct('student');
  return ids.map(String);
}

/** Linked parents of these students, with the child's first name. */
export async function parentsOf(studentIds: string[]) {
  if (!studentIds.length) return [];
  const ids = studentIds.map((s) => new Types.ObjectId(s));
  const [links, kids] = await Promise.all([
    ParentLinkModel.find({ student: { $in: ids } })
      .select('parent student')
      .lean<{ parent: Types.ObjectId; student: Types.ObjectId }[]>(),
    UserModel.find({ _id: { $in: ids } })
      .select('firstName')
      .lean<User[]>(),
  ]);
  const names = new Map(kids.map((k) => [String(k._id), k.firstName]));
  return links.map((l) => ({
    parent: String(l.parent),
    child: String(l.student),
    childName: names.get(String(l.student)) ?? '',
  }));
}

async function teacherName(id: unknown) {
  const t = await UserModel.findById(id).select('firstName lastName').lean<User>();
  return t ? `${t.firstName} ${t.lastName}` : undefined;
}

/* ------------------- New courses and assignments (live) ------------------- */

const liveNow = (now: Date) => ({
  status: 'published' as const,
  notifiedAt: { $exists: false },
  $or: [{ publishAt: null }, { publishAt: { $lte: now } }],
});

/**
 * Content that opened more than a day ago is marked without telling anyone
 * (for example everything published before notifications existed).
 */
const STALE_MS = 86_400_000;
function isFresh(x: { publishAt?: Date | null; publishedAt?: Date | null }, now: Date) {
  const opened = x.publishAt ?? x.publishedAt;
  return !opened || now.getTime() - opened.getTime() < STALE_MS;
}

async function courseLive(c: Course) {
  const students = await studentsOfClasses(c.classes);
  const params = { title: c.title, teacherName: await teacherName(c.teacher) };
  await notify(
    'course_published',
    students.map((s) => ({ userId: s, params, link: `/app/courses/${String(c._id)}` })),
  );
}

async function assignmentLive(a: Assignment) {
  const students = [
    ...new Set([...(await studentsOfClasses(a.classes)), ...a.students.map(String)]),
  ];
  const params = { title: a.title, teacherName: await teacherName(a.teacher) };
  const link = `/app/assignments/${String(a._id)}`;
  await notify(
    'assignment_published',
    students.map((s) => ({ userId: s, params, link })),
  );
  const parents = await parentsOf(students);
  await notify(
    'assignment_published',
    parents.map((p) => ({
      userId: p.parent,
      params: { ...params, childName: p.childName },
      link: `/app/children/${p.child}`,
    })),
  );
}

/**
 * Tells students about courses and assignments that became visible: right
 * after publishing, and for scheduled ones once their time comes (run every
 * minute). Each item is claimed atomically, so with several API instances it
 * is still announced once.
 */
export async function announceLiveContent(now = new Date(), only?: Types.ObjectId) {
  const byId = only ? { _id: only } : {};
  for (let i = 0; i < 500; i++) {
    const c = await CourseModel.findOneAndUpdate(
      { ...liveNow(now), ...byId },
      { $set: { notifiedAt: now } },
    ).lean<Course>();
    if (!c) break;
    if (isFresh(c, now)) await courseLive(c);
  }
  for (let i = 0; i < 500; i++) {
    const a = await AssignmentModel.findOneAndUpdate(
      { ...liveNow(now), ...byId },
      { $set: { notifiedAt: now } },
    )
      .select('-questions')
      .lean<Assignment>();
    if (!a) break;
    if (isFresh(a, now)) await assignmentLive(a);
  }
}

/* ------------------------------- Deadlines ------------------------------- */

const HOUR = 3_600_000;
/** Remind this long before the deadline. */
export const DUE_SOON_MS = 24 * HOUR;
/** Deadlines older than this are marked without telling anyone. */
const MISSED_STALE_MS = 48 * HOUR;

/** The deadline as Tunisian school time, e.g. "21/12 08:00". */
function deadlineText(d: Date) {
  return new Intl.DateTimeFormat('fr-TN', {
    timeZone: 'Africa/Tunis',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
}

/** Targeted pupils who have not handed the work in. */
async function notHandedIn(a: Assignment) {
  const targets = new Set([...(await studentsOfClasses(a.classes)), ...a.students.map(String)]);
  const done = await SubmissionModel.find({
    assignment: a._id,
    status: 'submitted',
  }).distinct('student');
  for (const s of done) targets.delete(String(s));
  if (!targets.size) return [];
  // Only active pupils (not suspended accounts).
  const active = await UserModel.find({
    _id: { $in: [...targets].map((t) => new Types.ObjectId(t)) },
    status: 'active',
  }).distinct('_id');
  return active.map(String);
}

async function remind(type: 'assignment_due_soon' | 'assignment_missed', a: Assignment) {
  const students = await notHandedIn(a);
  if (!students.length) return;
  const params = { title: a.title, date: a.dueAt ? deadlineText(a.dueAt) : undefined };
  await notify(
    type,
    students.map((s) => ({ userId: s, params, link: `/app/assignments/${String(a._id)}` })),
  );
  const parents = await parentsOf(students);
  await notify(
    type,
    parents.map((p) => ({
      userId: p.parent,
      params: { ...params, childName: p.childName },
      link: `/app/children/${p.child}`,
    })),
  );
}

/**
 * Reminds pupils (and their parents) of work not handed in: once a day
 * before the deadline, and once when it has passed. Runs every minute; each
 * reminder is claimed atomically, so it goes out once.
 */
export async function remindDeadlines(now = new Date()) {
  const t = now.getTime();
  for (let i = 0; i < 500; i++) {
    const a = await AssignmentModel.findOneAndUpdate(
      {
        status: 'published',
        $or: [{ publishAt: null }, { publishAt: { $lte: now } }],
        dueAt: { $gt: now, $lte: new Date(t + DUE_SOON_MS) },
        dueSoonNotifiedAt: { $exists: false },
      },
      { $set: { dueSoonNotifiedAt: now } },
    )
      .select('-questions')
      .lean<Assignment>();
    if (!a) break;
    // Work set less than a day before its deadline needs no reminder.
    const opened = a.publishAt ?? a.publishedAt ?? a.createdAt;
    if (a.dueAt!.getTime() - opened.getTime() > DUE_SOON_MS) await remind('assignment_due_soon', a);
  }
  for (let i = 0; i < 500; i++) {
    const a = await AssignmentModel.findOneAndUpdate(
      {
        status: 'published',
        dueAt: { $lte: now },
        missedNotifiedAt: { $exists: false },
      },
      { $set: { missedNotifiedAt: now } },
    )
      .select('-questions')
      .lean<Assignment>();
    if (!a) break;
    if (t - a.dueAt!.getTime() < MISSED_STALE_MS) await remind('assignment_missed', a);
  }
}

/* -------------------------------- Results -------------------------------- */

/** A result became visible: tell the student (unless they just saw it) and their parents. */
export async function resultsPublished(
  a: Pick<Assignment, '_id' | 'title'>,
  studentIds: string[],
  opts: { skipStudent?: boolean } = {},
) {
  if (!studentIds.length) return;
  rewardsChanged(studentIds);
  const params = { title: a.title };
  if (!opts.skipStudent)
    await notify(
      'result_published',
      studentIds.map((s) => ({ userId: s, params, link: `/app/assignments/${String(a._id)}` })),
    );
  const parents = await parentsOf(studentIds);
  await notify(
    'result_published',
    parents.map((p) => ({
      userId: p.parent,
      params: { ...params, childName: p.childName },
      link: `/app/children/${p.child}`,
    })),
  );
}
