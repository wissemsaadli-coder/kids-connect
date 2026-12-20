import { Router } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import {
  messagesQuerySchema,
  objectIdSchema,
  sendMessageSchema,
  startConversationSchema,
  type ConversationSummary,
  type MessageContact,
  type MessageItem,
  type StartConversationInput,
} from '@kc/shared';
import { AppError, notFound } from '../../lib/errors.js';
import { publish } from '../../lib/realtime.js';
import { authenticate, requireRole, type AuthUser } from '../../middleware/auth.js';
import { messageLimiter } from '../../middleware/rateLimit.js';
import { validate } from '../../middleware/validate.js';
import { ClassMemberModel, ClassModel, type Class } from '../../models/class.model.js';
import {
  ConversationModel,
  MessageModel,
  type Conversation,
  type Message,
} from '../../models/message.model.js';
import { NotificationModel } from '../../models/notification.model.js';
import { ParentLinkModel } from '../../models/parentLink.model.js';
import { UserModel, type User } from '../../models/user.model.js';
import { audit } from '../../services/audit.service.js';
import { notify } from '../../services/notifications.service.js';
import { getSettings } from '../../services/settings.service.js';

/**
 * Parent–teacher messages. A conversation is always about one child, between
 * one of the child's linked parents and a teacher of one of the child's
 * classes. Students do not use messaging. Message text is never copied into
 * notifications, e-mails or the audit log.
 */
export const messagesRouter = Router();
messagesRouter.use(authenticate, requireRole('parent', 'teacher'));
messagesRouter.use(async (_req, _res, next) => {
  if (!(await getSettings()).messagingEnabled)
    return next(new AppError('FORBIDDEN', 'Messaging is turned off'));
  next();
});

const idParams = z.object({ id: objectIdSchema });
const oid = (s: string | Types.ObjectId) => new Types.ObjectId(String(s));
const linkOf = (id: unknown) => `/app/messages?c=${String(id)}`;
const person = (u?: Pick<User, '_id' | 'firstName' | 'lastName'>) => ({
  id: String(u?._id ?? ''),
  firstName: u?.firstName ?? '',
  lastName: u?.lastName ?? '',
});

/** Classes (not archived) of this teacher that the child is in. */
async function sharedClasses(teacher: Types.ObjectId, student: Types.ObjectId) {
  const classIds = await ClassMemberModel.find({ student }).distinct('class');
  return ClassModel.find({ _id: { $in: classIds }, teacher, archived: false })
    .select('name')
    .lean<Class[]>();
}

/** True while the parent is linked to the child and the teacher teaches the child. */
async function canTalk(parent: Types.ObjectId, teacher: Types.ObjectId, student: Types.ObjectId) {
  const [link, classes, teacherUser] = await Promise.all([
    ParentLinkModel.exists({ parent, student }),
    sharedClasses(teacher, student),
    UserModel.exists({ _id: teacher, role: 'teacher', status: 'active' }),
  ]);
  return !!link && classes.length > 0 && !!teacherUser;
}

function side(u: AuthUser, c: Conversation) {
  if (u.role === 'teacher' && String(c.teacher) === u.id) return 'teacher' as const;
  if (u.role === 'parent' && String(c.parent) === u.id) return 'parent' as const;
  return undefined;
}

async function loadMine(u: AuthUser, id: string) {
  const c = await ConversationModel.findOne({ _id: { $eq: id } }).lean<Conversation>();
  if (!c || !side(u, c)) throw notFound('Conversation');
  return c;
}

async function summaries(u: AuthUser, convs: Conversation[]): Promise<ConversationSummary[]> {
  const ids = [
    ...new Set(convs.flatMap((c) => [String(c.student), String(c.teacher), String(c.parent)])),
  ];
  const users = await UserModel.find({ _id: { $in: ids } })
    .select('firstName lastName role')
    .lean<User[]>();
  const byId = new Map(users.map((x) => [String(x._id), x]));
  return Promise.all(
    convs.map(async (c) => {
      const mine = side(u, c)!;
      const otherId = String(mine === 'teacher' ? c.parent : c.teacher);
      return {
        id: String(c._id),
        student: person(byId.get(String(c.student))),
        other: {
          ...person(byId.get(otherId)),
          role: mine === 'teacher' ? ('parent' as const) : ('teacher' as const),
        },
        ...(c.lastMessageAt
          ? {
              lastMessage: {
                body: c.lastBody ?? '',
                at: c.lastMessageAt.toISOString(),
                mine: String(c.lastSender) === u.id,
              },
            }
          : {}),
        unread: (mine === 'teacher' ? c.teacherUnread : c.parentUnread) ?? 0,
        canWrite: await canTalk(c.parent, c.teacher, c.student),
      };
    }),
  );
}

