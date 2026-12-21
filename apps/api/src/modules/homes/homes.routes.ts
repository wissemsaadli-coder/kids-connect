import { createHash } from 'node:crypto';
import { assertUploadSize, getSettings } from '../../services/settings.service.js';
import { Router, type Request } from 'express';
import { fileTypeFromBuffer } from 'file-type';
import multer from 'multer';
import { Types } from 'mongoose';
import { z } from 'zod';
import {
  POST_MEDIA_MAX,
  REACTION_TYPES,
  commentSchema,
  createHomeSchema,
  createPostSchema,
  decisionSchema,
  muteSchema,
  objectIdSchema,
  pinSchema,
  postsQuerySchema,
  reactionSchema,
  reportSchema,
  resolveReportSchema,
  updateHomeSchema,
  type CommentItem,
  type CreateHomeInput,
  type CreatePostInput,
  type HomeDetail,
  type HomePerson,
  type HomeSummary,
  type PostItem,
  type ReactionType,
  type ReportInput,
  type ReportItem,
  type UpdateHomeInput,
} from '@kc/shared';
import { AppError, notFound } from '../../lib/errors.js';
import { getStorage } from '../../lib/storage.js';
import { authenticate, type AuthUser } from '../../middleware/auth.js';
import { homeUploadLimiter, homeWriteLimiter } from '../../middleware/rateLimit.js';
import { validate } from '../../middleware/validate.js';
import { ClassMemberModel, ClassModel, type Class } from '../../models/class.model.js';
import {
  CommentModel,
  HomeMediaModel,
  HomeModel,
  PostModel,
  ReactionModel,
  ReportModel,
  type Comment,
  type Home,
  type HomeMedia,
  type Post,
  type Report,
} from '../../models/home.model.js';
import { ParentLinkModel } from '../../models/parentLink.model.js';
import { UserModel, type User } from '../../models/user.model.js';
import { audit } from '../../services/audit.service.js';
import { mediaUrl } from '../../services/courses.service.js';
import { notify } from '../../services/notifications.service.js';
import { rewardsChanged } from '../../services/rewards.service.js';

/**
 * Homes (class walls). Who can do what is decided here for every request:
 * - the owning teacher manages and moderates the Home, and posts directly;
 * - students of its classes read it, post (held until the teacher approves),
 *   react and comment, unless they are muted;
 * - linked parents of those students only read approved posts and comments;
 * - the school's director and the admin read and moderate.
 */
export const homesRouter = Router();
homesRouter.use(authenticate);

const IMAGE_MAX = 5 * 1024 * 1024;
const VIDEO_MAX = 20 * 1024 * 1024;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: VIDEO_MAX, files: 1, fields: 1, parts: 2 },
});

const idParams = z.object({ id: objectIdSchema });
const oid = (s: string | Types.ObjectId) => new Types.ObjectId(String(s));
const homeLink = (id: unknown, extra = '') => `/app/homes/${String(id)}${extra}`;

interface Access {
  read: boolean;
  moderate: boolean;
  manage: boolean;
  post: boolean;
  react: boolean;
  muted: boolean;
}
const NONE: Access = {
  read: false,
  moderate: false,
  manage: false,
  post: false,
  react: false,
  muted: false,
};

/** Classes (not archived) a student is in. */
async function studentClasses(student: Types.ObjectId | string) {
  const ids = await ClassMemberModel.find({ student: oid(student) }).distinct('class');
  return ClassModel.find({ _id: { $in: ids }, archived: false })
    .select('_id')
    .lean<Class[]>()
    .then((cs) => cs.map((c) => String(c._id)));
}

async function childrenOf(parent: string) {
  return (await ParentLinkModel.find({ parent: oid(parent) }).distinct('student')).map(String);
}

async function accessTo(u: AuthUser, home: Home): Promise<Access> {
  switch (u.role) {
    case 'admin':
      return { ...NONE, read: true, moderate: true, manage: true };
    case 'director':
      return u.schoolId && String(home.school) === u.schoolId
        ? { ...NONE, read: true, moderate: true }
        : NONE;
    case 'teacher':
      return String(home.teacher) === u.id
        ? { read: true, moderate: true, manage: true, post: true, react: true, muted: false }
        : NONE;
    case 'student': {
      const mine = new Set(await studentClasses(u.id));
      if (!home.classes.some((c) => mine.has(String(c)))) return NONE;
      const muted = home.muted.some((m) => String(m) === u.id);
      return { ...NONE, read: true, post: !muted, react: !muted, muted };
    }
    case 'parent': {
      const kids = await childrenOf(u.id);
      for (const k of kids) {
        const mine = new Set(await studentClasses(k));
        if (home.classes.some((c) => mine.has(String(c)))) return { ...NONE, read: true };
      }
      return NONE;
    }
    default:
      return NONE;
  }
}

