import { Redis } from 'ioredis';
import { env } from '../config/env.js';
import { logger } from './logger.js';

let client: Redis | undefined;

/** Shared Redis client, or undefined when REDIS_URL is not set (single instance mode). */
export function getRedis(): Redis | undefined {
  if (!env.REDIS_URL) return undefined;
  if (!client) {
    client = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2, enableOfflineQueue: false });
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
