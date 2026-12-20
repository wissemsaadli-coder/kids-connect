import { createHash } from 'node:crypto';
import type { Request } from 'express';
import { fileTypeFromBuffer } from 'file-type';
import { Types } from 'mongoose';
import { MEDIA_MAX_BYTES, mediaKindOf, type MediaKind } from '@kc/shared';
import { signUrlToken } from '../lib/crypto.js';
import { AppError, notFound } from '../lib/errors.js';
import { getStorage } from '../lib/storage.js';
import { ClassMemberModel, ClassModel, type Class } from '../models/class.model.js';
import {
  CourseMediaModel,
  CourseModel,
  LessonModel,
  LessonProgressModel,
  isLive,
  type Course,
  type CourseMedia,
  type Lesson,
} from '../models/course.model.js';
import { ParentLinkModel } from '../models/parentLink.model.js';
import { UserModel, type User } from '../models/user.model.js';
import { AssignmentModel, SubmissionModel } from '../models/assignment.model.js';
import { liveAssignmentFilter } from './assignments.service.js';
import { audit } from './audit.service.js';
import { imageUrl, removeImage } from './images.service.js';

/** How a caller reaches a course. Everyone else gets 404. */
export type CourseAccess = 'owner' | 'school' | 'student' | 'parent';

/** At most this many uploads per course. */
export const MAX_MEDIA_PER_COURSE = 300;

/** Filter for courses students may see now. */
export function liveFilter(now = new Date()) {
  return {
    status: 'published' as const,
    $or: [{ publishAt: null }, { publishAt: { $lte: now } }],
  };
}

async function classesOf(studentId: string | Types.ObjectId) {
  return ClassMemberModel.find({ student: studentId }).distinct('class');
}

/**
 * Loads a course the caller may see. Students see live courses of their
 * classes; parents see the same for a linked child; directors read their
 * school's courses; the owning teacher and admins see everything.
 */
export async function loadCourse(req: Request, id: string, allowed: CourseAccess[]) {
  const course = await CourseModel.findOne({ _id: { $eq: id } }).lean<Course>();
  if (!course) throw notFound('Course');
  const u = req.user!;
  let access: CourseAccess | undefined;
  if (u.role === 'admin' || (u.role === 'teacher' && String(course.teacher) === u.id))
    access = 'owner';
  else if (u.role === 'director' && course.school && String(course.school) === u.schoolId)
    access = 'school';
  else if (u.role === 'student' && isLive(course)) {
    if (await ClassMemberModel.exists({ class: { $in: course.classes }, student: u.id }))
      access = 'student';
  } else if (u.role === 'parent' && isLive(course)) {
    const children = await ParentLinkModel.find({ parent: u.id }).distinct('student');
    if (
      children.length &&
      (await ClassMemberModel.exists({
        class: { $in: course.classes },
        student: { $in: children },
      }))
    )
      access = 'parent';
  }
  if (!access || !allowed.includes(access)) throw notFound('Course');
  return { course, access };
}

/** The teacher's own active classes (any class for admins), or a validation error. */
export async function assertOwnClasses(req: Request, ids: string[]): Promise<Class[]> {
  const unique = [...new Set(ids)];
  const filter: Record<string, unknown> = {
    _id: { $in: unique.map((i) => new Types.ObjectId(i)) },
    archived: false,
  };
  if (req.user!.role !== 'admin') filter.teacher = req.user!.id;
  const classes = await ClassModel.find(filter).lean<Class[]>();
  if (classes.length !== unique.length)
    throw new AppError('VALIDATION_FAILED', 'Unknown class', [
      { path: 'classes', message: 'Pick your own active classes' },
    ]);
  return classes;
}

export function lessonIds(course: Course): string[] {
  return course.chapters.flatMap((ch) => ch.lessons.map(String));
}

/** Lessons done per course for one student, counting only lessons still in the course. */
export async function progressFor(studentId: string | Types.ObjectId, courses: Course[]) {
  const [done, work] = await Promise.all([
    LessonProgressModel.find({
      student: studentId,
      course: { $in: courses.map((c) => c._id) },
    })
      .select('course lesson')
      .lean(),
    assignmentProgress(
      studentId,
      courses.map((c) => c._id),
    ),
  ]);
  const doneSet = new Set(done.map((p) => `${String(p.course)}:${String(p.lesson)}`));
  return new Map(
    courses.map((c) => {
      const ids = lessonIds(c);
      const n = ids.filter((l) => doneSet.has(`${String(c._id)}:${l}`)).length;
      const w = work.get(String(c._id)) ?? { done: 0, total: 0 };
      return [String(c._id), { done: n + w.done, total: ids.length + w.total }];
    }),
  );
}

/**
 * Live assignments of each course meant for the student, and how many of
 * them the student has submitted. They count in course progress like lessons.
 */