async function loadHome(req: Request, id: string, need: keyof Access = 'read') {
  const home = await HomeModel.findOne({ _id: { $eq: id } }).lean<Home>();
  if (!home) throw notFound('Home');
  const access = await accessTo(req.user!, home);
  if (!access.read) throw notFound('Home');
  if (!access[need]) throw new AppError('FORBIDDEN', 'Not allowed in this Home');
  return { home, access };
}

async function loadPost(req: Request, postId: string, need: keyof Access = 'read') {
  const post = await PostModel.findOne({ _id: { $eq: postId } }).lean<Post>();
  if (!post) throw notFound('Post');
  const { home, access } = await loadHome(req, String(post.home));
  const mine = String(post.author) === req.user!.id;
  // Pending and refused posts are seen only by their author and moderators.
  if (post.status !== 'approved' && !mine && !access.moderate) throw notFound('Post');
  if (!access[need]) throw new AppError('FORBIDDEN', 'Not allowed in this Home');
  return { post, home, access, mine };
}

/** Classes owned by this teacher, not archived. Ids from the request are checked one by one. */
async function ownClasses(teacher: string, ids: string[]) {
  const unique = [...new Set(ids)];
  const classes = await ClassModel.find({
    _id: { $in: unique.map(oid) },
    teacher: oid(teacher),
    archived: false,
  })
    .select('school name')
    .lean<Class[]>();
  if (classes.length !== unique.length)
    throw new AppError('VALIDATION_FAILED', 'Pick classes that you teach');
  return classes;
}

type PersonDoc = Pick<User, '_id' | 'firstName' | 'lastName' | 'role'>;

async function people(ids: (Types.ObjectId | string)[]) {
  const users = await UserModel.find({ _id: { $in: [...new Set(ids.map(String))].map(oid) } })
    .select('firstName lastName role')
    .lean<PersonDoc[]>();
  return new Map(users.map((x) => [String(x._id), x]));
}

/**
 * Students are shown by first name and last initial to everyone but
 * moderators, so a parent reading the wall does not see classmates' full names.
 */
function person(u: PersonDoc | undefined, full: boolean): HomePerson {
  const role = (u?.role ?? 'student') as HomePerson['role'];
  const last = u?.lastName ?? '';
  return {
    id: String(u?._id ?? ''),
    firstName: u?.firstName ?? '',
    lastName: role === 'student' && !full && last ? `${last[0]}.` : last,
    role,
  };
}

async function summaries(u: AuthUser, homes: Home[]): Promise<HomeSummary[]> {
  if (!homes.length) return [];
  const classIds = [...new Set(homes.flatMap((h) => h.classes.map(String)))];
  const [classes, names] = await Promise.all([
    ClassModel.find({ _id: { $in: classIds.map(oid) } })
      .select('name archived')
      .lean<Class[]>(),
    people(homes.map((h) => h.teacher)),
  ]);
  const classById = new Map(classes.map((c) => [String(c._id), c]));
  const moderator = ['teacher', 'director', 'admin'].includes(u.role);
  const homeIds = homes.map((h) => h._id);
  const [pendingPosts, pendingComments, openReports] = moderator
    ? await Promise.all([
        PostModel.aggregate<{ _id: Types.ObjectId; n: number }>([
          { $match: { home: { $in: homeIds }, status: 'pending' } },
          { $group: { _id: '$home', n: { $sum: 1 } } },
        ]),
        CommentModel.aggregate<{ _id: Types.ObjectId; n: number }>([
          { $match: { home: { $in: homeIds }, status: 'pending' } },
          { $group: { _id: '$home', n: { $sum: 1 } } },
        ]),
        ReportModel.aggregate<{ _id: Types.ObjectId; n: number }>([
          { $match: { home: { $in: homeIds }, status: 'open' } },
          { $group: { _id: '$home', n: { $sum: 1 } } },
        ]),
      ])
    : [[], [], []];
  const count = (rows: { _id: Types.ObjectId; n: number }[]) =>
    new Map(rows.map((r) => [String(r._id), r.n]));
  const pp = count(pendingPosts);
  const pc = count(pendingComments);
  const or = count(openReports);

  let childNames: Map<string, string[]> | undefined;
  if (u.role === 'parent') {
    childNames = new Map();
    const kids = await childrenOf(u.id);
    const kidNames = await people(kids);
    for (const k of kids) {
      const mine = new Set(await studentClasses(k));
      for (const h of homes)
        if (h.classes.some((c) => mine.has(String(c))))
          childNames.set(String(h._id), [
            ...(childNames.get(String(h._id)) ?? []),
            kidNames.get(k)?.firstName ?? '',
          ]);
    }
  }

  return homes.map((h) => {
    const t = names.get(String(h.teacher));
    const id = String(h._id);
    return {
      id,
      name: h.name,
      ...(h.description ? { description: h.description } : {}),
      teacher: {
        id: String(h.teacher),
        firstName: t?.firstName ?? '',
        lastName: t?.lastName ?? '',
      },
      classes: h.classes
        .map((c) => classById.get(String(c)))
        .filter((c): c is Class => !!c && !c.archived)
        .map((c) => ({ id: String(c._id), name: c.name })),
      commentApproval: h.commentApproval,
      ...(childNames ? { children: childNames.get(id) ?? [] } : {}),
      ...(moderator
        ? { pending: (pp.get(id) ?? 0) + (pc.get(id) ?? 0), openReports: or.get(id) ?? 0 }
        : {}),
    };
  });
}

