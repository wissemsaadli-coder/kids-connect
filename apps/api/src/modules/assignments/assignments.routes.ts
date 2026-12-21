import { Router, type Request } from 'express';
import multer from 'multer';
import { Types } from 'mongoose';
import { z } from 'zod';
import {
  ANSWER_MEDIA_KINDS,
  ASSIGNMENT_MEDIA_MAX_BYTES,
  KIND_DEFAULTS,
  PROMPT_MEDIA_KINDS,
  createAssignmentSchema,
  gradeSubmissionSchema,
  listAssignmentsQuerySchema,
  objectIdSchema,
  saveAnswersSchema,
  saveQuestionsSchema,
  totalScore,
  updateAssignmentSchema,
  type Answer,
  type CreateAssignmentInput,
  type GradeSubmissionInput,
  type Question,
  type QuestionScore,
  type SaveAnswersInput,
  type SaveQuestionsInput,
  type UpdateAssignmentInput,
} from '@kc/shared';
import { AppError, notFound } from '../../lib/errors.js';
import { getStorage } from '../../lib/storage.js';
import { authenticate, requireRole } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import {
  AssignmentMediaModel,
  AssignmentModel,
  SubmissionModel,
  type Assignment,
  type AssignmentMedia,
  type Submission,
} from '../../models/assignment.model.js';
import { ClassModel, type Class } from '../../models/class.model.js';
import { CourseModel } from '../../models/course.model.js';
import { ParentLinkModel } from '../../models/parentLink.model.js';
import { UserModel, type User } from '../../models/user.model.js';
import { announceLiveContent, resultsPublished } from '../../services/notifications.service.js';
import { getSettings } from '../../services/settings.service.js';
import { assertSubjects } from '../../services/reference.service.js';
import { audit } from '../../services/audit.service.js';
import {
  answerMedia,
  assertTargets,
  assignmentSummary,
  assignmentsForStudent,
  attemptEnd,
  attemptSummary,
  bestAttempt,
  deleteAssignmentData,
  feedbackAudioOf,
  finalizeAttempt,
  loadAssignment,
  publicAssignmentMedia,
  questionMedia,
  scoreAttempt,
  settleExpired,
  storeAssignmentMedia,
  studentAttemptView,
  targetStudentIds,
  teacherNames,
  type AssignmentAccess,
} from '../../services/assignments.service.js';

const idParams = z.object({ id: objectIdSchema });
const attemptParams = z.object({ id: objectIdSchema, sid: objectIdSchema });
const childQuery = z.object({ child: objectIdSchema.optional() });

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: Math.max(...Object.values(ASSIGNMENT_MEDIA_MAX_BYTES)),
    files: 1,
    fields: 2,
    parts: 3,
  },
});

const READERS: AssignmentAccess[] = ['owner', 'school', 'student', 'parent'];
const owner = (req: Request, id: string) =>
  loadAssignment(req, id, ['owner']).then((r) => r.assignment);

/** Settings shown to everyone who can open the assignment. */
function settings(a: Assignment) {
  return {
    ...assignmentSummary(a),
    instructions: a.instructions ?? undefined,
    showAnswers: a.showAnswers,
    lateAllowed: a.lateAllowed,
    autoRelease: a.autoRelease,
    shuffleQuestions: a.shuffleQuestions,
  };
}

/** Everything the teacher's page needs: settings, questions with answers, files, targets. */
async function teacherDetail(a: Assignment, access: AssignmentAccess) {
  const [classes, students, media, teachers, submissions] = await Promise.all([
    ClassModel.find({ _id: { $in: a.classes } })
      .select('name archived')
      .lean<Class[]>(),
    UserModel.find({ _id: { $in: a.students } })
      .select('firstName lastName')
      .lean<User[]>(),
    questionMedia(a),
    teacherNames([a]),
    SubmissionModel.countDocuments({ assignment: a._id }),
  ]);
  return {
    ...settings(a),
    access,
    teacher: teachers.get(String(a.teacher)),
    questions: a.questions,
    media,
    classes: classes.map((c) => ({ id: String(c._id), name: c.name, archived: c.archived })),
    students: students.map((s) => ({
      id: String(s._id),
      firstName: s.firstName,
      lastName: s.lastName,
    })),
    /** Questions can no longer change once someone has started. */
    locked: submissions > 0,
    submissionCount: submissions,
  };
}

