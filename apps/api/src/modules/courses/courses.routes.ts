import { Router, type Request } from 'express';
import multer from 'multer';
import { Types } from 'mongoose';
import { z } from 'zod';
import {
  MAX_CHAPTERS,
  MAX_LESSONS_PER_CHAPTER,
  MEDIA_MAX_BYTES,
  chapterSchema,
  createCourseSchema,
  createLessonSchema,
  listCoursesQuerySchema,
  objectIdSchema,
  outlineSchema,
  saveLessonSchema,
  updateCourseSchema,
  type CreateCourseInput,
  type LessonBlock,
  type OutlineInput,
  type SaveLessonInput,
  type UpdateCourseInput,
} from '@kc/shared';
import { AppError, notFound } from '../../lib/errors.js';
import { authenticate, requireRole } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { ClassModel, type Class } from '../../models/class.model.js';
import {
  CourseMediaModel,
  CourseModel,
  LessonModel,
  LessonProgressModel,
  type Course,
  type CourseMedia,
  type Lesson,
} from '../../models/course.model.js';
import { AssignmentModel, type Assignment } from '../../models/assignment.model.js';
import { ParentLinkModel } from '../../models/parentLink.model.js';
import { assignmentSummary, assignmentsForStudent } from '../../services/assignments.service.js';
import { announceLiveContent } from '../../services/notifications.service.js';
import { assertSubjects } from '../../services/reference.service.js';
import { audit } from '../../services/audit.service.js';
import { rewardsChanged } from '../../services/rewards.service.js';
import {
  assertOwnClasses,
  courseSummary,
  coursesForStudent,
  deleteCourseData,
  lessonIds,
  loadCourse,
  progressFor,
  publicMedia,
  storeMedia,
  teacherNames,
  type CourseAccess,
} from '../../services/courses.service.js';
import { clearCover, imageUpload, replaceCover } from '../../services/images.service.js';

const idParams = z.object({ id: objectIdSchema });
const chapterParams = z.object({ id: objectIdSchema, chapterId: objectIdSchema });
const lessonParams = z.object({ id: objectIdSchema, lessonId: objectIdSchema });

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: Math.max(...Object.values(MEDIA_MAX_BYTES)), files: 1, fields: 2, parts: 3 },
});

const owner = (req: Request, id: string) => loadCourse(req, id, ['owner']).then((r) => r.course);
const READERS: CourseAccess[] = ['owner', 'school', 'student', 'parent'];

/** The course with its outline and class names, as the course page shows it. */
async function courseDetail(course: Course, access: CourseAccess, studentId?: string) {
  // Independent reads run together: this page is opened often during lessons.
  const [lessons, classes, teachers, doneList, progress, assignments] = await Promise.all([
    LessonModel.find({ course: course._id }).select('title blocks').lean<Lesson[]>(),
    ClassModel.find({ _id: { $in: course.classes } })
      .select('name archived')
      .lean<Class[]>(),
    teacherNames([course]),
    studentId
      ? LessonProgressModel.find({ student: studentId, course: course._id }).select('lesson').lean()
      : undefined,
    studentId ? progressFor(studentId, [course]) : undefined,
    studentId
      ? assignmentsForStudent(studentId).then((all) =>
          all.filter((a) => a.courseId === String(course._id)),
        )
      : access === 'owner' || access === 'school'
        ? AssignmentModel.find({ course: course._id })
            .sort({ createdAt: 1 })
            .limit(100)
            .lean<Assignment[]>()
            .then((list) => list.map(assignmentSummary))
        : [],
  ]);
  const info = new Map(lessons.map((l) => [String(l._id), l]));
  const done = doneList ? new Set(doneList.map((p) => String(p.lesson))) : undefined;
  return {
    ...courseSummary(course),
    access,
    teacher: teachers.get(String(course.teacher)),
    classes: classes.map((c) => ({ id: String(c._id), name: c.name, archived: c.archived })),
    chapters: course.chapters.map((ch) => ({
      id: String(ch._id),
      title: ch.title,
      lessons: ch.lessons
        .map(String)
        .filter((l) => info.has(l))
        .map((l) => ({
          id: l,
          title: info.get(l)!.title,
          blockCount: info.get(l)!.blocks.length,
          done: done ? done.has(l) : undefined,
        })),
    })),
    progress: progress?.get(String(course._id)),
    assignments,
  };
}

/** A parent reading a course on behalf of a linked child in one of its classes. */
async function childFor(req: Request, child?: string) {
  if (!child) return undefined;
  const linked = await ParentLinkModel.exists({ parent: req.user!.id, student: { $eq: child } });
  return linked ? child : undefined;
}