async function postItems(u: AuthUser, posts: Post[], full: boolean): Promise<PostItem[]> {
  if (!posts.length) return [];
  const [names, media, reactions] = await Promise.all([
    people(posts.map((p) => p.author)),
    HomeMediaModel.find({ _id: { $in: posts.flatMap((p) => p.media) } }).lean<HomeMedia[]>(),
    ReactionModel.find({ post: { $in: posts.map((p) => p._id) }, user: oid(u.id) })
      .select('post type')
      .lean<{ post: Types.ObjectId; type: ReactionType }[]>(),
  ]);
  const mediaById = new Map(media.map((m) => [String(m._id), m]));
  const myReaction = new Map(reactions.map((r) => [String(r.post), r.type]));
  return posts.map((p) => {
    const counts = Object.fromEntries(
      REACTION_TYPES.map((t) => [t, (p.reactions as Record<string, number> | undefined)?.[t] ?? 0]),
    ) as Record<ReactionType, number>;
    const mine = String(p.author) === u.id;
    return {
      id: String(p._id),
      author: person(names.get(String(p.author)), full || String(p.author) === u.id),
      text: p.text ?? '',
      media: p.media
        .map((m) => mediaById.get(String(m)))
        .filter((m): m is HomeMedia => !!m)
        .map((m) => ({
          id: String(m._id),
          kind: m.kind as 'image' | 'video',
          url: homeMediaUrl(m),
        })),
      status: p.status as PostItem['status'],
      // The refusal reason is for the author and moderators only.
      ...(p.rejectReason && (mine || full) ? { rejectReason: p.rejectReason } : {}),
      pinned: !!p.pinned,
      reactions: counts,
      ...(myReaction.has(String(p._id)) ? { myReaction: myReaction.get(String(p._id))! } : {}),
      commentCount: p.commentCount ?? 0,
      createdAt: p.createdAt.toISOString(),
      mine,
    };
  });
}

const homeMediaUrl = (m: Pick<HomeMedia, '_id'>) => mediaUrl(`h${String(m._id)}`);

async function commentItems(u: AuthUser, comments: Comment[], full: boolean) {
  const names = await people(comments.map((c) => c.author));
  return comments.map<CommentItem>((c) => ({
    id: String(c._id),
    author: person(names.get(String(c.author)), full || String(c.author) === u.id),
    text: c.text,
    status: c.status as CommentItem['status'],
    createdAt: c.createdAt.toISOString(),
    mine: String(c.author) === u.id,
  }));
}

/** Removes a post with its comments, reactions and files; open reports on it are closed. */
async function removePost(post: Pick<Post, '_id' | 'media'>, by: string) {
  const media = await HomeMediaModel.find({ _id: { $in: post.media } }).lean<HomeMedia[]>();
  const storage = getStorage();
  await Promise.all(media.map((m) => storage.remove(m.storageKey).catch(() => undefined)));
  const comments = await CommentModel.find({ post: post._id }).distinct('_id');
  await Promise.all([
    HomeMediaModel.deleteMany({ _id: { $in: post.media } }),
    CommentModel.deleteMany({ post: post._id }),
    ReactionModel.deleteMany({ post: post._id }),
    ReportModel.updateMany(
      { target: { $in: [post._id, ...comments] }, status: 'open' },
      { $set: { status: 'removed', resolvedBy: oid(by), resolvedAt: new Date() } },
    ),
  ]);
  await PostModel.deleteOne({ _id: post._id });
}

async function removeComment(c: Pick<Comment, '_id' | 'post' | 'status'>, by: string) {
  await CommentModel.deleteOne({ _id: c._id });
  if (c.status === 'approved')
    await PostModel.updateOne(
      { _id: c.post, commentCount: { $gt: 0 } },
      { $inc: { commentCount: -1 } },
    );
  await ReportModel.updateMany(
    { target: c._id, status: 'open' },
    { $set: { status: 'removed', resolvedBy: oid(by), resolvedAt: new Date() } },
  );
}

// ---- Homes ---------------------------------------------------------------------------

