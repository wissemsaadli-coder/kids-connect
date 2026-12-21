import { Router, type Request } from 'express';
import { z } from 'zod';
import {
  CODE_ALPHABET,
  MAX_STUDENTS_PER_CLASS,
  addExistingStudentSchema,
  archiveClassSchema,
  attendanceQuerySchema,
  createClassSchema,
  createStudentsSchema,
  decideJoinRequestSchema,
  discoverQuerySchema,
  joinCodeSchema,
  joinRequestSchema,
  listClassesQuerySchema,
  moveStudentSchema,
  objectIdSchema,
  saveAttendanceSchema,
  updateClassSchema,
  handoverSchema,
  type HandoverInput,
  type CreateClassInput,
  type SaveAttendanceInput,
  type UpdateClassInput,
} from '@kc/shared';
import { randomString } from '../../lib/crypto.js';
import { AppError, forbidden, notFound } from '../../lib/errors.js';
import { joinCodeLimiter } from '../../middleware/rateLimit.js';
import { paginate } from '../../lib/http.js';
import { authenticate, requirePermission, requireRole } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import {
  AttendanceModel,
  ClassMemberModel,
  ClassModel,
  JoinRequestModel,
  type Class,
} from '../../models/class.model.js';
import { ParentLinkModel } from '../../models/parentLink.model.js';
import { SchoolModel, type School } from '../../models/school.model.js';
import { UserModel, type User } from '../../models/user.model.js';
import { notify, parentsOf } from '../../services/notifications.service.js';
import { clearCover, imageUrl, imageUpload, replaceCover } from '../../services/images.service.js';
import { assertSubjects } from '../../services/reference.service.js';
import { audit } from '../../services/audit.service.js';
import {
  announceHandover,
  findReceivingTeacher,
  handOverClasses,
} from '../../services/handover.service.js';
import {
  createStudentAccount,
  readParentKey,
  regenerateParentKey,
  resetStudentPassword,
} from '../../services/students.service.js';

const idParams = z.object({ id: objectIdSchema });
const studentParams = z.object({ id: objectIdSchema, studentId: objectIdSchema });
const requestParams = z.object({ id: objectIdSchema, requestId: objectIdSchema });

type Access = 'owner' | 'school' | 'member' | 'public';

/** Loads a class the caller may see. Classes outside the caller's reach answer 404. */
async function loadClass(req: Request, id: string, allowed: Access[]) {
  const cls = await ClassModel.findOne({ _id: { $eq: id } }).lean<Class>();
  if (!cls) throw notFound('Class');
  const u = req.user!;
  let access: Access | undefined;
  if (u.role === 'admin' || (u.role === 'teacher' && String(cls.teacher) === u.id))
    access = 'owner';
  else if (u.role === 'director' && String(cls.school) === u.schoolId) access = 'school';
  else if (u.role === 'student') {
    if (await ClassMemberModel.exists({ class: cls._id, student: u.id })) access = 'member';
    else if (cls.visibility === 'public' && !cls.archived) access = 'public';
  }
  if (!access || !allowed.includes(access)) throw notFound('Class');
  return { cls, access };
}

const owner = (req: Request, id: string) => loadClass(req, id, ['owner']).then((r) => r.cls);

function assertActive(cls: Class) {
  if (cls.archived) throw new AppError('CONFLICT', 'This class is archived');
}

async function assertRoom(cls: Class, adding: number) {
  const count = await ClassMemberModel.countDocuments({ class: cls._id });
  if (count + adding > MAX_STUDENTS_PER_CLASS) {
    throw new AppError('CLASS_FULL', `A class holds at most ${MAX_STUDENTS_PER_CLASS} students`, {
      max: MAX_STUDENTS_PER_CLASS,
      current: count,
    });
  }
}

async function uniqueJoinCode() {
  for (;;) {
    const code = randomString(CODE_ALPHABET, 6);
    if (!(await ClassModel.exists({ joinCode: code }))) return code;
  }
}