/** May this student start a new attempt now? */
function canStart(a: Assignment, mine: Submission[], now = new Date()) {
  if (mine.some((s) => s.status === 'in_progress')) return false;
  if (mine.length >= a.attempts) return false;
  if (a.dueAt && !a.lateAllowed && now > a.dueAt) return false;
  return a.questions.length > 0;
}

async function studentDetail(a: Assignment, access: AssignmentAccess, studentId: string) {
  const subs = await settleExpired(
    a,
    await SubmissionModel.find({ assignment: a._id, student: studentId })
      .sort({ attempt: 1 })
      .lean<Submission[]>(),
  );
  const teachers = await teacherNames([a]);
  const best = bestAttempt(subs, false);
  return {
    ...settings(a),
    access,
    teacher: teachers.get(String(a.teacher)),
    attemptsList: subs.map((s) => attemptSummary(s, false)),
    inProgress: subs.find((s) => s.status === 'in_progress')
      ? String(subs.find((s) => s.status === 'in_progress')!._id)
      : undefined,
    canStart: access === 'student' && canStart(a, subs),
    score: best?.score,
  };
}

export const assignmentsRouter = Router();
assignmentsRouter.use(authenticate);

assignmentsRouter.get('/', validate({ query: listAssignmentsQuerySchema }), async (req, res) => {
  const q = req.valid.query as z.infer<typeof listAssignmentsQuerySchema>;
  const u = req.user!;
  if (u.role === 'student') {
    res.json({ items: await assignmentsForStudent(u.id) });
    return;
  }
  if (u.role === 'parent') {
    if (!q.child) throw new AppError('VALIDATION_FAILED', 'child is required');
    if (!(await ParentLinkModel.exists({ parent: u.id, student: { $eq: q.child } })))
      throw notFound('Child');
    res.json({ items: await assignmentsForStudent(q.child) });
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
  if (q.courseId) filter.course = new Types.ObjectId(q.courseId);
  const list = await AssignmentModel.find(filter)
    .sort({ updatedAt: -1 })
    .limit(300)
    .lean<Assignment[]>();
  const [teachers, counts] = await Promise.all([
    teacherNames(list),
    SubmissionModel.aggregate<{ _id: Types.ObjectId; submitted: number; toGrade: number }>([
      { $match: { assignment: { $in: list.map((a) => a._id) }, status: 'submitted' } },
      {
        $group: {
          _id: '$assignment',
          submitted: { $sum: 1 },
          toGrade: { $sum: { $cond: [{ $gt: ['$pending', 0] }, 1, 0] } },
        },
      },
    ]),
  ]);
  const byId = new Map(counts.map((c) => [String(c._id), c]));
  res.json({
    items: list.map((a) => ({
      ...assignmentSummary(a),
      teacher: teachers.get(String(a.teacher)),
      submitted: byId.get(String(a._id))?.submitted ?? 0,
      toGrade: byId.get(String(a._id))?.toGrade ?? 0,
    })),
  });
});

async function assertOwnCourse(req: Request, courseId: string) {
  const filter: Record<string, unknown> = { _id: { $eq: courseId } };
  if (req.user!.role !== 'admin') filter.teacher = req.user!.id;
  const course = await CourseModel.findOne(filter).select('_id').lean();
  if (!course)
    throw new AppError('VALIDATION_FAILED', 'Unknown course', [
      { path: 'course', message: 'Pick one of your courses' },
    ]);
  return course._id;
}

assignmentsRouter.post(
  '/',
  requireRole('teacher'),
  validate({ body: createAssignmentSchema }),
  async (req, res) => {
    const input = req.valid.body as CreateAssignmentInput;
    await assertSubjects([input.subject], true);
    const { classes, students } = await assertTargets(req, input.classes, input.students);
    const course = input.course ? await assertOwnCourse(req, input.course) : undefined;
    const kind = KIND_DEFAULTS[input.kind] ? input.kind : 'exercise';
    const d = KIND_DEFAULTS[kind];
    const created = await AssignmentModel.create({
      teacher: req.user!.id,
      school: req.user!.schoolId,
      course,
      kind,
      title: String(input.title),
      instructions: input.instructions ? String(input.instructions) : undefined,
      subject: String(input.subject),
      grade: input.grade,
      classes: classes.map((c) => c._id),
      students,
      questions: [],
      status: 'draft',
      attempts: d.attempts,
      // The admin's default scale ("defaultMaxScore"); the teacher can change it.
      maxScore: (await getSettings()).defaultMaxScore,
      showAnswers: d.showAnswers,
      lateAllowed: d.lateAllowed,
      autoRelease: d.autoRelease,
      timeLimit: kind === 'quiz' ? 20 : kind === 'exam' ? 60 : undefined,
    });
    await audit(req, {
      action: 'assignment.created',
      actorId: req.user!.id,
      targetType: 'assignment',
      targetId: String(created._id),
      meta: { kind },
    });
    res
      .status(201)
      .json({ assignment: await teacherDetail(created.toObject() as Assignment, 'owner') });
  },
);

assignmentsRouter.get(
  '/:id',
  validate({ params: idParams, query: childQuery }),
  async (req, res) => {
    const { id } = req.valid.params as { id: string };
    const { child } = req.valid.query as { child?: string };
    const { assignment, access, student } = await loadAssignment(req, id, READERS, child);
    res.json({
      assignment:
        access === 'owner' || access === 'school'
          ? await teacherDetail(assignment, access)
          : await studentDetail(assignment, access, student!),
    });
  },
);

assignmentsRouter.patch(
  '/:id',
  validate({ params: idParams, body: updateAssignmentSchema }),
  async (req, res) => {
    const { id } = req.valid.params as { id: string };
    const input = req.valid.body as UpdateAssignmentInput;
    const a = await owner(req, id);
    if (input.subject && input.subject !== a.subject) await assertSubjects([input.subject], true);
    const set: Record<string, unknown> = {};
    const unset: Record<string, 1> = {};
    if (input.title !== undefined) set.title = String(input.title);
    if (input.instructions !== undefined) set.instructions = String(input.instructions);
    if (input.kind !== undefined) set.kind = String(input.kind);
    if (input.subject !== undefined) set.subject = String(input.subject);
    if (input.grade !== undefined) set.grade = Number(input.grade);
    if (input.classes !== undefined || input.students !== undefined) {
      const classes = input.classes ?? a.classes.map(String);
      const students = input.students ?? a.students.map(String);
      if (!classes.length && !students.length)
        throw new AppError('VALIDATION_FAILED', 'Pick at least one class or student');
      const t = await assertTargets(req, classes, students);
      set.classes = t.classes.map((c) => c._id);
      set.students = t.students;
    }
    if (input.course === null) unset.course = 1;
    else if (input.course !== undefined) set.course = await assertOwnCourse(req, input.course);
    for (const key of ['publishAt', 'dueAt'] as const) {
      if (input[key] === null) unset[key] = 1;
      else if (input[key] !== undefined) set[key] = new Date(input[key]);
    }
    if (input.timeLimit === null) unset.timeLimit = 1;
    else if (input.timeLimit !== undefined) set.timeLimit = Number(input.timeLimit);
    if (input.attempts !== undefined) set.attempts = Number(input.attempts);
    if (input.maxScore !== undefined) set.maxScore = Number(input.maxScore);
    if (input.showAnswers !== undefined) set.showAnswers = String(input.showAnswers);
    for (const key of ['lateAllowed', 'autoRelease', 'shuffleQuestions'] as const)
      if (input[key] !== undefined) set[key] = input[key] === true;
    if (input.status !== undefined)
      set.status = input.status === 'published' ? 'published' : 'draft';
    const publishing = set.status === 'published' && a.status !== 'published';
    if (publishing && !a.questions.length)
      throw new AppError('CONFLICT', 'Add at least one question before publishing');
    if (publishing && !a.publishedAt) set.publishedAt = new Date();
    const updated = await AssignmentModel.findOneAndUpdate(
      { _id: a._id },
      { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) },
      { returnDocument: 'after', runValidators: true },
    ).lean<Assignment>();
    await audit(req, {
      action: publishing ? 'assignment.published' : 'assignment.updated',
      actorId: req.user!.id,
      targetType: 'assignment',
      targetId: id,
      meta: { fields: Object.keys({ ...set, ...unset }) },
    });
    if (updated!.status === 'published') await announceLiveContent(new Date(), updated!._id);
    res.json({ assignment: await teacherDetail(updated!, 'owner') });
  },
);