homesRouter.get('/', async (req, res) => {
  const u = req.user!;
  let homes: Home[];
  const sort = { createdAt: -1 } as const;
  if (u.role === 'teacher')
    homes = await HomeModel.find({ teacher: oid(u.id) })
      .sort(sort)
      .lean<Home[]>();
  else if (u.role === 'director')
    homes = u.schoolId
      ? await HomeModel.find({ school: oid(u.schoolId) })
          .sort(sort)
          .limit(500)
          .lean<Home[]>()
      : [];
  else if (u.role === 'admin') homes = await HomeModel.find().sort(sort).limit(500).lean<Home[]>();
  else {
    const students = u.role === 'student' ? [u.id] : await childrenOf(u.id);
    const classIds = [...new Set((await Promise.all(students.map(studentClasses))).flat())];
    homes = classIds.length
      ? await HomeModel.find({ classes: { $in: classIds.map(oid) } })
          .sort(sort)
          .limit(200)
          .lean<Home[]>()
      : [];
  }
  res.json({ items: await summaries(u, homes) });
});

homesRouter.post('/', validate({ body: createHomeSchema }), async (req, res) => {
  const u = req.user!;
  if (u.role !== 'teacher') throw new AppError('FORBIDDEN', 'Only teachers create Homes');
  const body = req.valid.body as CreateHomeInput;
  const classes = await ownClasses(u.id, body.classes);
  const home = await HomeModel.create({
    teacher: oid(u.id),
    school: classes[0]!.school,
    name: body.name,
    ...(body.description ? { description: body.description } : {}),
    classes: classes.map((c) => c._id),
    commentApproval: body.commentApproval,
  });
  await audit(req, {
    action: 'home.created',
    actorId: u.id,
    targetType: 'home',
    targetId: String(home._id),
  });
  const [summary] = await summaries(u, [home.toObject() as Home]);
  res.status(201).json({ home: summary });
});

homesRouter.get('/:id', validate({ params: idParams }), async (req, res) => {
  const { id } = req.valid.params as { id: string };
  const { home, access } = await loadHome(req, id);
  const [summary] = await summaries(req.user!, [home]);
  const detail: HomeDetail = {
    ...summary!,
    canModerate: access.moderate,
    canManage: access.manage,
    canPost: access.post,
    canReact: access.react,
    muted: access.muted,
  };
  if (access.moderate) {
    const ids = await ClassMemberModel.find({ class: { $in: home.classes } }).distinct('student');
    const students = await UserModel.find({ _id: { $in: ids }, role: 'student' })
      .select('firstName lastName')
      .sort({ firstName: 1, lastName: 1 })
      .lean<User[]>();
    const muted = new Set(home.muted.map(String));
    detail.students = students.map((s) => ({
      id: String(s._id),
      firstName: s.firstName,
      lastName: s.lastName,
      muted: muted.has(String(s._id)),
    }));
  }
  res.json({ home: detail });
});

homesRouter.patch(
  '/:id',
  validate({ params: idParams, body: updateHomeSchema }),
  async (req, res) => {
    const { id } = req.valid.params as { id: string };
    const { home } = await loadHome(req, id, 'manage');
    const body = req.valid.body as UpdateHomeInput;
    const $set: Record<string, unknown> = {};
    if (body.name !== undefined) $set.name = body.name;
    if (body.description !== undefined) $set.description = body.description;
    if (body.commentApproval !== undefined) $set.commentApproval = body.commentApproval;
    if (body.classes !== undefined)
      $set.classes = (await ownClasses(String(home.teacher), body.classes)).map((c) => c._id);
    const updated = await HomeModel.findOneAndUpdate(
      { _id: home._id },
      { $set },
      { returnDocument: 'after' },
    ).lean<Home>();
    await audit(req, {
      action: 'home.updated',
      actorId: req.user!.id,
      targetType: 'home',
      targetId: id,
      meta: { fields: Object.keys($set) },
    });
    const [summary] = await summaries(req.user!, [updated!]);
    res.json({ home: summary });
  },
);

homesRouter.delete('/:id', validate({ params: idParams }), async (req, res) => {
  const { id } = req.valid.params as { id: string };
  const { home } = await loadHome(req, id, 'manage');
  const media = await HomeMediaModel.find({ home: home._id }).lean<HomeMedia[]>();
  const storage = getStorage();
  await Promise.all(media.map((m) => storage.remove(m.storageKey).catch(() => undefined)));
  const posts = await PostModel.find({ home: home._id }).distinct('_id');
  await Promise.all([
    HomeMediaModel.deleteMany({ home: home._id }),
    CommentModel.deleteMany({ home: home._id }),
    ReactionModel.deleteMany({ post: { $in: posts } }),
    ReportModel.deleteMany({ home: home._id }),
    PostModel.deleteMany({ home: home._id }),
  ]);
  await HomeModel.deleteOne({ _id: home._id });
  await audit(req, {
    action: 'home.deleted',
    actorId: req.user!.id,
    targetType: 'home',
    targetId: id,
  });
  res.status(204).end();
});