export async function assignmentProgress(
  studentId: string | Types.ObjectId,
  courseIds: Types.ObjectId[],
) {
  const out = new Map<string, { done: number; total: number }>();
  if (!courseIds.length) return out;
  const sid = new Types.ObjectId(String(studentId));
  const classIds = await classesOf(sid);
  const list = await AssignmentModel.find({
    $and: [
      liveAssignmentFilter(),
      { course: { $in: courseIds } },
      { $or: [{ classes: { $in: classIds } }, { students: sid }] },
    ],
  })
    .select('course')
    .lean<{ _id: Types.ObjectId; course: Types.ObjectId }[]>();
  const submitted = new Set(
    (
      await SubmissionModel.find({
        student: sid,
        status: 'submitted',
        assignment: { $in: list.map((a) => a._id) },
      }).distinct('assignment')
    ).map(String),
  );
  for (const a of list) {
    const k = String(a.course);
    const cur = out.get(k) ?? { done: 0, total: 0 };
    cur.total++;
    if (submitted.has(String(a._id))) cur.done++;
    out.set(k, cur);
  }
  return out;
}

export async function teacherNames(courses: Pick<Course, 'teacher'>[]) {
  const users = await UserModel.find({ _id: { $in: courses.map((c) => c.teacher) } })
    .select('firstName lastName')
    .lean<User[]>();
  return new Map(
    users.map((t) => [String(t._id), { firstName: t.firstName, lastName: t.lastName }]),
  );
}

/** Live courses of a student's classes, newest first, with progress. */
export async function coursesForStudent(studentId: string | Types.ObjectId) {
  const classIds = await classesOf(studentId);
  if (!classIds.length) return [];
  const courses = await CourseModel.find({ classes: { $in: classIds }, ...liveFilter() })
    .sort({ publishAt: -1, publishedAt: -1 })
    .limit(200)
    .lean<Course[]>();
  const [progress, teachers] = await Promise.all([
    progressFor(studentId, courses),
    teacherNames(courses),
  ]);
  return courses.map((c) => ({
    ...courseSummary(c),
    teacher: teachers.get(String(c.teacher)),
    progress: progress.get(String(c._id)),
  }));
}

export function courseSummary(c: Course) {
  return {
    id: String(c._id),
    title: c.title,
    description: c.description ?? undefined,
    subject: c.subject,
    grade: c.grade,
    classIds: c.classes.map(String),
    status: c.status,
    publishAt: c.publishAt ?? undefined,
    live: isLive(c),
    lessonCount: lessonIds(c).length,
    coverUrl: imageUrl(c.cover),
    chapterCount: c.chapters.length,
    updatedAt: c.updatedAt,
  };
}

// ---- Media ----------------------------------------------------------------------------

const EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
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

/** A URL that loads the file for about two hours, aligned so browsers can cache it. */
export function mediaUrl(id: string | Types.ObjectId, now = Date.now()) {
  const halfHour = 30 * 60_000;
  const aligned = Math.floor(now / halfHour) * halfHour;
  return `/api/v1/media/${signUrlToken(String(id), 2 * 3600, aligned)}`;
}

export function publicMedia(m: CourseMedia) {
  return {
    id: String(m._id),
    kind: m.kind as MediaKind,
    mimeType: m.mimeType,
    size: m.size,
    name: m.originalName ?? undefined,
    url: mediaUrl(m._id),
  };
}

/** Stores one upload. The type comes from the file's bytes, never from its name. */
export async function storeMedia(
  req: Request,
  course: Course,
  file: { buffer: Buffer; originalname?: string },
) {
  if (!file.buffer.length) throw new AppError('FILE_INVALID', 'Empty file');
  const detected = await fileTypeFromBuffer(file.buffer);
  const kind = detected ? mediaKindOf(detected.mime) : undefined;
  if (!detected || !kind)
    throw new AppError('FILE_INVALID', 'Only JPEG, PNG, WebP, MP4, WebM or PDF files are accepted');
  if (file.buffer.length > MEDIA_MAX_BYTES[kind])
    throw new AppError(
      'PAYLOAD_TOO_LARGE',
      `This kind of file can be at most ${MEDIA_MAX_BYTES[kind] / 1024 / 1024} MB`,
    );
  if ((await CourseMediaModel.countDocuments({ course: course._id })) >= MAX_MEDIA_PER_COURSE)
    throw new AppError('CONFLICT', 'This course has too many files');
  const storageKey = await getStorage().put(file.buffer, detected.mime, 'course-media');
  const media = await CourseMediaModel.create({
    course: course._id,
    uploadedBy: req.user!.id,
    kind,
    mimeType: detected.mime,
    size: file.buffer.length,
    originalName: safeName(file.originalname, detected.mime),
    storageKey,
    sha256: createHash('sha256').update(file.buffer).digest('hex'),
  });
  await audit(req, {
    action: 'course.media_uploaded',
    actorId: req.user!.id,
    targetType: 'course',
    targetId: String(course._id),
    meta: { kind, size: file.buffer.length },
  });
  return media.toObject() as CourseMedia;
}

/** Deletes a course with its lessons, progress and files. */
export async function deleteCourseData(courseId: Types.ObjectId) {
  const media = await CourseMediaModel.find({ course: courseId }).lean<CourseMedia[]>();
  const storage = getStorage();
  for (const m of media) await storage.remove(m.storageKey);
  await Promise.all([
    CourseMediaModel.deleteMany({ course: courseId }),
    LessonModel.deleteMany({ course: courseId }),
    LessonProgressModel.deleteMany({ course: courseId }),
  ]);
  const removed = await CourseModel.findOneAndDelete({ _id: courseId })
    .select('cover')
    .lean<Course>();
  await removeImage(removed?.cover);
}

export type { Lesson };
