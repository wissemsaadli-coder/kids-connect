import { Router } from 'express';
import { z } from 'zod';
import {
  createChildSchema,
  objectIdSchema,
  parentKeySchema,
  type CreateChildInput,
} from '@kc/shared';
import { lookupHash } from '../../lib/crypto.js';
import { AppError, notFound } from '../../lib/errors.js';
import { authenticate, requireRole } from '../../middleware/auth.js';
import { parentKeyLimiter } from '../../middleware/rateLimit.js';
import { validate } from '../../middleware/validate.js';
import {
  AttendanceModel,
  ClassMemberModel,
  ClassModel,
  type Class,
} from '../../models/class.model.js';
import { ParentLinkModel } from '../../models/parentLink.model.js';
import { UserModel, type User } from '../../models/user.model.js';
import { audit } from '../../services/audit.service.js';
import { coursesForStudent } from '../../services/courses.service.js';
import { getSettings } from '../../services/settings.service.js';
import {
  createStudentAccount,
  linkedParents,
  readParentKey,
  regenerateParentKey,
  resetStudentPassword,
} from '../../services/students.service.js';

const idParams = z.object({ id: objectIdSchema });

function childRow(u: User) {
  return {
    id: String(u._id),
    firstName: u.firstName,
    lastName: u.lastName,
    username: u.username,
    grade: u.studentProfile?.grade ?? undefined,
    status: u.status,
  };
}

/** The child must be linked to the signed-in parent; anything else is 404. */
async function linkedChild(parentId: string, childId: string) {
  const link = await ParentLinkModel.exists({ parent: parentId, student: { $eq: childId } });
  if (!link) throw notFound('Child');
  const child = await UserModel.findOne({ _id: { $eq: childId }, role: 'student' }).lean<User>();
  if (!child) throw notFound('Child');
  return child;
}

export const childrenRouter = Router();
childrenRouter.use(authenticate, requireRole('parent'));

childrenRouter.get('/', async (req, res) => {
  const links = await ParentLinkModel.find({ parent: req.user!.id }).sort({ createdAt: 1 }).lean();
  const ids = links.map((l) => l.student);
  const [children, counts] = await Promise.all([
    UserModel.find({ _id: { $in: ids }, role: 'student' }).lean<User[]>(),
    ClassMemberModel.aggregate<{ _id: unknown; n: number }>([
      { $match: { student: { $in: ids } } },
      { $group: { _id: '$student', n: { $sum: 1 } } },
    ]),
  ]);
  const n = new Map(counts.map((c) => [String(c._id), c.n]));
  const byId = new Map(children.map((c) => [String(c._id), c]));
  res.json({
    items: ids
      .map((id) => byId.get(String(id)))
      .filter((c): c is User => Boolean(c))
      .map((c) => ({ ...childRow(c), classCount: n.get(String(c._id)) ?? 0 })),
  });
});

/** A parent creates the child's account and is linked at once. */
childrenRouter.post('/', validate({ body: createChildSchema }), async (req, res) => {
  const input = req.valid.body as CreateChildInput;
  const creds = await createStudentAccount(input, { id: req.user!.id, role: 'parent' });
  await ParentLinkModel.create({ parent: req.user!.id, student: creds.id, via: 'created' });
  await audit(req, {
    action: 'student.created',
    actorId: req.user!.id,
    targetType: 'user',
    targetId: creds.id,
    meta: { by: 'parent' },
  });
  res.setHeader('Cache-Control', 'no-store');
  res.status(201).json({ child: creds });
});

/**
 * Links a child with the key from the teacher or the other parent. Wrong
 * keys are rate limited per parent and per IP so keys cannot be guessed.
 */
