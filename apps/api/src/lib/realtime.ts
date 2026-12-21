import type { Redis } from 'ioredis';
import { logger } from './logger.js';
import { getRedis } from './redis.js';
import { liveStreams } from './metrics.js';

/**
 * Pushes small events to the browsers of signed-in users.
 *
 * Each API instance keeps its own open streams. With Redis, an event is
 * published once and every instance delivers it to the streams it holds, so
 * it works behind a load balancer. Without Redis (one instance) events are
 * delivered directly.
 */
export type RealtimeEvent =
  | { type: 'notification'; unread: number; notification?: unknown }
  | { type: 'message'; conversation: string };

type Listener = (event: RealtimeEvent) => void;

const CHANNEL = 'kc:realtime';
/** Open streams allowed per user (tabs and devices). */
export const MAX_STREAMS_PER_USER = 5;

const listeners = new Map<string, Set<Listener>>();
let subscriber: Redis | undefined;

function deliver(userId: string, event: RealtimeEvent) {
  for (const fn of listeners.get(userId) ?? []) {
    try {
      fn(event);
    } catch (err) {
      logger.warn({ err }, 'realtime listener failed');
    }
  }
}

function ensureSubscriber() {
  const redis = getRedis();
  if (!redis || subscriber) return;
  subscriber = redis.duplicate();
  subscriber.on('error', (err) => logger.warn({ err }, 'realtime redis error'));
  subscriber.subscribe(CHANNEL).catch((err) => logger.error({ err }, 'realtime subscribe failed'));
  subscriber.on('message', (_channel: string, raw: string) => {
    try {
      const msg = JSON.parse(raw) as { users: string[]; events: RealtimeEvent[] };
      msg.users.forEach((u, i) => {
        const event = msg.events[i];
        if (typeof u === 'string' && event) deliver(u, event);
      });
    } catch (err) {
      logger.warn({ err }, 'bad realtime message');
    }
  });
}

/** Registers a stream; returns undefined when the user already has too many. */
export function subscribe(userId: string, fn: Listener): (() => void) | undefined {
  const set = listeners.get(userId) ?? new Set<Listener>();
  if (set.size >= MAX_STREAMS_PER_USER) return undefined;
  set.add(fn);
  listeners.set(userId, set);
  liveStreams.inc();
  ensureSubscriber();
  return () => {
    if (set.delete(fn)) liveStreams.dec();
    if (!set.size) listeners.delete(userId);
  };
}

/** Sends one event per user (same order as users). */
export async function publish(users: string[], events: RealtimeEvent[]) {
  if (!users.length) return;
  const redis = getRedis();
  if (!redis) {
    users.forEach((u, i) => deliver(u, events[i]!));
    return;
  }
  // Large fan-outs are split so one message stays small.
  for (let i = 0; i < users.length; i += 200) {
    await redis
      .publish(
        CHANNEL,
        JSON.stringify({ users: users.slice(i, i + 200), events: events.slice(i, i + 200) }),
      )
      .catch((err) => logger.warn({ err }, 'realtime publish failed'));
  }
}

const closers = new Set<() => void>();

/** Lets shutdown end open streams so the server can stop (clients reconnect elsewhere). */
export function trackStream(close: () => void) {
  closers.add(close);
  return () => closers.delete(close);
}

export function endAllStreams() {
  for (const close of [...closers]) close();
}

export function openStreams() {
  let n = 0;
  for (const set of listeners.values()) n += set.size;
  return n;
}

export async function closeRealtime() {
  if (subscriber) {
    await subscriber.quit().catch(() => undefined);
    subscriber = undefined;
  }
}
