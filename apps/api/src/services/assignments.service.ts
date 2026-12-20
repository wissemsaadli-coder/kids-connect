import { createHash } from 'node:crypto';
import type { Request } from 'express';
import { fileTypeFromBuffer } from 'file-type';
import { Types } from 'mongoose';
import {
  ASSIGNMENT_MEDIA_MAX_BYTES,
  ASSIGNMENT_MEDIA_MIME,
  MAX_ASSIGNMENT_MEDIA,
  SUBMIT_GRACE_SECONDS,
  gradeAnswer,
  seededShuffle,
  studentQuestion,
  totalScore,
  type Answer,
  type AssignmentMediaKind,
  type Question,
  type QuestionScore,
} from '@kc/shared';
import { signUrlToken } from '../lib/crypto.js';
import { AppError, notFound } from '../lib/errors.js';
import { getStorage } from '../lib/storage.js';
import {
  AssignmentMediaModel,
  AssignmentModel,
  SubmissionModel,
  isAssignmentLive,
  type Assignment,
  type AssignmentMedia,
  type Submission,
} from '../models/assignment.model.js';
import { ClassMemberModel, ClassModel, type Class } from '../models/class.model.js';
import { ParentLinkModel } from '../models/parentLink.model.js';
import { UserModel, type User } from '../models/user.model.js';
import { audit } from './audit.service.js';
import { notify, resultsPublished } from './notifications.service.js';
import { rewardsChanged } from './rewards.service.js';

/** How a caller reaches an assignment. Everyone else gets 404. */
export type AssignmentAccess = 'owner' | 'school' | 'student' | 'parent';

export function liveAssignmentFilter(now = new Date()) {
  return {
    status: 'published' as const,
    $or: [{ publishAt: null }, { publishAt: { $lte: now } }],
  };
}

async function classesOf(studentId: string | Types.ObjectId) {
  return ClassMemberModel.find({ student: studentId }).distinct('class');
}

/** True when the assignment is meant for this student (whole class or by name). */
export async function isTargeted(a: Assignment, studentId: string | Types.ObjectId) {
  if (a.students.some((s) => String(s) === String(studentId))) return true;
  if (!a.classes.length) return false;
  return !!(await ClassMemberModel.exists({ class: { $in: a.classes }, student: studentId }));
}

/** Everyone the assignment is for, as ids. */
export async function targetStudentIds(a: Assignment): Promise<string[]> {
  const members = a.classes.length
    ? await ClassMemberModel.find({ class: { $in: a.classes } }).distinct('student')
    : [];
  return [...new Set([...members.map(String), ...a.students.map(String)])];
}

/**
 * Loads an assignment the caller may see. Students and parents see it only
 * while it is live and meant for them (or their linked child).
 */
export async function loadAssignment(
  req: Request,
  id: string,
  allowed: AssignmentAccess[],
  child?: string,
) {
  const a = await AssignmentModel.findOne({ _id: { $eq: id } }).lean<Assignment>();
  if (!a) throw notFound('Assignment');
  const u = req.user!;
  let access: AssignmentAccess | undefined;
  let student: string | undefined;
  if (u.role === 'admin' || (u.role === 'teacher' && String(a.teacher) === u.id)) access = 'owner';
  else if (u.role === 'director' && a.school && String(a.school) === u.schoolId) access = 'school';
  else if (u.role === 'student' && isAssignmentLive(a) && (await isTargeted(a, u.id))) {
    access = 'student';
    student = u.id;
  } else if (u.role === 'parent' && child && isAssignmentLive(a)) {
    const linked = await ParentLinkModel.exists({ parent: u.id, student: { $eq: child } });
    if (linked && (await isTargeted(a, child))) {
      access = 'parent';
      student = child;
    }
  }
  if (!access || !allowed.includes(access)) throw notFound('Assignment');
  return { assignment: a, access, student };
}

/**
 * Checks targets: the teacher's own active classes, and students who are in
 * one of the teacher's active classes (admins: any class, any student).
 */