homesRouter.post(
  '/:id/mute',
  validate({ params: idParams, body: muteSchema }),
  async (req, res) => {
    const { id } = req.valid.params as { id: string };
    const { home } = await loadHome(req, id, 'moderate');
    const { student, muted } = req.valid.body as { student: string; muted: boolean };
    const inHome = await ClassMemberModel.exists({
      class: { $in: home.classes },
      student: oid(student),
    });
    if (!inHome) throw notFound('Student');
    await HomeModel.updateOne(
      { _id: home._id },
      muted ? { $addToSet: { muted: oid(student) } } : { $pull: { muted: oid(student) } },
    );
    await audit(req, {
      action: 'home.muted',
      actorId: req.user!.id,
      targetType: 'home',
      targetId: id,
      meta: { student, muted },
    });
    res.json({ muted });
  },
);

// ---- Media ---------------------------------------------------------------------------

homesRouter.post(
  '/:id/media',
  validate({ params: idParams }),
  homeUploadLimiter,
  upload.single('file'),
  async (req, res) => {
    const { id } = req.valid.params as { id: string };
    const { home } = await loadHome(req, id, 'post');
    const file = req.file;
    if (!file?.buffer.length) throw new AppError('FILE_INVALID', 'No file');
    // The type comes from the file's bytes, never from its name.
    const detected = await fileTypeFromBuffer(file.buffer);
    const kind = !detected
      ? undefined
      : ['image/jpeg', 'image/png', 'image/webp'].includes(detected.mime)
        ? ('image' as const)
        : ['video/mp4', 'video/webm'].includes(detected.mime)
          ? ('video' as const)
          : undefined;
    if (!detected || !kind)
      throw new AppError('FILE_INVALID', 'Only JPEG, PNG, WebP, MP4 or WebM files are accepted');
    await assertUploadSize(file.buffer.length, kind === 'image' ? IMAGE_MAX : VIDEO_MAX);
    // Files that were never attached to a post are cleaned up after a day.
    const stale = await HomeMediaModel.find({
      uploadedBy: oid(req.user!.id),
      post: { $exists: false },
      createdAt: { $lt: new Date(Date.now() - 24 * 3600_000) },
    }).lean<HomeMedia[]>();
    if (stale.length) {
      await Promise.all(
        stale.map((m) =>
          getStorage()
            .remove(m.storageKey)
            .catch(() => undefined),
        ),
      );
      await HomeMediaModel.deleteMany({ _id: { $in: stale.map((m) => m._id) } });
    }
    const storageKey = await getStorage().put(file.buffer, detected.mime, 'home-media');
    const media = await HomeMediaModel.create({
      home: home._id,
      uploadedBy: oid(req.user!.id),
      kind,
      mimeType: detected.mime,
      size: file.buffer.length,
      storageKey,
      sha256: createHash('sha256').update(file.buffer).digest('hex'),
    });
    res.status(201).json({ media: { id: String(media._id), kind, url: homeMediaUrl(media) } });
  },
);

// ---- Posts ---------------------------------------------------------------------------

homesRouter.get(
  '/:id/posts',
  validate({ params: idParams, query: postsQuerySchema }),
  async (req, res) => {
    const { id } = req.valid.params as { id: string };
    const { view, before, limit } = req.valid.query as z.infer<typeof postsQuerySchema>;
    const { home, access } = await loadHome(req, id);
    const u = req.user!;
    const filter: Record<string, unknown> = { home: home._id };
    if (view === 'pending') {
      if (!access.moderate) throw new AppError('FORBIDDEN', 'Not allowed in this Home');
      filter.status = 'pending';
    } else if (view === 'mine') {
      filter.author = oid(u.id);
    } else {
      filter.status = 'approved';
      filter.pinned = { $ne: true };
    }
    if (before) filter._id = { $lt: oid(before) };
    const rows = await PostModel.find(filter)
      .sort({ _id: -1 })
      .limit(limit + 1)
      .lean<Post[]>();
    const pinned =
      view === 'feed' && !before
        ? await PostModel.find({ home: home._id, status: 'approved', pinned: true })
            .sort({ _id: -1 })
            .limit(10)
            .lean<Post[]>()
        : [];
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      pinned: await postItems(u, pinned, access.moderate),
      items: await postItems(u, rows.slice(0, limit), access.moderate),
      hasMore: rows.length > limit,
    });
  },
);