assignmentsRouter.delete('/:id', validate({ params: idParams }), async (req, res) => {
  const { id } = req.valid.params as { id: string };
  const a = await owner(req, id);
  await deleteAssignmentData(a._id);
  await audit(req, {
    action: 'assignment.deleted',
    actorId: req.user!.id,
    targetType: 'assignment',
    targetId: id,
    meta: { title: a.title },
  });
  res.status(204).end();
});

/** Question files must be this assignment's prompt uploads, of the kind the question needs. */
async function checkQuestionMedia(a: Assignment, questions: Question[]) {
  const ids = [...new Set(questions.map((q) => q.media).filter(Boolean))] as string[];
  const media = ids.length
    ? await AssignmentMediaModel.find({
        _id: { $in: ids.map((i) => new Types.ObjectId(i)) },
        assignment: a._id,
        submission: { $exists: false },
      }).lean<AssignmentMedia[]>()
    : [];
  const kinds = new Map(media.map((m) => [String(m._id), m.kind]));
  const errors: { path: string; message: string }[] = [];
  questions.forEach((q, i) => {
    if (!q.media) return;
    const kind = kinds.get(q.media);
    const needs =
      q.type === 'image' || q.type === 'label' || q.type === 'hotspot'
        ? ['image']
        : q.type === 'dictation'
          ? ['audio']
          : (PROMPT_MEDIA_KINDS as readonly string[]);
    if (!kind || !needs.includes(kind))
      errors.push({ path: `questions.${i}.media`, message: 'Upload a matching file' });
  });
  if (errors.length) throw new AppError('VALIDATION_FAILED', 'Invalid file', errors);
}