export async function assertTargets(
  req: Request,
  classIds: string[],
  studentIds: string[],
): Promise<{ classes: Class[]; students: Types.ObjectId[] }> {
  const isAdmin = req.user!.role === 'admin';
  const uniqueClasses = [...new Set(classIds)];
  const classFilter: Record<string, unknown> = {
    _id: { $in: uniqueClasses.map((i) => new Types.ObjectId(i)) },
    archived: false,
  };
  if (!isAdmin) classFilter.teacher = req.user!.id;
  const classes = uniqueClasses.length ? await ClassModel.find(classFilter).lean<Class[]>() : [];
  if (classes.length !== uniqueClasses.length)
    throw new AppError('VALIDATION_FAILED', 'Unknown class', [
      { path: 'classes', message: 'Pick your own active classes' },
    ]);
  const uniqueStudents = [...new Set(studentIds)].map((i) => new Types.ObjectId(i));
  if (uniqueStudents.length) {
    let found: number;
    if (isAdmin) {
      found = await UserModel.countDocuments({ _id: { $in: uniqueStudents }, role: 'student' });
    } else {
      const own = await ClassModel.find({ teacher: req.user!.id, archived: false }).distinct('_id');
      const members = await ClassMemberModel.find({
        class: { $in: own },
        student: { $in: uniqueStudents },
      }).distinct('student');
      found = members.length;
    }
    if (found !== uniqueStudents.length)
      throw new AppError('VALIDATION_FAILED', 'Unknown student', [
        { path: 'students', message: 'Pick students from your classes' },
      ]);
  }
  return { classes, students: uniqueStudents };
}

export function assignmentSummary(a: Assignment) {
  return {
    id: String(a._id),
    title: a.title,
    kind: a.kind,
    subject: a.subject,
    grade: a.grade,
    courseId: a.course ? String(a.course) : undefined,
    classIds: a.classes.map(String),
    studentIds: a.students.map(String),
    status: a.status,
    live: isAssignmentLive(a),
    publishAt: a.publishAt ?? undefined,
    dueAt: a.dueAt ?? undefined,
    timeLimit: a.timeLimit ?? undefined,
    attempts: a.attempts,
    maxScore: a.maxScore,
    questionCount: a.questions.length,
    totalPoints: a.questions.reduce((n, q) => n + q.points, 0),
    updatedAt: a.updatedAt,
  };
}

export async function teacherNames(items: Pick<Assignment, 'teacher'>[]) {
  const users = await UserModel.find({ _id: { $in: items.map((c) => c.teacher) } })
    .select('firstName lastName')
    .lean<User[]>();
  return new Map(
    users.map((t) => [String(t._id), { firstName: t.firstName, lastName: t.lastName }]),
  );
}

// ---- Attempts ---------------------------------------------------------------------------------

/** When this attempt stops taking answers (time limit, or due date without late work). */
export function attemptEnd(a: Assignment, s: Pick<Submission, 'deadlineAt'>): Date | undefined {
  const ends: number[] = [];
  if (s.deadlineAt) ends.push(s.deadlineAt.getTime());
  if (a.dueAt && !a.lateAllowed) ends.push(a.dueAt.getTime());
  return ends.length ? new Date(Math.min(...ends)) : undefined;
}

export function isClosed(a: Assignment, s: Pick<Submission, 'deadlineAt'>, now = Date.now()) {
  const end = attemptEnd(a, s);
  return !!end && now > end.getTime() + SUBMIT_GRACE_SECONDS * 1000;
}

/** Scores every question of an attempt; teacher scores already given are kept. */
export function scoreAttempt(
  questions: Question[],
  answers: Record<string, Answer>,
  previous: Record<string, QuestionScore> = {},
) {
  const scores: Record<string, QuestionScore> = {};
  for (const q of questions) {
    const manual = previous[q.id]?.manual;
    scores[q.id] = {
      auto: gradeAnswer(q, answers[q.id]),
      max: q.points,
      ...(typeof manual === 'number' ? { manual } : {}),
    };
  }
  return scores;
}

