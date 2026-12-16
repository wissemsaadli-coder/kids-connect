import { Redis } from 'ioredis';
import { env } from '../config/env.js';
import { logger } from './logger.js';

let client: Redis | undefined;

/** Shared Redis client, or undefined when REDIS_URL is not set (single instance mode). */
export function getRedis(): Redis | undefined {
  if (!env.REDIS_URL) return undefined;
  if (!client) {
    // The offline queue holds commands sent before the connection is up
    // (rate-limit stores load their scripts at startup). maxRetriesPerRequest
    // makes commands fail fast instead of hanging if Redis stays down.
    client = new Redis(env.REDIS_URL, {
      maxRetriesPerRequest: 2,
      enableOfflineQueue: true,
      connectTimeout: 5_000,
    });
    client.on('error', (err) => logger.warn({ err }, 'redis error'));
  }
  return client;
}

export async function closeRedis() {
  if (client) {
    await client.quit().catch(() => undefined);
    client = undefined;
  }
}