export const coursesRouter = Router();
coursesRouter.use(authenticate);

coursesRouter.get('/', validate({ query: listCoursesQuerySchema }), async (req, res) => {
  const q = req.valid.query as z.infer<typeof listCoursesQuerySchema>;
  const u = req.user!;
  if (u.role === 'student') {
    res.json({ items: await coursesForStudent(u.id) });
    return;
  }
  if (u.role === 'parent') {
    if (!q.child) throw new AppError('VALIDATION_FAILED', 'child is required');
    if (!(await ParentLinkModel.exists({ parent: u.id, student: { $eq: q.child } })))
      throw notFound('Child');
    res.json({ items: await coursesForStudent(q.child) });
    return;
  }
  const filter: Record<string, unknown> = {};
  if (u.role === 'teacher') filter.teacher = u.id;
  else if (u.role === 'director') filter.school = u.schoolId;
  else if (u.role !== 'admin') {
    res.json({ items: [] });
    return;
  }
  if (q.classId) filter.classes = new Types.ObjectId(q.classId);
  const courses = await CourseModel.find(filter)
    .sort({ updatedAt: -1 })
    .limit(200)
    .lean<Course[]>();
  const teachers = await teacherNames(courses);
  res.json({
    items: courses.map((c) => ({ ...courseSummary(c), teacher: teachers.get(String(c.teacher)) })),
  });
});

coursesRouter.post(
  '/',
  requireRole('teacher'),
  validate({ body: createCourseSchema }),
  async (req, res) => {
    const input = req.valid.body as CreateCourseInput;
    await assertSubjects([input.subject], true);
    const classes = await assertOwnClasses(req, input.classes);
    const course = await CourseModel.create({
      teacher: req.user!.id,
      school: req.user!.schoolId,
      title: String(input.title),
      description: input.description ? String(input.description) : undefined,
      subject: String(input.subject),
      grade: input.grade,
      classes: classes.map((c) => c._id),
      status: 'draft',
      chapters: [],
    });
    await audit(req, {
      action: 'course.created',
      actorId: req.user!.id,
      targetType: 'course',
      targetId: String(course._id),
    });
    const created = course.toObject() as Course;
    res.status(201).json({ course: await courseDetail(created, 'owner') });
  },
);

coursesRouter.get(
  '/:id',
  validate({ params: idParams, query: z.object({ child: objectIdSchema.optional() }) }),
  async (req, res) => {
    const { id } = req.valid.params as { id: string };
    const { child } = req.valid.query as { child?: string };
    const { course, access } = await loadCourse(req, id, READERS);
    const viewer =
      access === 'student'
        ? req.user!.id
        : access === 'parent'
          ? await childFor(req, child)
          : undefined;
    res.json({ course: await courseDetail(course, access, viewer) });
  },
);

coursesRouter.patch(
  '/:id',
  validate({ params: idParams, body: updateCourseSchema }),
  async (req, res) => {
    const { id } = req.valid.params as { id: string };
    const input = req.valid.body as UpdateCourseInput;
    const course = await owner(req, id);
    if (input.subject && input.subject !== course.subject)
      await assertSubjects([input.subject], true);
    const set: Record<string, unknown> = {};
    const unset: Record<string, 1> = {};
    if (input.title !== undefined) set.title = String(input.title);
    if (input.description !== undefined) set.description = String(input.description);
    if (input.subject !== undefined) set.subject = String(input.subject);
    if (input.grade !== undefined) set.grade = Number(input.grade);
    if (input.classes !== undefined)
      set.classes = (await assertOwnClasses(req, input.classes)).map((c) => c._id);
    if (input.status !== undefined)
      set.status = input.status === 'published' ? 'published' : 'draft';
    if (input.publishAt === null) unset.publishAt = 1;
    else if (input.publishAt !== undefined) set.publishAt = new Date(input.publishAt);
    const publishing = set.status === 'published' && course.status !== 'published';
    if (publishing && !course.publishedAt) set.publishedAt = new Date();
    if (publishing && !lessonIds(course).length)
      throw new AppError('CONFLICT', 'Add at least one lesson before publishing');
    const updated = await CourseModel.findOneAndUpdate(
      { _id: course._id },
      { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) },
      { returnDocument: 'after', runValidators: true },
    ).lean<Course>();
    await audit(req, {
      action: publishing ? 'course.published' : 'course.updated',
      actorId: req.user!.id,
      targetType: 'course',
      targetId: id,
      meta: { fields: Object.keys({ ...set, ...unset }) },
    });
    if (updated!.status === 'published') await announceLiveContent(new Date(), updated!._id);
    res.json({ course: await courseDetail(updated!, 'owner') });
  },
);