/** People this user can start a conversation with, per child. */
messagesRouter.get('/contacts', async (req, res) => {
  const u = req.user!;
  const me = oid(u.id);
  const contacts: MessageContact[] = [];
  if (u.role === 'parent') {
    const kids = await ParentLinkModel.find({ parent: me }).distinct('student');
    const members = await ClassMemberModel.find({ student: { $in: kids } })
      .select('class student')
      .lean<{ class: Types.ObjectId; student: Types.ObjectId }[]>();
    const classes = await ClassModel.find({
      _id: { $in: members.map((m) => m.class) },
      archived: false,
    })
      .select('name teacher')
      .lean<Class[]>();
    const classById = new Map(classes.map((c) => [String(c._id), c]));
    const pairs = new Map<string, { teacher: string; student: string; classes: string[] }>();
    for (const m of members) {
      const c = classById.get(String(m.class));
      if (!c) continue;
      const key = `${String(c.teacher)}:${String(m.student)}`;
      const p = pairs.get(key) ?? {
        teacher: String(c.teacher),
        student: String(m.student),
        classes: [],
      };
      p.classes.push(c.name);
      pairs.set(key, p);
    }
    const users = await UserModel.find({
      _id: { $in: [...pairs.values()].flatMap((p) => [p.teacher, p.student]) },
      status: 'active',
    })
      .select('firstName lastName role')
      .lean<User[]>();
    const byId = new Map(users.map((x) => [String(x._id), x]));
    const convs = await ConversationModel.find({ parent: me })
      .select('teacher student')
      .lean<Conversation[]>();
    const convOf = new Map(
      convs.map((c) => [`${String(c.teacher)}:${String(c.student)}`, String(c._id)]),
    );
    for (const [key, p] of pairs) {
      const t = byId.get(p.teacher);
      const s = byId.get(p.student);
      if (!t || t.role !== 'teacher' || !s) continue;
      contacts.push({
        user: { ...person(t), role: 'teacher' },
        student: person(s),
        classes: p.classes,
        ...(convOf.get(key) ? { conversation: convOf.get(key) } : {}),
      });
    }
  } else {
    const classes = await ClassModel.find({ teacher: me, archived: false })
      .select('name')
      .lean<Class[]>();
    const members = await ClassMemberModel.find({ class: { $in: classes.map((c) => c._id) } })
      .select('class student')
      .lean<{ class: Types.ObjectId; student: Types.ObjectId }[]>();
    const nameOf = new Map(classes.map((c) => [String(c._id), c.name]));
    const classesOf = new Map<string, string[]>();
    for (const m of members)
      classesOf.set(String(m.student), [
        ...(classesOf.get(String(m.student)) ?? []),
        nameOf.get(String(m.class)) ?? '',
      ]);
    const links = await ParentLinkModel.find({ student: { $in: [...classesOf.keys()] } })
      .select('parent student')
      .lean<{ parent: Types.ObjectId; student: Types.ObjectId }[]>();
    const users = await UserModel.find({
      _id: { $in: [...links.map((l) => l.parent), ...links.map((l) => l.student)] },
      status: 'active',
    })
      .select('firstName lastName role')
      .lean<User[]>();
    const byId = new Map(users.map((x) => [String(x._id), x]));
    const convs = await ConversationModel.find({ teacher: me })
      .select('parent student')
      .lean<Conversation[]>();
    const convOf = new Map(
      convs.map((c) => [`${String(c.parent)}:${String(c.student)}`, String(c._id)]),
    );
    for (const l of links) {
      const p = byId.get(String(l.parent));
      const s = byId.get(String(l.student));
      if (!p || p.role !== 'parent' || !s) continue;
      const key = `${String(l.parent)}:${String(l.student)}`;
      contacts.push({
        user: { ...person(p), role: 'parent' },
        student: person(s),
        classes: classesOf.get(String(l.student)) ?? [],
        ...(convOf.get(key) ? { conversation: convOf.get(key) } : {}),
      });
    }
  }
  contacts.sort(
    (a, b) =>
      a.student.lastName.localeCompare(b.student.lastName) ||
      a.user.lastName.localeCompare(b.user.lastName),
  );
  res.json({ items: contacts.slice(0, 500) });
});

messagesRouter.get('/conversations', async (req, res) => {
  const u = req.user!;
  const field = u.role === 'teacher' ? 'teacher' : 'parent';
  const convs = await ConversationModel.find({ [field]: oid(u.id) })
    .sort({ lastMessageAt: -1, createdAt: -1 })
    .limit(200)
    .lean<Conversation[]>();
  const items = await summaries(u, convs);
  res.json({ items, unread: items.reduce((n, c) => n + c.unread, 0) });
});