/** One shape for every reader; the join code is shown to the class owner only. */
async function toPublicClasses(classes: Class[], access: Access | ((c: Class) => Access)) {
  const ids = classes.map((c) => c._id);
  const [counts, teachers, schools] = await Promise.all([
    ClassMemberModel.aggregate<{ _id: unknown; n: number }>([
      { $match: { class: { $in: ids } } },
      { $group: { _id: '$class', n: { $sum: 1 } } },
    ]),
    UserModel.find({ _id: { $in: classes.map((c) => c.teacher) } })
      .select('firstName lastName')
      .lean<User[]>(),
    SchoolModel.find({ _id: { $in: classes.map((c) => c.school) } })
      .select('name nameAr')
      .lean<School[]>(),
  ]);
  const count = new Map(counts.map((c) => [String(c._id), c.n]));
  const teacher = new Map(teachers.map((t) => [String(t._id), t]));
  const school = new Map(schools.map((s) => [String(s._id), s]));
  return classes.map((c) => {
    const a = typeof access === 'function' ? access(c) : access;
    const t = teacher.get(String(c.teacher));
    const s = school.get(String(c.school));
    return {
      id: String(c._id),
      name: c.name,
      grade: c.grade,
      subjects: c.subjects,
      schoolYear: c.schoolYear,
      description: c.description ?? undefined,
      visibility: c.visibility,
      joinMode: c.joinMode,
      archived: c.archived,
      joinCode: a === 'owner' ? (c.joinCode ?? undefined) : undefined,
      teacher: t ? { id: String(t._id), firstName: t.firstName, lastName: t.lastName } : undefined,
      school: s ? { id: String(s._id), name: s.name, nameAr: s.nameAr ?? undefined } : undefined,
      studentCount: count.get(String(c._id)) ?? 0,
      coverUrl: imageUrl(c.cover),
      access: a,
    };
  });
}

function toStudentRow(u: User, extra: Record<string, unknown> = {}) {
  return {
    id: String(u._id),
    firstName: u.firstName,
    lastName: u.lastName,
    username: u.username,
    grade: u.studentProfile?.grade ?? undefined,
    ...extra,
  };
}

async function addMember(
  req: Request,
  cls: Class,
  studentId: string,
  via: 'teacher' | 'code' | 'request',
) {
  try {
    await ClassMemberModel.create({
      class: cls._id,
      student: studentId,
      addedBy: req.user!.id,
      via,
    });
  } catch (err) {
    if ((err as { code?: number }).code === 11000)
      throw new AppError('CONFLICT', 'Already in this class');
    throw err;
  }
  // Joining any other way closes an open request for the same class.
  await JoinRequestModel.updateMany(
    { class: cls._id, student: studentId, status: 'pending' },
    { $set: { status: 'accepted', decidedBy: req.user!.id, decidedAt: new Date() } },
  );
}

export const classesRouter = Router();
classesRouter.use(authenticate);

// ---- Lists -------------------------------------------------------------------

classesRouter.get(
  '/',
  requirePermission(
    'classes:manage:own',
    'classes:manage:any',
    'classes:read:own-school',
    'classes:join',
  ),
  validate({ query: listClassesQuerySchema }),
  async (req, res) => {
    const q = req.valid.query as z.infer<typeof listClassesQuerySchema>;
    const u = req.user!;
    const filter: Record<string, unknown> = {};
    if (u.role === 'teacher') filter.teacher = u.id;
    else if (u.role === 'director') filter.school = u.schoolId;
    else if (u.role === 'student') {
      filter._id = { $in: await ClassMemberModel.find({ student: u.id }).distinct('class') };
    } else if (q.schoolId) filter.school = q.schoolId;
    filter.archived = q.archived === 'true';
    const { skip, limit } = paginate(q.page, q.limit);
    const [items, total] = await Promise.all([
      ClassModel.find(filter).sort({ grade: 1, name: 1 }).skip(skip).limit(limit).lean<Class[]>(),
      ClassModel.countDocuments(filter),
    ]);
    const access: Access =
      u.role === 'teacher' || u.role === 'admin'
        ? 'owner'
        : u.role === 'director'
          ? 'school'
          : 'member';
    res.json({ items: await toPublicClasses(items, access), page: q.page, limit, total });
  },
);