coursesRouter.delete('/:id', validate({ params: idParams }), async (req, res) => {
  const { id } = req.valid.params as { id: string };
  const course = await owner(req, id);
  await deleteCourseData(course._id);
  await audit(req, {
    action: 'course.deleted',
    actorId: req.user!.id,
    targetType: 'course',
    targetId: id,
    meta: { title: course.title },
  });
  res.status(204).end();
});

coursesRouter.put('/:id/cover', imageUpload, validate({ params: idParams }), async (req, res) => {
  const { id } = req.valid.params as { id: string };
  const course = await owner(req, id);
  res.json({ coverUrl: await replaceCover('course', course._id, req.file, req.user!.id) });
});

coursesRouter.delete('/:id/cover', validate({ params: idParams }), async (req, res) => {
  const { id } = req.valid.params as { id: string };
  const course = await owner(req, id);
  await clearCover('course', course._id);
  res.status(204).end();
});

// ---- Outline -------------------------------------------------------------------------

coursesRouter.post(
  '/:id/chapters',
  validate({ params: idParams, body: chapterSchema }),
  async (req, res) => {
    const { id } = req.valid.params as { id: string };
    const { title } = req.valid.body as { title: string };
    const course = await owner(req, id);
    if (course.chapters.length >= MAX_CHAPTERS)
      throw new AppError('CONFLICT', `A course has at most ${MAX_CHAPTERS} chapters`);
    const chapterId = new Types.ObjectId();
    const updated = await CourseModel.findOneAndUpdate(
      { _id: course._id },
      { $push: { chapters: { _id: chapterId, title: String(title), lessons: [] } } },
      { returnDocument: 'after' },
    ).lean<Course>();
    res
      .status(201)
      .json({ chapterId: String(chapterId), course: await courseDetail(updated!, 'owner') });
  },
);

coursesRouter.patch(
  '/:id/chapters/:chapterId',
  validate({ params: chapterParams, body: chapterSchema }),
  async (req, res) => {
    const { id, chapterId } = req.valid.params as { id: string; chapterId: string };
    const { title } = req.valid.body as { title: string };
    const course = await owner(req, id);
    const r = await CourseModel.updateOne(
      { _id: course._id, 'chapters._id': new Types.ObjectId(chapterId) },
      { $set: { 'chapters.$.title': String(title) } },
    );
    if (!r.matchedCount) throw notFound('Chapter');
    res.json({
      course: await courseDetail((await CourseModel.findById(course._id).lean<Course>())!, 'owner'),
    });
  },
);

coursesRouter.delete(
  '/:id/chapters/:chapterId',
  validate({ params: chapterParams }),
  async (req, res) => {
    const { id, chapterId } = req.valid.params as { id: string; chapterId: string };
    const course = await owner(req, id);
    const chapter = course.chapters.find((c) => String(c._id) === chapterId);
    if (!chapter) throw notFound('Chapter');
    await Promise.all([
      LessonModel.deleteMany({ course: course._id, _id: { $in: chapter.lessons } }),
      LessonProgressModel.deleteMany({ course: course._id, lesson: { $in: chapter.lessons } }),
    ]);
    const updated = await CourseModel.findOneAndUpdate(
      { _id: course._id },
      { $pull: { chapters: { _id: chapter._id } } },
      { returnDocument: 'after' },
    ).lean<Course>();
    res.json({ course: await courseDetail(updated!, 'owner') });
  },
);

/** Reorders chapters and lessons, and moves lessons between chapters. Nothing is added or lost. */
coursesRouter.put(
  '/:id/outline',
  validate({ params: idParams, body: outlineSchema }),
  async (req, res) => {
    const { id } = req.valid.params as { id: string };
    const { chapters } = req.valid.body as OutlineInput;
    const course = await owner(req, id);
    const current = new Map(course.chapters.map((c) => [String(c._id), c]));
    const sentChapters = chapters.map((c) => c.id);
    const sentLessons = chapters.flatMap((c) => c.lessons);
    const have = lessonIds(course);
    const sameSet = (a: string[], b: string[]) =>
      a.length === b.length && new Set(a).size === a.length && b.every((x) => a.includes(x));
    if (!sameSet(sentChapters, [...current.keys()]) || !sameSet(sentLessons, have))
      throw new AppError('CONFLICT', 'The outline changed; reload and try again');
    const next = chapters.map((c) => ({
      _id: current.get(c.id)!._id,
      title: current.get(c.id)!.title,
      lessons: c.lessons.map((l) => new Types.ObjectId(l)),
    }));
    const updated = await CourseModel.findOneAndUpdate(
      { _id: course._id },
      { $set: { chapters: next } },
      { returnDocument: 'after' },
    ).lean<Course>();
    res.json({ course: await courseDetail(updated!, 'owner') });
  },
);