assignmentsRouter.put(
  '/:id/questions',
  validate({ params: idParams, body: saveQuestionsSchema }),
  async (req, res) => {
    const { id } = req.valid.params as { id: string };
    const { questions } = req.valid.body as SaveQuestionsInput;
    const a = await owner(req, id);
    if (await SubmissionModel.exists({ assignment: a._id }))
      throw new AppError('CONFLICT', 'Students have started; questions can no longer change');
    await checkQuestionMedia(a, questions);
    const updated = await AssignmentModel.findOneAndUpdate(
      { _id: a._id },
      { $set: { questions } },
      { returnDocument: 'after' },
    ).lean<Assignment>();
    await audit(req, {
      action: 'assignment.updated',
      actorId: req.user!.id,
      targetType: 'assignment',
      targetId: id,
      meta: { fields: ['questions'], count: questions.length },
    });
    res.json({ assignment: await teacherDetail(updated!, 'owner') });
  },
);

assignmentsRouter.post(
  '/:id/media',
  validate({ params: idParams }),
  upload.single('file'),
  async (req, res) => {
    const { id } = req.valid.params as { id: string };
    const a = await owner(req, id);
    if (!req.file) throw new AppError('VALIDATION_FAILED', 'No file');
    const media = await storeAssignmentMedia(req, a, req.file, PROMPT_MEDIA_KINDS);
    res.status(201).json({ media: publicAssignmentMedia(media) });
  },
);

// ---- Student attempts ---------------------------------------------------------------------------

