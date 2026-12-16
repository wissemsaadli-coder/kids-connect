import { Router } from 'express';
import { isDbReady } from '../../db/connect.js';

export const healthRouter = Router();

/** Liveness: the process is up. */
healthRouter.get('/live', (_req, res) => {
  res.json({ status: 'ok' });
});

/** Readiness: the process can serve traffic (database connected). */
healthRouter.get('/ready', (_req, res) => {
  const ready = isDbReady();
  res.status(ready ? 200 : 503).json({ status: ready ? 'ready' : 'not_ready' });
});