/** Freezes an attempt and grades what can be graded automatically. */
export async function finalizeAttempt(
  a: Assignment,
  s: Submission,
  opts: { auto?: boolean; now?: Date } = {},
): Promise<Submission> {
  const now = opts.now ?? new Date();
  const scores = scoreAttempt(a.questions, s.answers);
  const total = totalScore(scores, a.maxScore);
  const release = a.autoRelease && total.pending === 0;
  const updated = await SubmissionModel.findOneAndUpdate(
    { _id: s._id, status: 'in_progress' },
    {
      $set: {
        status: 'submitted',
        submittedAt: now,
        late: !!a.dueAt && now > a.dueAt,
        autoSubmitted: !!opts.auto,
        scores,
        points: total.points,
        maxPoints: total.maxPoints,
        score: total.score,
        pending: total.pending,
        ...(release ? { publishedAt: now } : {}),
      },
    },
    { returnDocument: 'after' },
  ).lean<Submission>();
  if (updated) await afterSubmit(a, updated, !!opts.auto);
  // Someone else (another tab) finished it first: return what is stored.
  return updated ?? (await SubmissionModel.findById(s._id).lean<Submission>())!;
}

/** Tells parents about an instant result, or the teacher about work to mark. */
async function afterSubmit(a: Assignment, s: Submission, auto: boolean) {
  const student = String(s.student);
  if (!s.publishedAt) rewardsChanged([student]);
  // A student who pressed "submit" sees the result on screen already.
  if (s.publishedAt) await resultsPublished(a, [student], { skipStudent: !auto });
  if (s.pending) {
    const u = await UserModel.findById(s.student).select('firstName lastName').lean<User>();
    await notify('submission_to_grade', [
      {
        userId: String(a.teacher),
        params: { title: a.title, studentName: u ? `${u.firstName} ${u.lastName}` : '' },
        link: `/app/assignments/${String(a._id)}/attempts/${String(s._id)}`,
      },
    ]);
  }
}

/** Submits attempts whose time is up. Returns the attempts as they are now. */
export async function settleExpired(a: Assignment, subs: Submission[], now = new Date()) {
  return Promise.all(
    subs.map((s) =>
      s.status === 'in_progress' && isClosed(a, s, now.getTime())
        ? finalizeAttempt(a, s, { auto: true, now })
        : s,
    ),
  );
}

/** Whether the student may see the right answers of a submitted attempt now. */
export function answersVisible(a: Assignment, s: Submission, now = new Date()) {
  if (s.status !== 'submitted') return false;
  if (a.showAnswers === 'after_submit') return true;
  if (a.showAnswers === 'after_due') return !a.dueAt || now > a.dueAt;
  return false;
}

/** The order a student sees the questions in. */
export function questionOrder(a: Assignment, s: Pick<Submission, '_id'>) {
  return a.shuffleQuestions ? seededShuffle(a.questions, String(s._id)) : a.questions;
}

/** Media ids used by questions, signed for display. */
export async function questionMedia(a: Assignment) {
  const ids = [...new Set(a.questions.map((q) => q.media).filter(Boolean))] as string[];
  if (!ids.length) return {};
  const media = await AssignmentMediaModel.find({
    _id: { $in: ids.map((i) => new Types.ObjectId(i)) },
    assignment: a._id,
  }).lean<AssignmentMedia[]>();
  return Object.fromEntries(media.map((m) => [String(m._id), publicAssignmentMedia(m)]));
}

/** Files in an attempt's answers, signed for display. */
export async function answerMedia(s: Submission) {
  const ids = Object.values(s.answers ?? {})
    .map((v) => ('media' in v ? v.media : undefined))
    .filter((v): v is string => typeof v === 'string' && /^[a-f\d]{24}$/i.test(v));
  if (!ids.length) return {};
  const media = await AssignmentMediaModel.find({
    _id: { $in: ids.map((i) => new Types.ObjectId(i)) },
    submission: s._id,
  }).lean<AssignmentMedia[]>();
  return Object.fromEntries(media.map((m) => [String(m._id), publicAssignmentMedia(m)]));
}