/** Public classes a student can ask to join. */
classesRouter.get(
  '/discover',
  requireRole('student'),
  validate({ query: discoverQuerySchema }),
  async (req, res) => {
    const q = req.valid.query as z.infer<typeof discoverQuerySchema>;
    const mine = await ClassMemberModel.find({ student: req.user!.id }).distinct('class');
    const filter: Record<string, unknown> = {
      visibility: 'public',
      archived: false,
      _id: { $nin: mine },
    };
    if (q.grade) filter.grade = q.grade;
    if (q.subject) filter.subjects = q.subject;
    if (q.q) filter.$text = { $search: q.q };
    const { skip, limit } = paginate(q.page, q.limit);
    const [items, total, requests] = await Promise.all([
      ClassModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean<Class[]>(),
      ClassModel.countDocuments(filter),
      JoinRequestModel.find({ student: req.user!.id, status: { $in: ['pending', 'rejected'] } })
        .sort({ createdAt: -1 })
        .lean(),
    ]);
    const status = new Map<string, string>();
    for (const r of requests)
      if (!status.has(String(r.class))) status.set(String(r.class), r.status);
    const rows = await toPublicClasses(items, 'public');
    res.json({
      items: rows.map((c) => ({ ...c, myRequest: status.get(c.id) })),
      page: q.page,
      limit,
      total,
    });
  },
);

/** Joining with the code the teacher shared ("open with a code" classes). */
classesRouter.post(
  '/join',
  requireRole('student'),
  joinCodeLimiter,
  validate({ body: joinCodeSchema }),
  async (req, res) => {
    const { code } = req.valid.body as { code: string };
    const cls = await ClassModel.findOne({
      joinCode: { $eq: code },
      visibility: 'public',
      joinMode: 'code',
      archived: false,
    }).lean<Class>();
    if (!cls) throw new AppError('KEY_INVALID', 'Unknown code');
    await assertRoom(cls, 1);
    await addMember(req, cls, req.user!.id, 'code');
    await audit(req, {
      action: 'class.joined_with_code',
      actorId: req.user!.id,
      targetType: 'class',
      targetId: String(cls._id),
    });
    res.status(201).json({ class: (await toPublicClasses([cls], 'member'))[0] });
  },
);

// ---- One class -----------------------------------------------------------------

classesRouter.post(
  '/',
  requireRole('teacher'),
  validate({ body: createClassSchema }),
  async (req, res) => {
    const input = req.valid.body as CreateClassInput;
    if (!req.user!.schoolId) throw forbidden('No school assigned');
    await assertSubjects(input.subjects, true);
    const cls = await ClassModel.create({
      ...input,
      teacher: req.user!.id,
      school: req.user!.schoolId,
      joinCode:
        input.visibility === 'public' && input.joinMode === 'code'
          ? await uniqueJoinCode()
          : undefined,
    });
    await audit(req, {
      action: 'class.created',
      actorId: req.user!.id,
      targetType: 'class',
      targetId: String(cls._id),
    });
    res.status(201).json({ class: (await toPublicClasses([cls.toObject() as Class], 'owner'))[0] });
  },
);

classesRouter.get('/:id', validate({ params: idParams }), async (req, res) => {
  const { id } = req.valid.params as { id: string };
  const { cls, access } = await loadClass(req, id, ['owner', 'school', 'member', 'public']);
  res.json({ class: (await toPublicClasses([cls], access))[0] });
});

classesRouter.patch(
  '/:id',
  validate({ params: idParams, body: updateClassSchema }),
  async (req, res) => {
    const { id } = req.valid.params as { id: string };
    const input = req.valid.body as UpdateClassInput;
    const cls = await owner(req, id);
    await assertSubjects(
      input.subjects?.filter((s) => !cls.subjects.includes(s)),
      true,
    );
    const next = { ...cls, ...input };
    const needsCode = next.visibility === 'public' && next.joinMode === 'code';
    // Copy only known, schema-checked fields (never spread request data into an update).
    const set: Record<string, unknown> = {};
    if (input.name !== undefined) set.name = String(input.name);
    if (input.grade !== undefined) set.grade = Number(input.grade);
    if (input.subjects !== undefined) set.subjects = input.subjects.map(String);
    if (input.schoolYear !== undefined) set.schoolYear = String(input.schoolYear);
    if (input.description !== undefined) set.description = String(input.description);
    if (input.visibility !== undefined) set.visibility = String(input.visibility);
    if (input.joinMode !== undefined) set.joinMode = String(input.joinMode);
    const update: Record<string, unknown> = { $set: set };
    if (needsCode && !cls.joinCode)
      (update.$set as Record<string, unknown>).joinCode = await uniqueJoinCode();
    if (!needsCode && cls.joinCode) update.$unset = { joinCode: 1 };
    const updated = await ClassModel.findOneAndUpdate({ _id: cls._id }, update, {
      returnDocument: 'after',
      runValidators: true,
    }).lean<Class>();
    await audit(req, {
      action: 'class.updated',
      actorId: req.user!.id,
      targetType: 'class',
      targetId: id,
      meta: { fields: Object.keys(input) },
    });
    res.json({ class: (await toPublicClasses([updated!], 'owner'))[0] });
  },
);