async function studentAssignment(req: Request) {
  const { id } = req.valid.params as { id: string };
  if (req.user!.role !== 'student') throw notFound('Assignment');
  return (await loadAssignment(req, id, ['student'])).assignment;
}

/** Starts a new attempt, or returns the one in progress. */
assignmentsRouter.post('/:id/attempts', validate({ params: idParams }), async (req, res) => {
  const a = await studentAssignment(req);
  const mine = await settleExpired(
    a,
    await SubmissionModel.find({ assignment: a._id, student: req.user!.id }).lean<Submission[]>(),
  );
  const open = mine.find((s) => s.status === 'in_progress');
  if (open) {
    res.json({ attempt: await studentAttemptView(a, open) });
    return;
  }
  if (!canStart(a, mine)) throw new AppError('CONFLICT', 'No attempt left');
  const now = new Date();
  let created: Submission;
  try {
    created = (
      await SubmissionModel.create({
        assignment: a._id,
        student: req.user!.id,
        attempt: mine.length + 1,
        startedAt: now,
        deadlineAt: a.timeLimit ? new Date(now.getTime() + a.timeLimit * 60_000) : undefined,
        answers: {},
      })
    ).toObject() as Submission;
  } catch (err) {
    // Two tabs started at once: the unique index lets only one win.
    if ((err as { code?: number }).code === 11000)
      throw new AppError('CONFLICT', 'An attempt was just started; reload');
    throw err;
  }
  res.status(201).json({ attempt: await studentAttemptView(a, created) });
});

async function loadAttempt(req: Request, a: Assignment, sid: string, student?: string) {
  const filter: Record<string, unknown> = { _id: { $eq: sid }, assignment: a._id };
  if (student) filter.student = new Types.ObjectId(student);
  const s = await SubmissionModel.findOne(filter).lean<Submission>();
  if (!s) throw notFound('Attempt');
  return (await settleExpired(a, [s]))[0]!;
}

/** Keeps only answers to real questions, of the right type, with this attempt's own files. */
async function cleanAnswers(a: Assignment, s: Submission, answers: Record<string, Answer>) {
  const out = new Map<string, Answer>();
  const mediaIds: string[] = [];
  // Walk the assignment's own questions, so only their ids become keys.
  const pick = (rec: Record<string, string>, keys: string[], values: string[]) =>
    new Map(
      keys
        .filter((k) => Object.hasOwn(rec, k) && values.includes(String(rec[k])))
        .map((k) => [k, String(rec[k])]),
    );
  for (const q of a.questions) {
    const ans = Object.hasOwn(answers, q.id) ? answers[q.id] : undefined;
    if (!ans || q.type !== ans.type) continue;
    if (ans.type === 'matching' && q.type === 'matching') {
      const ids = q.pairs.map((p) => p.id);
      out.set(q.id, { type: 'matching', pairs: Object.fromEntries(pick(ans.pairs, ids, ids)) });
    } else if (ans.type === 'classification' && q.type === 'classification') {
      const groups = pick(
        ans.groups,
        q.items.map((i) => i.id),
        q.categories.map((c) => c.id),
      );
      out.set(q.id, { type: 'classification', groups: Object.fromEntries(groups) });
    } else if (ans.type === 'label' && q.type === 'label') {
      const ids = q.spots.map((p) => p.id);
      out.set(q.id, { type: 'label', labels: Object.fromEntries(pick(ans.labels, ids, ids)) });
    } else if (ans.type === 'drawing' || ans.type === 'audio' || ans.type === 'file') {
      mediaIds.push(ans.media);
      out.set(q.id, { type: ans.type, media: String(ans.media) });
    } else {
      out.set(q.id, ans);
    }
  }
  if (mediaIds.length) {
    const media = await AssignmentMediaModel.find({
      _id: { $in: mediaIds.map((i) => new Types.ObjectId(i)) },
      submission: s._id,
      uploadedBy: s.student,
    }).lean<AssignmentMedia[]>();
    const kinds = new Map(media.map((m) => [String(m._id), m.kind]));
    for (const [qid, ans] of [...out]) {
      if (ans.type !== 'drawing' && ans.type !== 'audio' && ans.type !== 'file') continue;
      const kind = kinds.get(ans.media);
      if (!kind || !(ANSWER_MEDIA_KINDS[ans.type] as string[]).includes(kind)) out.delete(qid);
    }
  }
  return Object.fromEntries(out) as Record<string, Answer>;
}