/** The teacher's recorded comment, signed for playing. */
export async function feedbackAudioOf(s: Submission) {
  if (!s.feedbackAudio) return undefined;
  const m = await AssignmentMediaModel.findOne({
    _id: s.feedbackAudio,
    submission: s._id,
  }).lean<AssignmentMedia>();
  return m ? publicAssignmentMedia(m) : undefined;
}

/**
 * An attempt for its student (or a parent): questions without right answers
 * while it is open; after submit, scores once published and right answers
 * when the settings allow.
 */
export async function studentAttemptView(a: Assignment, s: Submission, now = new Date()) {
  const showAnswers = answersVisible(a, s, now);
  const published = !!s.publishedAt;
  const questions = questionOrder(a, s).map((q) => ({
    ...studentQuestion(q, String(s._id)),
    media: q.media,
    ...(showAnswers ? { solution: q } : {}),
    ...(published && s.scores?.[q.id]
      ? { score: s.scores[q.id]!.manual ?? s.scores[q.id]!.auto }
      : {}),
  }));
  const [qMedia, aMedia] = await Promise.all([questionMedia(a), answerMedia(s)]);
  const end = attemptEnd(a, s);
  return {
    id: String(s._id),
    attempt: s.attempt,
    status: s.status,
    startedAt: s.startedAt,
    endsAt: s.status === 'in_progress' ? end : undefined,
    submittedAt: s.submittedAt ?? undefined,
    late: s.late,
    autoSubmitted: s.autoSubmitted,
    answers: s.answers ?? {},
    questions,
    media: { ...qMedia, ...aMedia },
    result: published
      ? {
          score: s.score,
          maxScore: a.maxScore,
          points: s.points,
          maxPoints: s.maxPoints,
          pending: s.pending,
          feedback: s.feedback ?? undefined,
          feedbackAudio: await feedbackAudioOf(s),
        }
      : undefined,
    answersShown: showAnswers,
  };
}

/** A short line per attempt, for lists. Scores only once published (unless for the teacher). */
export function attemptSummary(s: Submission, forTeacher: boolean) {
  const show = forTeacher || !!s.publishedAt;
  return {
    id: String(s._id),
    attempt: s.attempt,
    status: s.status,
    startedAt: s.startedAt,
    submittedAt: s.submittedAt ?? undefined,
    late: s.late,
    autoSubmitted: s.autoSubmitted,
    published: !!s.publishedAt,
    score: show ? s.score : undefined,
    pending: show ? s.pending : undefined,
  };
}

/** The attempt that counts: the best published score (the teacher sees the best of all). */
export function bestAttempt(subs: Submission[], forTeacher: boolean) {
  return subs
    .filter((s) => s.status === 'submitted' && (forTeacher || s.publishedAt))
    .sort((x, y) => (y.score ?? 0) - (x.score ?? 0))[0];
}

/** Live assignments for a student, with where they stand on each. */
export async function assignmentsForStudent(studentId: string | Types.ObjectId) {
  const classIds = await classesOf(studentId);
  const sid = new Types.ObjectId(String(studentId));
  const list = await AssignmentModel.find({
    $and: [liveAssignmentFilter(), { $or: [{ classes: { $in: classIds } }, { students: sid }] }],
  })
    .sort({ dueAt: 1, publishAt: -1 })
    .limit(300)
    .lean<Assignment[]>();
  const subs = await SubmissionModel.find({
    student: sid,
    assignment: { $in: list.map((a) => a._id) },
  })
    .select('-answers')
    .lean<Submission[]>();
  const byAssignment = new Map<string, Submission[]>();
  for (const s of subs) {
    const k = String(s.assignment);
    byAssignment.set(k, [...(byAssignment.get(k) ?? []), s]);
  }
  const teachers = await teacherNames(list);
  return list.map((a) => {
    const mine = byAssignment.get(String(a._id)) ?? [];
    const best = bestAttempt(mine, false);
    const open = mine.find((s) => s.status === 'in_progress');
    const used = mine.length;
    return {
      ...assignmentSummary(a),
      teacher: teachers.get(String(a.teacher)),
      mine: {
        attemptsUsed: used,
        inProgress: open ? String(open._id) : undefined,
        submitted: mine.some((s) => s.status === 'submitted'),
        awaitingResult: mine.some((s) => s.status === 'submitted' && !s.publishedAt),
        score: best?.score,
      },
    };
  });
}