classesRouter.post(
  '/:id/archive',
  validate({ params: idParams, body: archiveClassSchema }),
  async (req, res) => {
    const { id } = req.valid.params as { id: string };
    const { archived } = req.valid.body as { archived: boolean };
    const cls = await owner(req, id);
    const updated = await ClassModel.findOneAndUpdate(
      { _id: cls._id },
      { $set: { archived } },
      { returnDocument: 'after' },
    ).lean<Class>();
    if (archived) {
      await JoinRequestModel.updateMany(
        { class: cls._id, status: 'pending' },
        { $set: { status: 'cancelled' } },
      );
    }
    await audit(req, {
      action: 'class.archived',
      actorId: req.user!.id,
      targetType: 'class',
      targetId: id,
      meta: { archived },
    });
    res.json({ class: (await toPublicClasses([updated!], 'owner'))[0] });
  },
);

/** Teachers of the class's school who could take it over (names only). */
classesRouter.get('/:id/colleagues', validate({ params: idParams }), async (req, res) => {
  const { id } = req.valid.params as { id: string };
  const { cls } = await loadClass(req, id, ['owner', 'school']);
  const teachers = await UserModel.find({
    role: 'teacher',
    status: 'active',
    'teacherProfile.school': cls.school,
    _id: { $ne: cls.teacher },
  })
    .select('firstName lastName')
    .sort({ lastName: 1, firstName: 1 })
    .limit(500)
    .lean();
  res.json({
    teachers: teachers.map((t) => ({ id: String(t._id), name: `${t.firstName} ${t.lastName}` })),
  });
});

/**
 * Gives one class to another teacher of the same school (its teacher, the
 * school's director or an admin decides). Courses, assignments and Homes
 * used only by this class go with it.
 */
classesRouter.post(
  '/:id/transfer',
  validate({ params: idParams, body: handoverSchema }),
  async (req, res) => {
    const { id } = req.valid.params as { id: string };
    const { teacherId } = req.valid.body as HandoverInput;
    const { cls } = await loadClass(req, id, ['owner', 'school']);
    const to = await findReceivingTeacher(teacherId, String(cls.school));
    const previous = await UserModel.findById(cls.teacher).select('firstName lastName').lean();
    const moved = await handOverClasses({
      fromId: String(cls.teacher),
      toId: String(to._id),
      classIds: [id],
    });
    await audit(req, {
      action: 'class.transferred',
      actorId: req.user!.id,
      targetType: 'class',
      targetId: id,
      meta: { from: String(cls.teacher), to: String(to._id), ...moved },
    });
    if (String(to._id) !== req.user!.id)
      await announceHandover(
        String(to._id),
        previous ? `${previous.firstName} ${previous.lastName}` : '',
        [id],
      );
    res.json({ moved });
  },
);

classesRouter.post('/:id/join-code', validate({ params: idParams }), async (req, res) => {
  const { id } = req.valid.params as { id: string };
  const cls = await owner(req, id);
  if (cls.visibility !== 'public' || cls.joinMode !== 'code')
    throw new AppError('CONFLICT', 'This class does not use a code');
  const joinCode = await uniqueJoinCode();
  await ClassModel.updateOne({ _id: cls._id }, { $set: { joinCode } });
  await audit(req, {
    action: 'class.updated',
    actorId: req.user!.id,
    targetType: 'class',
    targetId: id,
    meta: { fields: ['joinCode'] },
  });
  res.json({ joinCode });
});

// ---- Students in a class ------------------------------------------------------