async function openAttempt(req: Request) {
  const a = await studentAssignment(req);
  const { sid } = req.valid.params as { sid: string };
  const s = await loadAttempt(req, a, sid, req.user!.id);
  if (s.status !== 'in_progress')
    throw new AppError('CONFLICT', s.autoSubmitted ? 'Time is up' : 'Already submitted');
  return { a, s };
}

assignmentsRouter.get(
  '/:id/attempts/:sid',
  validate({ params: attemptParams, query: childQuery }),
  async (req, res) => {
    const { id, sid } = req.valid.params as { id: string; sid: string };
    const { child } = req.valid.query as { child?: string };
    const { assignment: a, access, student } = await loadAssignment(req, id, READERS, child);
    const s = await loadAttempt(req, a, sid, student);
    if (access === 'owner' || access === 'school') {
      res.json({ attempt: await teacherAttemptView(a, s) });
      return;
    }
    if (access === 'parent' && s.status !== 'submitted') throw notFound('Attempt');
    res.json({ attempt: await studentAttemptView(a, s) });
  },
);

assignmentsRouter.put(
  '/:id/attempts/:sid/answers',
  validate({ params: attemptParams, body: saveAnswersSchema }),
  async (req, res) => {
    const { a, s } = await openAttempt(req);
    const { answers } = req.valid.body as SaveAnswersInput;
    const clean = await cleanAnswers(a, s, answers);
    await SubmissionModel.updateOne(
      { _id: s._id, status: 'in_progress' },
      { $set: { answers: clean } },
    );
    res.json({ saved: true, endsAt: attemptEnd(a, s) });
  },
);

assignmentsRouter.post(
  '/:id/attempts/:sid/submit',
  validate({ params: attemptParams, body: saveAnswersSchema.partial() }),
  async (req, res) => {
    const { a, s } = await openAttempt(req);
    const { answers } = req.valid.body as Partial<SaveAnswersInput>;
    const current = answers ? await cleanAnswers(a, s, answers) : s.answers;
    const done = await finalizeAttempt(a, { ...s, answers: current }, {});
    if (answers) await SubmissionModel.updateOne({ _id: s._id }, { $set: { answers: current } });
    await audit(req, {
      action: 'assignment.submitted',
      actorId: req.user!.id,
      targetType: 'assignment',
      targetId: String(a._id),
      meta: { attempt: s.attempt },
    });
    res.json({
      attempt: await studentAttemptView(a, { ...done, answers: current }),
    });
  },
);

assignmentsRouter.post(
  '/:id/attempts/:sid/media',
  validate({ params: attemptParams }),
  upload.single('file'),
  async (req, res) => {
    const { a, s } = await openAttempt(req);
    if (!req.file) throw new AppError('VALIDATION_FAILED', 'No file');
    const media = await storeAssignmentMedia(req, a, req.file, ['image', 'audio', 'file'], s._id);
    res.status(201).json({ media: publicAssignmentMedia(media) });
  },
);

// ---- Teacher: submissions and grading --------------------------------------------------------