// ---- Media ------------------------------------------------------------------------------------

const EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'audio/mpeg': 'mp3',
  'audio/ogg': 'ogg',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/webm': 'webm',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'application/pdf': 'pdf',
};

function safeName(name: string | undefined, mime: string): string {
  const base = (name ?? 'file')
    .normalize('NFKC')
    .replace(/\.[^.]*$/, '')
    .replace(/[^\p{L}\p{N} ._-]/gu, '')
    .trim()
    .slice(0, 80);
  return `${base || 'file'}.${EXT[mime] ?? 'bin'}`;
}

/** A signed URL (about two hours, aligned so browsers can cache it). */
export function assignmentMediaUrl(id: string | Types.ObjectId, now = Date.now()) {
  const halfHour = 30 * 60_000;
  const aligned = Math.floor(now / halfHour) * halfHour;
  return `/api/v1/media/${signUrlToken(`a${String(id)}`, 2 * 3600, aligned)}`;
}

export function publicAssignmentMedia(m: AssignmentMedia) {
  return {
    id: String(m._id),
    kind: m.kind as AssignmentMediaKind,
    mimeType: m.mimeType,
    size: m.size,
    name: m.originalName ?? undefined,
    url: assignmentMediaUrl(m._id),
  };
}

/** Stores one upload; its kind comes from the bytes and must be one of `kinds`. */
export async function storeAssignmentMedia(
  req: Request,
  a: Assignment,
  file: { buffer: Buffer; originalname?: string },
  kinds: readonly AssignmentMediaKind[],
  submission?: Types.ObjectId,
) {
  if (!file.buffer.length) throw new AppError('FILE_INVALID', 'Empty file');
  const detected = await fileTypeFromBuffer(file.buffer);
  const kind = detected
    ? kinds.find((k) => ASSIGNMENT_MEDIA_MIME[k].includes(detected.mime))
    : undefined;
  if (!detected || !kind) throw new AppError('FILE_INVALID', 'This kind of file is not accepted');
  if (file.buffer.length > ASSIGNMENT_MEDIA_MAX_BYTES[kind])
    throw new AppError(
      'PAYLOAD_TOO_LARGE',
      `This kind of file can be at most ${ASSIGNMENT_MEDIA_MAX_BYTES[kind] / 1024 / 1024} MB`,
    );
  const countFilter = submission
    ? { submission }
    : { assignment: a._id, submission: { $exists: false } };
  const limit = submission ? 50 : MAX_ASSIGNMENT_MEDIA;
  if ((await AssignmentMediaModel.countDocuments(countFilter)) >= limit)
    throw new AppError('CONFLICT', 'Too many files');
  const storageKey = await getStorage().put(file.buffer, detected.mime, 'assignment-media');
  const media = await AssignmentMediaModel.create({
    assignment: a._id,
    submission,
    uploadedBy: req.user!.id,
    kind,
    mimeType: detected.mime,
    size: file.buffer.length,
    originalName: safeName(file.originalname, detected.mime),
    storageKey,
    sha256: createHash('sha256').update(file.buffer).digest('hex'),
  });
  await audit(req, {
    action: 'assignment.media_uploaded',
    actorId: req.user!.id,
    targetType: 'assignment',
    targetId: String(a._id),
    meta: { kind, size: file.buffer.length, answer: !!submission },
  });
  return media.toObject() as AssignmentMedia;
}

/** Deletes an assignment with its attempts and files. */
export async function deleteAssignmentData(id: Types.ObjectId) {
  const media = await AssignmentMediaModel.find({ assignment: id }).lean<AssignmentMedia[]>();
  const storage = getStorage();
  for (const m of media) await storage.remove(m.storageKey);
  await Promise.all([
    AssignmentMediaModel.deleteMany({ assignment: id }),
    SubmissionModel.deleteMany({ assignment: id }),
  ]);
  await AssignmentModel.deleteOne({ _id: id });
}