homesRouter.post(
  '/:id/posts',
  validate({ params: idParams, body: createPostSchema }),
  homeWriteLimiter,
  async (req, res) => {
    const { id } = req.valid.params as { id: string };
    const { home, access } = await loadHome(req, id, 'post');
    const u = req.user!;
    const body = req.valid.body as CreatePostInput;
    const mediaIds = [...new Set(body.media)].slice(0, POST_MEDIA_MAX).map(oid);
    const media = await HomeMediaModel.find({
      _id: { $in: mediaIds },
      home: home._id,
      uploadedBy: oid(u.id),
      post: { $exists: false },
    })
      .select('_id')
      .lean<HomeMedia[]>();
    if (media.length !== mediaIds.length) throw new AppError('VALIDATION_FAILED', 'Unknown file');
    // Students' posts wait for the teacher (unless the admin turned approval
    // off for the whole platform); the teacher's own posts go live at once.
    const { homePostsRequireApproval } = await getSettings();
    const status = access.moderate || !homePostsRequireApproval ? 'approved' : 'pending';
    const post = await PostModel.create({
      home: home._id,
      author: oid(u.id),
      text: body.text,
      media: mediaIds,
      status,
    });
    await HomeMediaModel.updateMany({ _id: { $in: mediaIds } }, { $set: { post: post._id } });
    if (status === 'pending') {
      const me = (await people([u.id])).get(u.id);
      void notify('post_pending', [
        {
          userId: String(home.teacher),
          params: {
            title: home.name,
            studentName: `${me?.firstName ?? ''} ${me?.lastName ?? ''}`.trim(),
          },
          link: homeLink(home._id, '?tab=pending'),
        },
      ]);
    }
    const [item] = await postItems(u, [post.toObject() as Post], access.moderate);
    res.status(201).json({ post: item });
  },
);

const postParams = z.object({ postId: objectIdSchema });

homesRouter.post(
  '/posts/:postId/decision',
  validate({ params: postParams, body: decisionSchema }),
  async (req, res) => {
    const { postId } = req.valid.params as { postId: string };
    const { post, home } = await loadPost(req, postId, 'moderate');
    const { approve, reason } = req.valid.body as { approve: boolean; reason?: string };
    if (post.status !== 'pending') throw new AppError('CONFLICT', 'This post was already decided');
    await PostModel.updateOne(
      { _id: post._id, status: 'pending' },
      {
        $set: {
          status: approve ? 'approved' : 'rejected',
          decidedBy: oid(req.user!.id),
          ...(!approve && reason ? { rejectReason: reason } : {}),
        },
      },
    );
    await audit(req, {
      action: 'home.post_decided',
      actorId: req.user!.id,
      targetType: 'home_post',
      targetId: postId,
      meta: { approve },
    });
    if (approve) rewardsChanged([String(post.author)]);
    void notify('post_decided', [
      {
        userId: String(post.author),
        params: { title: home.name, accepted: approve },
        link: homeLink(home._id, approve ? `?post=${postId}` : '?tab=mine'),
      },
    ]);
    res.json({ status: approve ? 'approved' : 'rejected' });
  },
);

homesRouter.post(
  '/posts/:postId/pin',
  validate({ params: postParams, body: pinSchema }),
  async (req, res) => {
    const { postId } = req.valid.params as { postId: string };
    const { post } = await loadPost(req, postId, 'moderate');
    const { pinned } = req.valid.body as { pinned: boolean };
    if (post.status !== 'approved')
      throw new AppError('CONFLICT', 'Only published posts can be pinned');
    await PostModel.updateOne({ _id: post._id }, { $set: { pinned } });
    res.json({ pinned });
  },
);

homesRouter.delete('/posts/:postId', validate({ params: postParams }), async (req, res) => {
  const { postId } = req.valid.params as { postId: string };
  const { post, access, mine } = await loadPost(req, postId);
  if (!mine && !access.moderate) throw new AppError('FORBIDDEN', 'Not your post');
  await removePost(post, req.user!.id);
  if (!mine)
    await audit(req, {
      action: 'home.post_removed',
      actorId: req.user!.id,
      targetType: 'home_post',
      targetId: postId,
      meta: { home: String(post.home) },
    });
  res.status(204).end();
});

// ---- Reactions -------------------------------------------------------------------------

homesRouter.put(
  '/posts/:postId/reaction',
  validate({ params: postParams, body: reactionSchema }),
  homeWriteLimiter,
  async (req, res) => {
    const { postId } = req.valid.params as { postId: string };
    const { post } = await loadPost(req, postId, 'react');
    if (post.status !== 'approved') throw new AppError('CONFLICT', 'This post is not published');
    const { type } = req.valid.body as { type: ReactionType };
    const me = oid(req.user!.id);
    const before = await ReactionModel.findOneAndUpdate(
      { post: post._id, user: me },
      { $set: { type } },
      { upsert: true, returnDocument: 'before' },
    ).lean<{ type: ReactionType } | null>();
    if (before?.type !== type) {
      const inc: Record<string, number> = { [`reactions.${type}`]: 1 };
      if (before) inc[`reactions.${before.type}`] = -1;
      await PostModel.updateOne({ _id: post._id }, { $inc: inc });
    }
    res.json({ myReaction: type });
  },
);

homesRouter.delete(
  '/posts/:postId/reaction',
  validate({ params: postParams }),
  async (req, res) => {
    const { postId } = req.valid.params as { postId: string };
    const { post } = await loadPost(req, postId, 'react');
    const removed = await ReactionModel.findOneAndDelete({
      post: post._id,
      user: oid(req.user!.id),
    }).lean<{ type: ReactionType } | null>();
    if (removed)
      await PostModel.updateOne(
        { _id: post._id, [`reactions.${removed.type}`]: { $gt: 0 } },
        { $inc: { [`reactions.${removed.type}`]: -1 } },
      );
    res.status(204).end();
  },
);