async function teacherAttemptView(a: Assignment, s: Submission) {
  const [student, qMedia, aMedia] = await Promise.all([
    UserModel.findById(s.student).select('firstName lastName').lean<User>(),
    questionMedia(a),
    answerMedia(s),
  ]);
  const scores = s.status === 'submitted' ? s.scores : scoreAttempt(a.questions, s.answers);
  return {
    id: String(s._id),
    attempt: s.attempt,
    status: s.status,
    student: student
      ? { id: String(student._id), firstName: student.firstName, lastName: student.lastName }
      : undefined,
    startedAt: s.startedAt,
    submittedAt: s.submittedAt ?? undefined,
    late: s.late,
    autoSubmitted: s.autoSubmitted,
    answers: s.answers ?? {},
    scores,
    questions: a.questions,
    media: { ...qMedia, ...aMedia },
    points: s.points,
    maxPoints: s.maxPoints,
    score: s.score,
    maxScore: a.maxScore,
    pending: s.pending,
    feedback: s.feedback ?? undefined,
    feedbackAudio: await feedbackAudioOf(s),
    gradedAt: s.gradedAt ?? undefined,
    publishedAt: s.publishedAt ?? undefined,
  };
}

/** Every targeted student with their attempts: who has not started, who is waiting for grading. */
assignmentsRouter.get('/:id/submissions', validate({ params: idParams }), async (req, res) => {
  const { id } = req.valid.params as { id: string };
  const { assignment: a } = await loadAssignment(req, id, ['owner', 'school']);
  const ids = await targetStudentIds(a);
  const [students, rawSubs] = await Promise.all([
    UserModel.find({ _id: { $in: ids }, role: 'student' })
      .select('firstName lastName')
      .sort({ lastName: 1, firstName: 1 })
      .lean<User[]>(),
    SubmissionModel.find({ assignment: a._id })
      .select('-answers')
      .sort({ attempt: 1 })
      .lean<Submission[]>(),
  ]);
  const subs = await settleExpired(a, rawSubs);
  const byStudent = new Map<string, Submission[]>();
  for (const s of subs) {
    const k = String(s.student);
    byStudent.set(k, [...(byStudent.get(k) ?? []), s]);
  }
  // Students who left the class but already worked on it stay in the list.
  const known = new Set(students.map((s) => String(s._id)));
  const extra = [...byStudent.keys()].filter((k) => !known.has(k));
  const former = extra.length
    ? await UserModel.find({ _id: { $in: extra } })
        .select('firstName lastName')
        .lean<User[]>()
    : [];
  res.json({
    items: [...students, ...former].map((st) => {
      const mine = byStudent.get(String(st._id)) ?? [];
      const best = bestAttempt(mine, true);
      return {
        student: { id: String(st._id), firstName: st.firstName, lastName: st.lastName },
        attempts: mine.map((s) => attemptSummary(s, true)),
        best: best ? attemptSummary(best, true) : undefined,
      };
    }),
  });
});

assignmentsRouter.patch(
  '/:id/attempts/:sid/grade',
  validate({ params: attemptParams, body: gradeSubmissionSchema }),
  async (req, res) => {
    const { id, sid } = req.valid.params as { id: string; sid: string };
    const input = req.valid.body as GradeSubmissionInput;
    const a = await owner(req, id);
    const s = await loadAttempt(req, a, sid);
    if (s.status !== 'submitted') throw new AppError('CONFLICT', 'Not submitted yet');
    const scores: Record<string, QuestionScore> = { ...s.scores };
    for (const q of a.questions) {
      if (!(q.id in input.scores)) continue;
      const v = input.scores[q.id];
      if (typeof v === 'number' && v > q.points)
        throw new AppError('VALIDATION_FAILED', 'Too many points', [
          { path: `scores.${q.id}`, message: `At most ${q.points}` },
        ]);
      const prev = scores[q.id] ?? { auto: null, max: q.points };
      scores[q.id] = {
        auto: prev.auto,
        max: q.points,
        manual: typeof v === 'number' ? v : null,
      };
    }
    const total = totalScore(scores, a.maxScore);
    const now = new Date();
    const set: Record<string, unknown> = {
      scores,
      points: total.points,
      maxPoints: total.maxPoints,
      score: total.score,
      pending: total.pending,
      gradedBy: req.user!.id,
      gradedAt: now,
    };
    if (input.feedback !== undefined) set.feedback = String(input.feedback);
    if (input.publish) {
      if (total.pending)
        throw new AppError('CONFLICT', 'Grade every question before publishing the result');
      set.publishedAt = now;
    }
    const updated = await SubmissionModel.findOneAndUpdate(
      { _id: s._id },
      { $set: set },
      { returnDocument: 'after' },
    ).lean<Submission>();
    await audit(req, {
      action: 'assignment.graded',
      actorId: req.user!.id,
      targetType: 'submission',
      targetId: sid,
      meta: { assignment: id, score: total.score, published: !!input.publish },
    });
    if (input.publish && !s.publishedAt) await resultsPublished(a, [String(s.student)]);
    res.json({ attempt: await teacherAttemptView(a, updated!) });
  },
);

