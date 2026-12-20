import { Router } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import {
  announcementCreateSchema,
  announcementListQuerySchema,
  objectIdSchema,
  schoolAnnouncementSchema,
  type AnnouncementCreateInput,
  type SchoolAnnouncementInput,
} from '@kc/shared';
import { AppError, notFound } from '../../lib/errors.js';
import { authenticate } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { ClassMemberModel, ClassModel, type Class } from '../../models/class.model.js';
import {
  AnnouncementModel,
  NotificationModel,
  type Announcement,
} from '../../models/notification.model.js';
import { ParentLinkModel } from '../../models/parentLink.model.js';
import { SchoolModel, type School } from '../../models/school.model.js';
import { UserModel, type User } from '../../models/user.model.js';
import { audit } from '../../services/audit.service.js';
import { notify, parentsOf, studentsOfClasses } from '../../services/notifications.service.js';
import type { AuthUser } from '../../middleware/auth.js';
import { ownSchool } from '../school/school.routes.js';

export const announcementsRouter = Router();
announcementsRouter.use(authenticate);

const linkOf = (id: unknown) => `/app/announcements?id=${String(id)}`;

/**
 * Which classes' announcements the user may read, and whether only those
 * meant for parents count. undefined = every class (admin).
 */
async function readableClasses(
  u: AuthUser,
  child?: string,
): Promise<{ classes?: Types.ObjectId[]; parentsOnly?: boolean; school?: Types.ObjectId }> {
  switch (u.role) {
    case 'admin':
      return {};
    case 'director':
      if (!u.schoolId) return { classes: [] };
      return {
        classes: await ClassModel.find({ school: new Types.ObjectId(u.schoolId) }).distinct('_id'),
        school: new Types.ObjectId(u.schoolId),
      };
    case 'teacher':
      return {
        classes: await ClassModel.find({ teacher: new Types.ObjectId(u.id) }).distinct('_id'),
        // Teachers also read what their director sends to the whole school.
        ...(u.schoolId ? { school: new Types.ObjectId(u.schoolId) } : {}),
      };
    case 'student':
      return { classes: await ClassMemberModel.find({ student: u.id }).distinct('class') };
    case 'parent': {
      const links = await ParentLinkModel.find({ parent: u.id }).distinct('student');
      const kids = child ? links.filter((s) => String(s) === child) : links;
      if (child && !kids.length) throw notFound('Child');
      return {
        classes: await ClassMemberModel.find({ student: { $in: kids } }).distinct('class'),
        parentsOnly: true,
      };
    }
    default:
      return { classes: [] };
  }
}

async function view(items: Announcement[], u: AuthUser, visible?: Types.ObjectId[]) {
  const classIds = [...new Set(items.flatMap((a) => a.classes.map(String)))];
  const authorIds = [...new Set(items.map((a) => String(a.author)))];
  const [classes, authors] = await Promise.all([
    ClassModel.find({ _id: { $in: classIds } })
      .select('name')
      .lean<Class[]>(),
    UserModel.find({ _id: { $in: authorIds } })
      .select('firstName lastName')
      .lean<User[]>(),
  ]);
  const cName = new Map(classes.map((c) => [String(c._id), c.name]));
  const aName = new Map(authors.map((a) => [String(a._id), `${a.firstName} ${a.lastName}`]));
  const seen = visible ? new Set(visible.map(String)) : undefined;
  return items.map((a) => ({
    id: String(a._id),
    title: a.title,
    body: a.body,
    parents: a.parents,
    schoolWide: Boolean(a.schoolWide),
    createdAt: a.createdAt.toISOString(),
    author: aName.get(String(a.author)) ?? '',
    // A student or parent only sees the names of their own classes; a
    // school-wide message names no class.
    classes: (a.schoolWide ? [] : a.classes)
      .filter((c) => !seen || seen.has(String(c)))
      .map((c) => ({ id: String(c), name: cName.get(String(c)) ?? '' })),
    canDelete: u.role === 'admin' || String(a.author) === u.id,
  }));
}

announcementsRouter.get('/', validate({ query: announcementListQuerySchema }), async (req, res) => {
  const q = req.valid.query as { class?: string; child?: string; before?: string; limit: number };
  const u = req.user!;
  const { classes, parentsOnly, school } = await readableClasses(u, q.child);
  let scope = classes;
  if (q.class) {
    if (classes && !classes.some((c) => String(c) === q.class)) throw notFound('Class');
    scope = [new Types.ObjectId(q.class)];
  }
  const filter: Record<string, unknown> = {};
  if (scope && school && !q.class)
    filter.$or = [{ classes: { $in: scope } }, { school, schoolWide: true }];
  else if (scope) filter.classes = { $in: scope };
  if (parentsOnly) filter.parents = true;
  if (q.before) filter._id = { $lt: new Types.ObjectId(q.before) };
  const rows = await AnnouncementModel.find(filter)
    .sort({ _id: -1 })
    .limit(q.limit + 1)
    .lean<Announcement[]>();
  const restrict = u.role === 'student' || u.role === 'parent' ? classes : undefined;
  res.json({
    items: await view(rows.slice(0, q.limit), u, restrict),
    hasMore: rows.length > q.limit,
  });
});