// ---- Comments ----------------------------------------------------------------------------

homesRouter.get('/posts/:postId/comments', validate({ params: postParams }), async (req, res) => {
  const { postId } = req.valid.params as { postId: string };
  const { post, access } = await loadPost(req, postId);
  const u = req.user!;
  // Comments waiting for approval are seen only by their author and moderators.
  const filter: Record<string, unknown> = access.moderate
    ? { post: post._id, status: { $in: ['approved', 'pending'] } }
    : {
        post: post._id,
        $or: [{ status: 'approved' }, { status: 'pending', author: oid(u.id) }],
      };
  const comments = await CommentModel.find(filter).sort({ _id: 1 }).limit(200).lean<Comment[]>();
  res.setHeader('Cache-Control', 'no-store');
  res.json({ items: await commentItems(u, comments, access.moderate) });
});

homesRouter.post(
  '/posts/:postId/comments',
  validate({ params: postParams, body: commentSchema }),
  homeWriteLimiter,
  async (req, res) => {
    const { postId } = req.valid.params as { postId: string };
    const { post, home, access } = await loadPost(req, postId, 'react');
    if (post.status !== 'approved') throw new AppError('CONFLICT', 'This post is not published');
    const u = req.user!;
    const { text } = req.valid.body as { text: string };
    const status = home.commentApproval && !access.moderate ? 'pending' : 'approved';
    const comment = await CommentModel.create({
      post: post._id,
      home: home._id,
      author: oid(u.id),
      text,
      status,
    });
    if (status === 'approved') {
      await PostModel.updateOne({ _id: post._id }, { $inc: { commentCount: 1 } });
      await notifyComment(home, post, u.id);
    }
    const [item] = await commentItems(u, [comment.toObject() as Comment], access.moderate);
    res.status(201).json({ comment: item });
  },
);

async function notifyComment(home: Home, post: Post, commenter: string) {
  if (String(post.author) === commenter) return;
  const me = (await people([commenter])).get(commenter);
  void notify('home_comment', [
    {
      userId: String(post.author),
      params: { title: home.name, senderName: me?.firstName ?? '' },
      link: homeLink(home._id, `?post=${String(post._id)}`),
    },
  ]);
}

const commentParams = z.object({ commentId: objectIdSchema });

async function loadComment(req: Request, commentId: string) {
  const comment = await CommentModel.findOne({ _id: { $eq: commentId } }).lean<Comment>();
  if (!comment) throw notFound('Comment');
  const found = await loadPost(req, String(comment.post));
  const mine = String(comment.author) === req.user!.id;
  if (comment.status !== 'approved' && !mine && !found.access.moderate) throw notFound('Comment');
  return { comment, ...found, mine };
}

homesRouter.post(
  '/comments/:commentId/decision',
  validate({ params: commentParams, body: decisionSchema }),
  async (req, res) => {
    const { commentId } = req.valid.params as { commentId: string };
    const { comment, post, home, access } = await loadComment(req, commentId);
    if (!access.moderate) throw new AppError('FORBIDDEN', 'Not allowed in this Home');
    if (comment.status !== 'pending') throw new AppError('CONFLICT', 'Already decided');
    const { approve } = req.valid.body as { approve: boolean };
    if (approve) {
      await CommentModel.updateOne({ _id: comment._id }, { $set: { status: 'approved' } });
      await PostModel.updateOne({ _id: post._id }, { $inc: { commentCount: 1 } });
      await notifyComment(home, post, String(comment.author));
    } else await CommentModel.deleteOne({ _id: comment._id });
    res.json({ status: approve ? 'approved' : 'rejected' });
  },
);

homesRouter.delete(
  '/comments/:commentId',
  validate({ params: commentParams }),
  async (req, res) => {
    const { commentId } = req.valid.params as { commentId: string };
    const { comment, access, mine } = await loadComment(req, commentId);
    if (!mine && !access.moderate) throw new AppError('FORBIDDEN', 'Not your comment');
    await removeComment(comment, req.user!.id);
    if (!mine)
      await audit(req, {
        action: 'home.comment_removed',
        actorId: req.user!.id,
        targetType: 'home_comment',
        targetId: commentId,
        meta: { home: String(comment.home) },
      });
    res.status(204).end();
  },
);

/** Comments waiting for approval in one Home, for its moderators. */
homesRouter.get('/:id/pending-comments', validate({ params: idParams }), async (req, res) => {
  const { id } = req.valid.params as { id: string };
  const { home } = await loadHome(req, id, 'moderate');
  const comments = await CommentModel.find({ home: home._id, status: 'pending' })
    .sort({ _id: 1 })
    .limit(100)
    .lean<Comment[]>();
  const items = await commentItems(req.user!, comments, true);
  res.setHeader('Cache-Control', 'no-store');
  res.json({ items: items.map((c, i) => ({ ...c, post: String(comments[i]!.post) })) });
});

