import { Router } from 'express';
import { isDbReady } from '../../db/connect.js';
import { getRedis } from '../../lib/redis.js';

export const healthRouter = Router();

/** Liveness: the process is up. */
healthRouter.get('/live', (_req, res) => {
  res.json({ status: 'ok' });
});

async function redisReady(): Promise<boolean | undefined> {
  const redis = getRedis();
  if (!redis) return undefined;
  try {
    const pong = await Promise.race([
      redis.ping(),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 1_000)),
    ]);
    return pong === 'PONG';
  } catch {
    return false;
  }
}

/** Readiness: the process can serve traffic (database, and Redis when used, answer). */
healthRouter.get('/ready', async (_req, res) => {
  const db = isDbReady();
  const redis = await redisReady();
  const ready = db && redis !== false;
  res.status(ready ? 200 : 503).json({
    status: ready ? 'ready' : 'not_ready',
    checks: {
      database: db ? 'ok' : 'down',
      ...(redis === undefined ? {} : { redis: redis ? 'ok' : 'down' }),
    },
  });
});