childrenRouter.post(
  '/link',
  parentKeyLimiter,
  validate({ body: parentKeySchema }),
  async (req, res) => {
    const { key } = req.valid.body as { key: string };
    const child = await UserModel.findOne({
      'studentProfile.parentKeyHash': { $eq: lookupHash(key) },
      role: 'student',
    }).lean<User>();
    if (!child) {
      await audit(req, { action: 'parent.link_failed', actorId: req.user!.id });
      throw new AppError('KEY_INVALID', 'Unknown key');
    }
    if (await ParentLinkModel.exists({ parent: req.user!.id, student: child._id })) {
      throw new AppError('CONFLICT', 'Already linked');
    }
    const { maxParentsPerChild } = await getSettings();
    if ((await ParentLinkModel.countDocuments({ student: child._id })) >= maxParentsPerChild) {
      throw new AppError(
        'PARENT_LIMIT_REACHED',
        'This child already has the maximum number of parents',
        { max: maxParentsPerChild },
      );
    }
    await ParentLinkModel.create({ parent: req.user!.id, student: child._id, via: 'key' });
    // Re-check after insert: two parents linking at the same moment must not exceed the limit.
    if ((await ParentLinkModel.countDocuments({ student: child._id })) > maxParentsPerChild) {
      await ParentLinkModel.deleteOne({ parent: req.user!.id, student: child._id });
      throw new AppError(
        'PARENT_LIMIT_REACHED',
        'This child already has the maximum number of parents',
        { max: maxParentsPerChild },
      );
    }
    await audit(req, {
      action: 'parent.child_linked',
      actorId: req.user!.id,
      targetType: 'user',
      targetId: String(child._id),
    });
    res.status(201).json({ child: childRow(child) });
  },
);

childrenRouter.get('/:id', validate({ params: idParams }), async (req, res) => {
  const { id } = req.valid.params as { id: string };
  const child = await linkedChild(req.user!.id, id);
  const classIds = await ClassMemberModel.find({ student: child._id }).distinct('class');
  const [classes, parents, parentKey, absences, courses] = await Promise.all([
    ClassModel.find({ _id: { $in: classIds }, archived: false }).lean<Class[]>(),
    linkedParents(id),
    readParentKey(id),
    AttendanceModel.find({ 'records.student': child._id }).sort({ date: -1 }).limit(60).lean(),
    coursesForStudent(id),
  ]);
  const teachers = await UserModel.find({ _id: { $in: classes.map((c) => c.teacher) } })
    .select('firstName lastName')
    .lean<User[]>();
  const teacher = new Map(teachers.map((t) => [String(t._id), t]));
  const className = new Map(classes.map((c) => [String(c._id), c.name]));
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    child: childRow(child),
    parentKey,
    parents: parents.map((p) => ({ ...p, isMe: p.id === req.user!.id })),
    classes: classes.map((c) => {
      const t = teacher.get(String(c.teacher));
      return {
        id: String(c._id),
        name: c.name,
        grade: c.grade,
        subjects: c.subjects,
        teacher: t
          ? { id: String(t._id), firstName: t.firstName, lastName: t.lastName }
          : undefined,
      };
    }),
    // Days the child was not marked present (last 60 sheets).
    attendance: absences
      .flatMap((sheet) =>
        sheet.records
          .filter((r) => String(r.student) === id && r.status !== 'present')
          .map((r) => ({
            date: sheet.date,
            status: r.status,
            className: className.get(String(sheet.class)),
          })),
      )
      .slice(0, 30),
    courses,
  });
});

childrenRouter.delete('/:id', validate({ params: idParams }), async (req, res) => {
  const { id } = req.valid.params as { id: string };
  await linkedChild(req.user!.id, id);
  await ParentLinkModel.deleteOne({ parent: req.user!.id, student: id });
  await audit(req, {
    action: 'parent.child_unlinked',
    actorId: req.user!.id,
    targetType: 'user',
    targetId: id,
  });
  res.status(204).end();
});

childrenRouter.post('/:id/reset-password', validate({ params: idParams }), async (req, res) => {
  const { id } = req.valid.params as { id: string };
  const child = await linkedChild(req.user!.id, id);
  const password = await resetStudentPassword(req, id);
  res.setHeader('Cache-Control', 'no-store');
  res.json({ child: childRow(child), password, parentKey: await readParentKey(id) });
});

childrenRouter.post('/:id/parent-key', validate({ params: idParams }), async (req, res) => {
  const { id } = req.valid.params as { id: string };
  await linkedChild(req.user!.id, id);
  res.setHeader('Cache-Control', 'no-store');
  res.json({ parentKey: await regenerateParentKey(req, id) });
});