/** Opens (or finds) the conversation with a contact about a child. */
messagesRouter.post(
  '/conversations',
  validate({ body: startConversationSchema }),
  async (req, res) => {
    const u = req.user!;
    const input = req.valid.body as StartConversationInput;
    const parent = oid(u.role === 'parent' ? u.id : input.with);
    const teacher = oid(u.role === 'teacher' ? u.id : input.with);
    const student = oid(input.student);
    if (!(await canTalk(parent, teacher, student))) throw notFound('Contact');
    const existing = await ConversationModel.findOne({
      student,
      teacher,
      parent,
    }).lean<Conversation>();
    const c =
      existing ??
      (await ConversationModel.findOneAndUpdate(
        { student, teacher, parent },
        { $setOnInsert: { student, teacher, parent } },
        { upsert: true, returnDocument: 'after' },
      ).lean<Conversation>())!;
    if (!existing)
      await audit(req, {
        action: 'message.conversation_started',
        actorId: u.id,
        targetType: 'conversation',
        targetId: String(c._id),
        meta: { student: String(student) },
      });
    const [summary] = await summaries(u, [c]);
    res.status(existing ? 200 : 201).json({ conversation: summary });
  },
);

messagesRouter.get(
  '/conversations/:id/messages',
  validate({ params: idParams, query: messagesQuerySchema }),
  async (req, res) => {
    const u = req.user!;
    const { id } = req.valid.params as { id: string };
    const q = req.valid.query as { before?: string; limit: number };
    const c = await loadMine(u, id);
    const filter: Record<string, unknown> = { conversation: c._id };
    if (q.before) filter._id = { $lt: oid(q.before) };
    const rows = await MessageModel.find(filter)
      .sort({ _id: -1 })
      .limit(q.limit + 1)
      .lean<Message[]>();
    const items: MessageItem[] = rows.slice(0, q.limit).map((m) => ({
      id: String(m._id),
      body: m.body,
      mine: String(m.sender) === u.id,
      createdAt: m.createdAt.toISOString(),
    }));
    const [summary] = await summaries(u, [c]);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ conversation: summary, items, hasMore: rows.length > q.limit });
  },
);

/** Marks the conversation read, with its message notifications. */
messagesRouter.post('/conversations/:id/read', validate({ params: idParams }), async (req, res) => {
  const u = req.user!;
  const { id } = req.valid.params as { id: string };
  const c = await loadMine(u, id);
  const field = side(u, c) === 'teacher' ? 'teacherUnread' : 'parentUnread';
  await ConversationModel.updateOne({ _id: c._id }, { $set: { [field]: 0 } });
  await NotificationModel.updateMany(
    { user: oid(u.id), type: 'message', link: linkOf(c._id), readAt: { $exists: false } },
    { $set: { readAt: new Date() } },
  );
  res.status(204).end();
});

messagesRouter.post(
  '/conversations/:id/messages',
  messageLimiter,
  validate({ params: idParams, body: sendMessageSchema }),
  async (req, res) => {
    const u = req.user!;
    const { id } = req.valid.params as { id: string };
    const { body } = req.valid.body as { body: string };
    const c = await loadMine(u, id);
    if (!(await canTalk(c.parent, c.teacher, c.student)))
      throw new AppError('CONFLICT', 'This conversation is closed');
    const mine = side(u, c)!;
    const other = mine === 'teacher' ? c.parent : c.teacher;
    const otherField = mine === 'teacher' ? 'parentUnread' : 'teacherUnread';

    const m = await MessageModel.create({ conversation: c._id, sender: u.id, body });
    // Read the other side's unread count before this message to decide on a notice.
    const before = await ConversationModel.findOneAndUpdate(
      { _id: c._id },
      {
        $set: { lastMessageAt: m.createdAt, lastBody: body.slice(0, 200), lastSender: oid(u.id) },
        $inc: { [otherField]: 1 },
      },
    ).lean<Conversation>();

    // One notice (and e-mail) per batch of unread messages, not one per message.
    if (!before?.[otherField]) {
      const student = await UserModel.findById(c.student).select('firstName').lean<User>();
      await notify('message', [
        {
          userId: String(other),
          params: {
            senderName: `${u.doc.firstName} ${u.doc.lastName}`,
            childName: student?.firstName ?? '',
          },
          link: linkOf(c._id),
        },
      ]);
    }
    await publish(
      [String(other), u.id],
      [
        { type: 'message', conversation: String(c._id) },
        { type: 'message', conversation: String(c._id) },
      ],
    );
    const item: MessageItem = {
      id: String(m._id),
      body: m.body,
      mine: true,
      createdAt: m.createdAt.toISOString(),
    };
    res.status(201).json({ message: item });
  },
);