// ---- Lessons -------------------------------------------------------------------------

coursesRouter.post(
  '/:id/lessons',
  validate({ params: idParams, body: createLessonSchema }),
  async (req, res) => {
    const { id } = req.valid.params as { id: string };
    const { chapterId, title } = req.valid.body as { chapterId: string; title: string };
    const course = await owner(req, id);
    const chapter = course.chapters.find((c) => String(c._id) === chapterId);
    if (!chapter) throw notFound('Chapter');
    if (chapter.lessons.length >= MAX_LESSONS_PER_CHAPTER)
      throw new AppError('CONFLICT', `A chapter has at most ${MAX_LESSONS_PER_CHAPTER} lessons`);
    const lesson = await LessonModel.create({
      course: course._id,
      title: String(title),
      blocks: [],
    });
    await CourseModel.updateOne(
      { _id: course._id, 'chapters._id': chapter._id },
      { $push: { 'chapters.$.lessons': lesson._id } },
    );
    res.status(201).json({ lesson: { id: String(lesson._id), title: lesson.title, blocks: [] } });
  },
);

/** Blocks as stored and as sent: media blocks carry a short-lived URL to the file. */
function toBlocks(blocks: Lesson['blocks'], media: Map<string, CourseMedia>) {
  return blocks.flatMap((b): Record<string, unknown>[] => {
    if (b.type === 'image' || b.type === 'video' || b.type === 'file') {
      const m = b.media ? media.get(String(b.media)) : undefined;
      if (!m) return [];
      return [
        {
          type: b.type,
          media: publicMedia(m),
          caption: b.caption ?? undefined,
          label: b.label ?? undefined,
        },
      ];
    }
    if (b.type === 'youtube') return [{ type: b.type, videoId: b.videoId }];
    if (b.type === 'link') return [{ type: b.type, url: b.url, label: b.label ?? undefined }];
    return [{ type: b.type, text: b.text }];
  });
}

coursesRouter.get(
  '/:id/lessons/:lessonId',
  validate({ params: lessonParams }),
  async (req, res) => {
    const { id, lessonId } = req.valid.params as { id: string; lessonId: string };
    const { course, access } = await loadCourse(req, id, READERS);
    const order = lessonIds(course);
    const at = order.indexOf(lessonId);
    if (at < 0) throw notFound('Lesson');
    const lesson = await LessonModel.findOne({
      _id: new Types.ObjectId(lessonId),
      course: course._id,
    }).lean<Lesson>();
    if (!lesson) throw notFound('Lesson');
    const mediaIds = lesson.blocks.flatMap((b) => (b.media ? [b.media] : []));
    const media = await CourseMediaModel.find({ _id: { $in: mediaIds }, course: course._id }).lean<
      CourseMedia[]
    >();
    const titles = new Map(
      (
        await LessonModel.find({ _id: { $in: [order[at - 1], order[at + 1]].filter(Boolean) } })
          .select('title')
          .lean<Lesson[]>()
      ).map((l) => [String(l._id), l.title]),
    );
    const near = (lid?: string) => (lid ? { id: lid, title: titles.get(lid) ?? '' } : undefined);
    const done =
      access === 'student'
        ? Boolean(await LessonProgressModel.exists({ student: req.user!.id, lesson: lesson._id }))
        : undefined;
    const chapter = course.chapters.find((c) => c.lessons.map(String).includes(lessonId));
    res.json({
      lesson: {
        id: lessonId,
        title: lesson.title,
        chapter: chapter ? { id: String(chapter._id), title: chapter.title } : undefined,
        blocks: toBlocks(lesson.blocks, new Map(media.map((m) => [String(m._id), m]))),
        updatedAt: lesson.updatedAt,
        done,
        previous: near(order[at - 1]),
        next: near(order[at + 1]),
        position: at + 1,
        total: order.length,
      },
      course: { id, title: course.title, subject: course.subject, access },
    });
  },
);