/** A recorded comment from the teacher on a submitted attempt (replaces the previous one). */
assignmentsRouter.post(
  '/:id/attempts/:sid/feedback-audio',
  validate({ params: attemptParams }),
  upload.single('file'),
  async (req, res) => {
    const { id, sid } = req.valid.params as { id: string; sid: string };
    const a = await owner(req, id);
    const s = await loadAttempt(req, a, sid);
    if (s.status !== 'submitted') throw new AppError('CONFLICT', 'Not submitted yet');
    if (!req.file) throw new AppError('VALIDATION_FAILED', 'No file');
    const media = await storeAssignmentMedia(req, a, req.file, ['audio'], s._id);
    await removeFeedbackAudio(s);
    const updated = await SubmissionModel.findOneAndUpdate(
      { _id: s._id },
      { $set: { feedbackAudio: media._id, gradedBy: req.user!.id, gradedAt: new Date() } },
      { returnDocument: 'after' },
    ).lean<Submission>();
    await audit(req, {
      action: 'assignment.voice_comment_set',
      actorId: req.user!.id,
      targetType: 'submission',
      targetId: sid,
      meta: { assignment: id },
    });
    res.status(201).json({ attempt: await teacherAttemptView(a, updated!) });
  },
);

assignmentsRouter.delete(
  '/:id/attempts/:sid/feedback-audio',
  validate({ params: attemptParams }),
  async (req, res) => {
    const { id, sid } = req.valid.params as { id: string; sid: string };
    const a = await owner(req, id);
    const s = await loadAttempt(req, a, sid);
    await removeFeedbackAudio(s);
    const updated = await SubmissionModel.findOneAndUpdate(
      { _id: s._id },
      { $unset: { feedbackAudio: 1 } },
      { returnDocument: 'after' },
    ).lean<Submission>();
    await audit(req, {
      action: 'assignment.voice_comment_removed',
      actorId: req.user!.id,
      targetType: 'submission',
      targetId: sid,
      meta: { assignment: id },
    });
    res.json({ attempt: await teacherAttemptView(a, updated!) });
  },
);

async function removeFeedbackAudio(s: Submission) {
  if (!s.feedbackAudio) return;
  const old = await AssignmentMediaModel.findOneAndDelete({
    _id: s.feedbackAudio,
    submission: s._id,
  }).lean<AssignmentMedia>();
  if (old) await getStorage().remove(old.storageKey);
}

/** Publishes every fully graded result that is not published yet. */
assignmentsRouter.post('/:id/publish-results', validate({ params: idParams }), async (req, res) => {
  const { id } = req.valid.params as { id: string };
  const a = await owner(req, id);
  const ready = {
    assignment: a._id,
    status: 'submitted' as const,
    pending: 0,
    publishedAt: { $exists: false },
  };
  const subs = await SubmissionModel.find(ready)
    .select('student')
    .lean<Pick<Submission, '_id' | 'student'>[]>();
  const r = await SubmissionModel.updateMany(
    { ...ready, _id: { $in: subs.map((x) => x._id) } },
    { $set: { publishedAt: new Date() } },
  );
  await resultsPublished(a, [...new Set(subs.map((x) => String(x.student)))]);
  await audit(req, {
    action: 'assignment.results_published',
    actorId: req.user!.id,
    targetType: 'assignment',
    targetId: id,
    meta: { count: r.modifiedCount },
  });
  res.json({ published: r.modifiedCount });
});