// ---- Reports -------------------------------------------------------------------------------

homesRouter.post(
  '/reports',
  validate({ body: reportSchema }),
  homeWriteLimiter,
  async (req, res) => {
    const body = req.valid.body as ReportInput;
    const u = req.user!;
    const { home } =
      body.targetType === 'post'
        ? await loadPost(req, body.target)
        : await loadComment(req, body.target);
    try {
      await ReportModel.create({
        home: home._id,
        school: home.school,
        reporter: oid(u.id),
        targetType: body.targetType,
        target: oid(body.target),
        reason: body.reason,
        ...(body.note ? { note: body.note } : {}),
      });
    } catch (e) {
      // Reporting the same thing twice is not an error for the reporter.
      if ((e as { code?: number }).code !== 11000) throw e;
    }
    res.status(201).json({ reported: true });
  },
);

/** Open reports this user can act on: their Homes, their school, or all for the admin. */
homesRouter.get('/reports/open', async (req, res) => {
  const u = req.user!;
  let filter: Record<string, unknown>;
  if (u.role === 'admin') filter = { status: 'open' };
  else if (u.role === 'director' && u.schoolId)
    filter = { status: 'open', school: oid(u.schoolId) };
  else if (u.role === 'teacher')
    filter = {
      status: 'open',
      home: { $in: await HomeModel.find({ teacher: oid(u.id) }).distinct('_id') },
    };
  else throw new AppError('FORBIDDEN', 'Not allowed');
  const reports = await ReportModel.find(filter)
    .sort({ createdAt: -1 })
    .limit(100)
    .lean<Report[]>();
  const [homes, posts, comments] = await Promise.all([
    HomeModel.find({ _id: { $in: reports.map((r) => r.home) } })
      .select('name')
      .lean<Home[]>(),
    PostModel.find({
      _id: { $in: reports.filter((r) => r.targetType === 'post').map((r) => r.target) },
    })
      .select('text author')
      .lean<Post[]>(),
    CommentModel.find({
      _id: { $in: reports.filter((r) => r.targetType === 'comment').map((r) => r.target) },
    })
      .select('text author')
      .lean<Comment[]>(),
  ]);
  const homeById = new Map(homes.map((h) => [String(h._id), h]));
  const target = new Map<string, { text: string; author: Types.ObjectId }>(
    [...posts, ...comments].map((x) => [String(x._id), { text: x.text ?? '', author: x.author }]),
  );
  const names = await people([...target.values()].map((t) => t.author));
  const items: ReportItem[] = reports
    .filter((r) => target.has(String(r.target)))
    .map((r) => {
      const t = target.get(String(r.target))!;
      return {
        id: String(r._id),
        home: { id: String(r.home), name: homeById.get(String(r.home))?.name ?? '' },
        targetType: r.targetType as ReportItem['targetType'],
        target: String(r.target),
        excerpt: t.text.slice(0, 300),
        author: person(names.get(String(t.author)), true),
        reason: r.reason as ReportItem['reason'],
        ...(r.note ? { note: r.note } : {}),
        createdAt: r.createdAt.toISOString(),
      };
    });
  res.setHeader('Cache-Control', 'no-store');
  res.json({ items });
});

const reportParams = z.object({ reportId: objectIdSchema });

homesRouter.post(
  '/reports/:reportId/resolve',
  validate({ params: reportParams, body: resolveReportSchema }),
  async (req, res) => {
    const { reportId } = req.valid.params as { reportId: string };
    const { action } = req.valid.body as { action: 'remove' | 'dismiss' };
    const report = await ReportModel.findOne({
      _id: { $eq: reportId },
      status: 'open',
    }).lean<Report>();
    if (!report) throw notFound('Report');
    await loadHome(req, String(report.home), 'moderate');
    const by = req.user!.id;
    if (action === 'remove') {
      if (report.targetType === 'post') {
        const post = await PostModel.findOne({ _id: report.target }).lean<Post>();
        if (post) await removePost(post, by);
      } else {
        const c = await CommentModel.findOne({ _id: report.target }).lean<Comment>();
        if (c) await removeComment(c, by);
      }
    }
    // Every open report on the same post or comment is settled together.
    await ReportModel.updateMany(
      { target: report.target, status: 'open' },
      {
        $set: {
          status: action === 'remove' ? 'removed' : 'dismissed',
          resolvedBy: oid(by),
          resolvedAt: new Date(),
        },
      },
    );
    await audit(req, {
      action: 'home.report_resolved',
      actorId: by,
      targetType: `home_${report.targetType}`,
      targetId: String(report.target),
      meta: { action },
    });
    res.json({ status: action === 'remove' ? 'removed' : 'dismissed' });
  },
);
