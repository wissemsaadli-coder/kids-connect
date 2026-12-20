import { Router } from 'express';
import jwt from 'jsonwebtoken';
import { Types } from 'mongoose';
import {
  EMAIL_NOTIFICATION_DEFAULTS,
  EMAIL_NOTIFICATION_TYPES,
  NOTIFICATION_ROLES,
  markReadSchema,
  notificationListQuerySchema,
  notificationPrefsSchema,
  type MarkReadInput,
  type NotificationPrefsInput,
} from '@kc/shared';
import { AppError } from '../../lib/errors.js';
import { subscribe, trackStream, type RealtimeEvent } from '../../lib/realtime.js';
import { authenticate } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { NotificationModel, type Notification } from '../../models/notification.model.js';
import { UserModel, type User } from '../../models/user.model.js';
import { toNotificationItem, unreadCounts } from '../../services/notifications.service.js';

export const notificationsRouter = Router();
notificationsRouter.use(authenticate);

/** Heartbeat so proxies keep the stream open. */
const HEARTBEAT_MS = 25_000;

async function unreadOf(userId: string) {
  return (await unreadCounts([new Types.ObjectId(userId)])).get(userId) ?? 0;
}

/** Newest first, paged with ?before=<id>. */
notificationsRouter.get('/', validate({ query: notificationListQuerySchema }), async (req, res) => {
  const q = req.valid.query as { before?: string; limit: number; unread: boolean };
  const filter: Record<string, unknown> = { user: new Types.ObjectId(req.user!.id) };
  if (q.before) filter._id = { $lt: new Types.ObjectId(q.before) };
  if (q.unread) filter.readAt = { $exists: false };
  const rows = await NotificationModel.find(filter)
    .sort({ _id: -1 })
    .limit(q.limit + 1)
    .lean<Notification[]>();
  res.json({
    items: rows.slice(0, q.limit).map(toNotificationItem),
    hasMore: rows.length > q.limit,
    unread: await unreadOf(req.user!.id),
  });
});

notificationsRouter.post('/read', validate({ body: markReadSchema }), async (req, res) => {
  const input = req.valid.body as MarkReadInput;
  const filter: Record<string, unknown> = {
    user: new Types.ObjectId(req.user!.id),
    readAt: { $exists: false },
  };
  if ('ids' in input) filter._id = { $in: input.ids.map((id) => new Types.ObjectId(id)) };
  await NotificationModel.updateMany(filter, { $set: { readAt: new Date() } });
  res.json({ unread: await unreadOf(req.user!.id) });
});

/** The e-mail switches that apply to this user's role. */
function prefsOf(u: Pick<User, 'notificationPrefs' | 'role'>) {
  const saved = (u.notificationPrefs ?? {}) as NotificationPrefsInput;
  const out: NotificationPrefsInput = {};
  for (const t of EMAIL_NOTIFICATION_TYPES) {
    if (!NOTIFICATION_ROLES[t].includes(u.role)) continue;
    const v = saved[t];
    out[t] = typeof v === 'boolean' ? v : EMAIL_NOTIFICATION_DEFAULTS[t]!;
  }
  return out;
}

notificationsRouter.get('/preferences', (req, res) => {
  res.json({ email: prefsOf(req.user!.doc), hasEmail: !!req.user!.doc.email });
});

notificationsRouter.put(
  '/preferences',
  validate({ body: notificationPrefsSchema }),
  async (req, res) => {
    const input = req.valid.body as NotificationPrefsInput;
    const set: Record<string, boolean> = {};
    // Keys come from the fixed list, never from the request.
    for (const t of EMAIL_NOTIFICATION_TYPES) {
      const v = input[t];
      if (typeof v === 'boolean') set[`notificationPrefs.${t}`] = v;
    }
    const u = await UserModel.findByIdAndUpdate(
      req.user!.id,
      { $set: set },
      { returnDocument: 'after' },
    ).lean<User>();
    res.json({ email: prefsOf(u!), hasEmail: !!u!.email });
  },
);

/**
 * Live updates as Server-Sent Events. The web app reads it with fetch (so
 * the access token stays in a header, never in the URL). The stream ends
 * when the access token expires; the client refreshes and reconnects.
 */
notificationsRouter.get('/stream', async (req, res) => {
  const userId = req.user!.id;
  const token = req.headers.authorization!.split(' ')[1]!;
  const exp = (jwt.decode(token) as { exp?: number } | null)?.exp;
  const lifetime = exp ? exp * 1000 - Date.now() : 0;
  if (lifetime <= 0) throw new AppError('TOKEN_EXPIRED');

  const send = (e: RealtimeEvent) => {
    res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
  };
  const unsubscribe = subscribe(userId, send);
  if (!unsubscribe) throw new AppError('RATE_LIMITED', 'Too many open connections');

  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no'); // nginx: do not buffer
  res.flushHeaders();
  res.write('retry: 5000\n\n');
  send({ type: 'notification', unread: await unreadOf(userId) });

  const heartbeat = setInterval(() => res.write(': ping\n\n'), HEARTBEAT_MS);
  const expiry = setTimeout(() => res.end(), lifetime);
  const untrack = trackStream(() => res.end());
  const cleanup = () => {
    clearInterval(heartbeat);
    clearTimeout(expiry);
    untrack();
    unsubscribe();
  };
  req.on('close', cleanup);
  res.on('close', cleanup);
});