classesRouter.get('/:id/students', validate({ params: idParams }), async (req, res) => {
  const { id } = req.valid.params as { id: string };
  const { cls } = await loadClass(req, id, ['owner', 'school']);
  const members = await ClassMemberModel.find({ class: cls._id }).lean();
  const [students, links] = await Promise.all([
    UserModel.find({ _id: { $in: members.map((m) => m.student) }, role: 'student' })
      .sort({ lastName: 1, firstName: 1 })
      .lean<User[]>(),
    ParentLinkModel.aggregate<{ _id: unknown; n: number }>([
      { $match: { student: { $in: members.map((m) => m.student) } } },
      { $group: { _id: '$student', n: { $sum: 1 } } },
    ]),
  ]);
  const parents = new Map(links.map((l) => [String(l._id), l.n]));
  res.json({
    items: students.map((s) =>
      toStudentRow(s, { parentsLinked: parents.get(String(s._id)) ?? 0, status: s.status }),
    ),
  });
});

/** Creates new student accounts in the class: one from the form, or many from an import. */
classesRouter.post(
  '/:id/students',
  validate({ params: idParams, body: createStudentsSchema }),
  async (req, res) => {
    const { id } = req.valid.params as { id: string };
    const { students } = req.valid.body as z.infer<typeof createStudentsSchema>;
    const cls = await owner(req, id);
    assertActive(cls);
    await assertRoom(cls, students.length);
    const created = [];
    for (const s of students) {
      const creds = await createStudentAccount(
        { ...s, grade: s.grade ?? cls.grade },
        { id: req.user!.id, role: req.user!.role === 'admin' ? 'admin' : 'teacher' },
      );
      await ClassMemberModel.create({
        class: cls._id,
        student: creds.id,
        addedBy: req.user!.id,
        via: 'teacher',
      });
      created.push(creds);
    }
    await audit(req, {
      action: 'student.created',
      actorId: req.user!.id,
      targetType: 'class',
      targetId: id,
      meta: { count: created.length, ids: created.map((c) => c.id) },
    });
    // Passwords are shown once, here, so the teacher can print welcome cards.
    res.setHeader('Cache-Control', 'no-store');
    res.status(201).json({ students: created });
  },
);

/** Adds an existing account (for example one a parent created) by its username. */
classesRouter.post(
  '/:id/members',
  validate({ params: idParams, body: addExistingStudentSchema }),
  async (req, res) => {
    const { id } = req.valid.params as { id: string };
    const { username } = req.valid.body as { username: string };
    const cls = await owner(req, id);
    assertActive(cls);
    const student = await UserModel.findOne({
      username: { $eq: username },
      role: 'student',
      status: 'active',
    }).lean<User>();
    if (!student) throw notFound('Student');
    await assertRoom(cls, 1);
    await addMember(req, cls, String(student._id), 'teacher');
    await audit(req, {
      action: 'class.student_added',
      actorId: req.user!.id,
      targetType: 'class',
      targetId: id,
      meta: { student: String(student._id) },
    });
    res.status(201).json({ student: toStudentRow(student) });
  },
);

async function memberOf(cls: Class, studentId: string) {
  const member = await ClassMemberModel.findOne({
    class: cls._id,
    student: { $eq: studentId },
  }).lean();
  if (!member) throw notFound('Student');
  return member;
}

classesRouter.delete(
  '/:id/students/:studentId',
  validate({ params: studentParams }),
  async (req, res) => {
    const { id, studentId } = req.valid.params as { id: string; studentId: string };
    const cls = await owner(req, id);
    const member = await memberOf(cls, studentId);
    await ClassMemberModel.deleteOne({ _id: member._id });
    await audit(req, {
      action: 'class.student_removed',
      actorId: req.user!.id,
      targetType: 'class',
      targetId: id,
      meta: { student: studentId },
    });
    res.status(204).end();
  },
);

classesRouter.post(
  '/:id/students/:studentId/move',
  validate({ params: studentParams, body: moveStudentSchema }),
  async (req, res) => {
    const { id, studentId } = req.valid.params as { id: string; studentId: string };
    const { toClassId } = req.valid.body as { toClassId: string };
    const from = await owner(req, id);
    const to = await owner(req, toClassId);
    if (String(from._id) === String(to._id)) throw new AppError('CONFLICT', 'Same class');
    assertActive(to);
    const member = await memberOf(from, studentId);
    await assertRoom(to, 1);
    await addMember(req, to, studentId, 'teacher');
    await ClassMemberModel.deleteOne({ _id: member._id });
    await audit(req, {
      action: 'class.student_moved',
      actorId: req.user!.id,
      targetType: 'user',
      targetId: studentId,
      meta: { from: id, to: toClassId },
    });
    res.json({ moved: true });
  },
);