/** Rebuilds blocks field by field; media must be this course's files of the right kind. */
async function cleanBlocks(course: Course, blocks: LessonBlock[]) {
  const wanted = blocks.flatMap((b) => ('media' in b ? [b.media] : []));
  const media = await CourseMediaModel.find({
    _id: { $in: wanted.map((m) => new Types.ObjectId(m)) },
    course: course._id,
  }).lean<CourseMedia[]>();
  const kind = new Map(media.map((m) => [String(m._id), m.kind]));
  return blocks.map((b) => {
    switch (b.type) {
      case 'heading':
      case 'text':
        return { type: b.type, text: String(b.text) };
      case 'image':
      case 'video':
      case 'file':
        if (kind.get(b.media) !== b.type)
          throw new AppError('VALIDATION_FAILED', 'Unknown file', [
            { path: 'blocks', message: 'Upload the file to this course first' },
          ]);
        return {
          type: b.type,
          media: new Types.ObjectId(b.media),
          ...(b.type === 'image' && b.caption ? { caption: String(b.caption) } : {}),
          ...(b.type === 'file' && b.label ? { label: String(b.label) } : {}),
        };
      case 'youtube':
        return { type: b.type, videoId: String(b.videoId) };
      case 'link':
        return {
          type: b.type,
          url: String(b.url),
          ...(b.label ? { label: String(b.label) } : {}),
        };
    }
  });
}

coursesRouter.put(
  '/:id/lessons/:lessonId',
  validate({ params: lessonParams, body: saveLessonSchema }),
  async (req, res) => {
    const { id, lessonId } = req.valid.params as { id: string; lessonId: string };
    const input = req.valid.body as SaveLessonInput;
    const course = await owner(req, id);
    if (!lessonIds(course).includes(lessonId)) throw notFound('Lesson');
    const blocks = await cleanBlocks(course, input.blocks);
    const lesson = await LessonModel.findOneAndUpdate(
      { _id: new Types.ObjectId(lessonId), course: course._id },
      { $set: { title: String(input.title), blocks } },
      { returnDocument: 'after' },
    ).lean<Lesson>();
    if (!lesson) throw notFound('Lesson');
    await CourseModel.updateOne({ _id: course._id }, { $set: { updatedAt: new Date() } });
    res.json({ lesson: { id: lessonId, title: lesson.title, updatedAt: lesson.updatedAt } });
  },
);

coursesRouter.delete(
  '/:id/lessons/:lessonId',
  validate({ params: lessonParams }),
  async (req, res) => {
    const { id, lessonId } = req.valid.params as { id: string; lessonId: string };
    const course = await owner(req, id);
    if (!lessonIds(course).includes(lessonId)) throw notFound('Lesson');
    const oid = new Types.ObjectId(lessonId);
    await Promise.all([
      LessonModel.deleteOne({ _id: oid, course: course._id }),
      LessonProgressModel.deleteMany({ lesson: oid, course: course._id }),
      CourseModel.updateOne({ _id: course._id }, { $pull: { 'chapters.$[].lessons': oid } }),
    ]);
    res.status(204).end();
  },
);

// ---- Progress ------------------------------------------------------------------------

async function studentLesson(req: Request) {
  const { id, lessonId } = req.valid.params as { id: string; lessonId: string };
  const { course } = await loadCourse(req, id, ['student']);
  if (!lessonIds(course).includes(lessonId)) throw notFound('Lesson');
  return { course, lesson: new Types.ObjectId(lessonId) };
}

async function progressOf(req: Request, course: Course) {
  return (await progressFor(req.user!.id, [course])).get(String(course._id));
}

coursesRouter.post(
  '/:id/lessons/:lessonId/done',
  validate({ params: lessonParams }),
  async (req, res) => {
    const { course, lesson } = await studentLesson(req);
    await LessonProgressModel.updateOne(
      { student: req.user!.id, lesson },
      { $setOnInsert: { course: course._id, completedAt: new Date() } },
      { upsert: true },
    );
    rewardsChanged([req.user!.id]);
    res.json({ done: true, progress: await progressOf(req, course) });
  },
);

coursesRouter.delete(
  '/:id/lessons/:lessonId/done',
  validate({ params: lessonParams }),
  async (req, res) => {
    const { course, lesson } = await studentLesson(req);
    await LessonProgressModel.deleteOne({ student: req.user!.id, lesson });
    res.json({ done: false, progress: await progressOf(req, course) });
  },
);

// ---- Media ---------------------------------------------------------------------------

coursesRouter.post(
  '/:id/media',
  validate({ params: idParams }),
  upload.single('file'),
  async (req, res) => {
    const { id } = req.valid.params as { id: string };
    const course = await owner(req, id);
    if (!req.file) throw new AppError('VALIDATION_FAILED', 'No file');
    const media = await storeMedia(req, course, req.file);
    res.status(201).json({ media: publicMedia(media) });
  },
);