announcementsRouter.post('/', validate({ body: announcementCreateSchema }), async (req, res) => {
  const u = req.user!;
  if (u.role !== 'teacher' && u.role !== 'admin') throw new AppError('FORBIDDEN');
  const input = req.valid.body as AnnouncementCreateInput;
  const ids = [...new Set(input.classes)].map((c) => new Types.ObjectId(c));
  const classes = await ClassModel.find({
    _id: { $in: ids },
    archived: false,
    ...(u.role === 'teacher' ? { teacher: new Types.ObjectId(u.id) } : {}),
  }).lean<Class[]>();
  if (classes.length !== ids.length) throw notFound('Class');

  const a = await AnnouncementModel.create({
    author: u.id,
    school: classes[0]!.school,
    classes: ids,
    title: input.title,
    body: input.body,
    parents: input.parents,
  });
  await audit(req, {
    action: 'announcement.created',
    actorId: u.id,
    targetType: 'announcement',
    targetId: String(a._id),
    meta: { classes: ids.length, parents: input.parents },
  });

  const teacherName = `${u.doc.firstName} ${u.doc.lastName}`;
  const link = linkOf(a._id);
  // Name the class the reader belongs to.
  const memberships = await ClassMemberModel.find({ class: { $in: ids } })
    .select('class student')
    .lean<{ class: Types.ObjectId; student: Types.ObjectId }[]>();
  const className = new Map(classes.map((c) => [String(c._id), c.name]));
  const classOf = new Map(memberships.map((m) => [String(m.student), String(m.class)]));
  const students = await studentsOfClasses(ids);
  const params = (s: string) => ({
    title: input.title,
    teacherName,
    className: className.get(classOf.get(s) ?? '') ?? '',
  });
  await notify(
    'announcement',
    students.map((s) => ({ userId: s, params: params(s), link })),
  );
  if (input.parents) {
    const parents = await parentsOf(students);
    await notify(
      'announcement',
      parents.map((p) => ({
        userId: p.parent,
        params: { ...params(p.child), childName: p.childName },
        link,
      })),
    );
  }
  const [item] = await view([a.toObject() as unknown as Announcement], u);
  res.status(201).json({ announcement: item, notified: students.length });
});

/**
 * A director writes to the whole school: every teacher, every pupil in a
 * class and, if asked, their parents.
 */
announcementsRouter.post(
  '/school',
  validate({ body: schoolAnnouncementSchema }),
  async (req, res) => {
    const u = req.user!;
    if (u.role !== 'director' && u.role !== 'admin') throw new AppError('FORBIDDEN');
    const input = req.valid.body as SchoolAnnouncementInput;
    const schoolId = new Types.ObjectId(ownSchool(req, input.schoolId));
    const [school, classes, teachers] = await Promise.all([
      SchoolModel.findOne({ _id: schoolId }).select('name').lean<School>(),
      ClassModel.find({ school: schoolId, archived: false }).distinct('_id'),
      UserModel.find({ role: 'teacher', status: 'active', 'teacherProfile.school': schoolId })
        .select('_id')
        .lean<User[]>(),
    ]);
    if (!school) throw notFound('School');
    const a = await AnnouncementModel.create({
      author: u.id,
      school: schoolId,
      classes,
      title: input.title,
      body: input.body,
      parents: input.parents,
      schoolWide: true,
    });
    await audit(req, {
      action: 'announcement.created',
      actorId: u.id,
      targetType: 'announcement',
      targetId: String(a._id),
      meta: { schoolWide: true, school: String(schoolId), parents: input.parents },
    });
    const link = linkOf(a._id);
    const params = {
      title: input.title,
      teacherName: `${u.doc.firstName} ${u.doc.lastName}`,
      className: school.name,
    };
    const students = await studentsOfClasses(classes);
    await notify(
      'announcement',
      [...teachers.map((t) => String(t._id)), ...students].map((userId) => ({
        userId,
        params,
        link,
      })),
      u.id,
    );
    if (input.parents) {
      const parents = await parentsOf(students);
      await notify(
        'announcement',
        parents.map((p) => ({
          userId: p.parent,
          params: { ...params, childName: p.childName },
          link,
        })),
      );
    }
    const [item] = await view([a.toObject() as unknown as Announcement], u);
    res.status(201).json({ announcement: item, notified: students.length + teachers.length });
  },
);

announcementsRouter.delete(
  '/:id',
  validate({ params: z.object({ id: objectIdSchema }) }),
  async (req, res) => {
    const { id } = req.valid.params as { id: string };
    const u = req.user!;
    const a = await AnnouncementModel.findOne({ _id: { $eq: id } }).lean<Announcement>();
    if (!a || (u.role !== 'admin' && String(a.author) !== u.id)) throw notFound('Announcement');
    await AnnouncementModel.deleteOne({ _id: a._id });
    // Its notifications point to nothing now.
    await NotificationModel.deleteMany({ type: 'announcement', link: linkOf(a._id) });
    await audit(req, {
      action: 'announcement.deleted',
      actorId: u.id,
      targetType: 'announcement',
      targetId: id,
    });
    res.status(204).end();
  },
);