classesRouter.post(
  '/:id/students/:studentId/reset-password',
  validate({ params: studentParams }),
  async (req, res) => {
    const { id, studentId } = req.valid.params as { id: string; studentId: string };
    const cls = await owner(req, id);
    await memberOf(cls, studentId);
    const student = await UserModel.findById(studentId).lean<User>();
    const password = await resetStudentPassword(req, studentId);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      student: toStudentRow(student!),
      password,
      parentKey: await readParentKey(studentId),
    });
  },
);

classesRouter.get(
  '/:id/students/:studentId/parent-key',
  validate({ params: studentParams }),
  async (req, res) => {
    const { id, studentId } = req.valid.params as { id: string; studentId: string };
    const cls = await owner(req, id);
    await memberOf(cls, studentId);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ parentKey: await readParentKey(studentId) });
  },
);

classesRouter.post(
  '/:id/students/:studentId/parent-key',
  validate({ params: studentParams }),
  async (req, res) => {
    const { id, studentId } = req.valid.params as { id: string; studentId: string };
    const cls = await owner(req, id);
    await memberOf(cls, studentId);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ parentKey: await regenerateParentKey(req, studentId) });
  },
);

// ---- Join requests -------------------------------------------------------------

classesRouter.post(
  '/:id/join-requests',
  requireRole('student'),
  validate({ params: idParams, body: joinRequestSchema }),
  async (req, res) => {
    const { id } = req.valid.params as { id: string };
    const { message } = req.valid.body as { message?: string };
    const { cls, access } = await loadClass(req, id, ['public', 'member']);
    if (access === 'member') throw new AppError('CONFLICT', 'Already in this class');
    if (cls.joinMode !== 'request')
      throw new AppError('CONFLICT', 'This class is joined with a code');
    try {
      const jr = await JoinRequestModel.create({ class: cls._id, student: req.user!.id, message });
      await audit(req, {
        action: 'class.join_requested',
        actorId: req.user!.id,
        targetType: 'class',
        targetId: id,
      });
      const me = req.user!.doc;
      await notify('join_request', [
        {
          userId: String(cls.teacher),
          params: { className: cls.name, studentName: `${me.firstName} ${me.lastName}` },
          link: `/app/classes/${id}`,
        },
      ]);
      res.status(201).json({ request: { id: String(jr._id), status: jr.status } });
    } catch (err) {
      if ((err as { code?: number }).code === 11000)
        throw new AppError('CONFLICT', 'A request is already pending');
      throw err;
    }
  },
);

classesRouter.delete(
  '/:id/join-requests/mine',
  requireRole('student'),
  validate({ params: idParams }),
  async (req, res) => {
    const { id } = req.valid.params as { id: string };
    await JoinRequestModel.updateOne(
      { class: { $eq: id }, student: req.user!.id, status: 'pending' },
      { $set: { status: 'cancelled' } },
    );
    res.status(204).end();
  },
);

classesRouter.get('/:id/join-requests', validate({ params: idParams }), async (req, res) => {
  const { id } = req.valid.params as { id: string };
  const cls = await owner(req, id);
  const requests = await JoinRequestModel.find({ class: cls._id, status: 'pending' })
    .sort({ createdAt: 1 })
    .limit(200)
    .lean();
  const students = await UserModel.find({ _id: { $in: requests.map((r) => r.student) } }).lean<
    User[]
  >();
  const byId = new Map(students.map((s) => [String(s._id), s]));
  res.json({
    items: requests
      .filter((r) => byId.has(String(r.student)))
      .map((r) => ({
        id: String(r._id),
        message: r.message ?? undefined,
        createdAt: r.createdAt,
        student: toStudentRow(byId.get(String(r.student))!),
      })),
  });
});

classesRouter.post(
  '/:id/join-requests/:requestId',
  validate({ params: requestParams, body: decideJoinRequestSchema }),
  async (req, res) => {
    const { id, requestId } = req.valid.params as { id: string; requestId: string };
    const { decision, message } = req.valid.body as z.infer<typeof decideJoinRequestSchema>;
    const cls = await owner(req, id);
    const jr = await JoinRequestModel.findOne({
      _id: { $eq: requestId },
      class: cls._id,
      status: 'pending',
    }).lean();
    if (!jr) throw notFound('Request');
    if (decision === 'accept') {
      assertActive(cls);
      await assertRoom(cls, 1);
      await addMember(req, cls, String(jr.student), 'request');
    }
    await JoinRequestModel.updateOne(
      { _id: jr._id },
      {
        $set: {
          status: decision === 'accept' ? 'accepted' : 'rejected',
          response: message,
          decidedBy: req.user!.id,
          decidedAt: new Date(),
        },
      },
    );
    await audit(req, {
      action: 'class.join_decided',
      actorId: req.user!.id,
      targetType: 'class',
      targetId: id,
      meta: { decision, student: String(jr.student) },
    });
    await notify('join_decided', [
      {
        userId: String(jr.student),
        params: { className: cls.name, accepted: decision === 'accept' },
        link: decision === 'accept' ? '/app/classes' : '/app/discover',
      },
    ]);
    res.json({ status: decision === 'accept' ? 'accepted' : 'rejected' });
  },
);

// ---- Attendance ----------------------------------------------------------------

classesRouter.get(
  '/:id/attendance',
  validate({ params: idParams, query: attendanceQuerySchema }),
  async (req, res) => {
    const { id } = req.valid.params as { id: string };
    const { date } = req.valid.query as { date: string };
    const { cls } = await loadClass(req, id, ['owner', 'school']);
    const sheet = await AttendanceModel.findOne({ class: cls._id, date: { $eq: date } }).lean();
    res.json({
      date,
      saved: Boolean(sheet),
      records: (sheet?.records ?? []).map((r) => ({
        student: String(r.student),
        status: r.status,
      })),
    });
  },
);

classesRouter.put(
  '/:id/attendance',
  validate({ params: idParams, body: saveAttendanceSchema }),
  async (req, res) => {
    const { id } = req.valid.params as { id: string };
    const { date, records } = req.valid.body as SaveAttendanceInput;
    const cls = await owner(req, id);
    assertActive(cls);
    // Tunisia is UTC+1: allow the local day that has already started.
    const today = new Date(Date.now() + 14 * 3_600_000).toISOString().slice(0, 10);
    if (date > today)
      throw new AppError('VALIDATION_FAILED', 'Attendance cannot be marked in advance', [
        { path: 'date', message: 'Future date' },
      ]);
    // Only students of this class can be marked.
    const members = new Set(
      (await ClassMemberModel.find({ class: cls._id }).distinct('student')).map(String),
    );
    const valid = records.filter((r) => members.has(r.student));
    const before = await AttendanceModel.findOne({
      class: cls._id,
      date: { $eq: String(date) },
    }).lean();
    const was = new Map((before?.records ?? []).map((r) => [String(r.student), r.status]));
    await AttendanceModel.updateOne(
      { class: cls._id, date: { $eq: String(date) } },
      {
        $set: {
          records: valid.map((r) => ({ student: String(r.student), status: String(r.status) })),
          markedBy: req.user!.id,
        },
      },
      { upsert: true, setDefaultsOnInsert: true },
    );
    await audit(req, {
      action: 'attendance.saved',
      actorId: req.user!.id,
      targetType: 'class',
      targetId: id,
      meta: { date, count: valid.length },
    });
    // Parents hear about a new absence or late arrival once (not on every re-save).
    const changed = valid.filter((r) => r.status !== 'present' && was.get(r.student) !== r.status);
    const parents = await parentsOf(changed.map((r) => r.student));
    const statusOf = new Map(changed.map((r) => [r.student, r.status as 'absent' | 'late']));
    await notify(
      'absence',
      parents.map((p) => ({
        userId: p.parent,
        params: {
          childName: p.childName,
          className: cls.name,
          date,
          status: statusOf.get(p.child),
        },
        link: `/app/children/${p.child}`,
      })),
    );
    res.json({ date, saved: true, records: valid });
  },
);

/** The class's cover picture. */
classesRouter.put('/:id/cover', imageUpload, validate({ params: idParams }), async (req, res) => {
  const { id } = req.valid.params as { id: string };
  const cls = await owner(req, id);
  res.json({ coverUrl: await replaceCover('class', cls._id, req.file, req.user!.id) });
});

classesRouter.delete('/:id/cover', validate({ params: idParams }), async (req, res) => {
  const { id } = req.valid.params as { id: string };
  const cls = await owner(req, id);
  await clearCover('class', cls._id);
  res.status(204).end();
});
