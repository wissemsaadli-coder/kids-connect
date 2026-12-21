import { timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from 'prom-client';
import { env } from '../config/env.js';

/**
 * Prometheus metrics for monitoring (Grafana, CloudWatch agent, Datadog...).
 * Labels never carry ids or user data: routes are reported by their pattern
 * ("/api/v1/classes/:id"), so the number of series stays small.
 */
export const registry = new Registry();
registry.setDefaultLabels({ service: 'kids-connect-api' });
collectDefaultMetrics({ register: registry });

const httpDuration = new Histogram({
  name: 'http_request_duration_seconds',
  help: 'HTTP request duration by method, route pattern and status class',
  labelNames: ['method', 'route', 'status'] as const,
  buckets: [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [registry],
});

const jobRuns = new Counter({
  name: 'kc_job_runs_total',
  help: 'Background job runs by job and result',
  labelNames: ['job', 'result'] as const,
  registers: [registry],
});

const jobLastSuccess = new Gauge({
  name: 'kc_job_last_success_timestamp_seconds',
  help: 'Unix time of the last successful run of each background job',
  labelNames: ['job'] as const,
  registers: [registry],
});

export const liveStreams = new Gauge({
  name: 'kc_notification_streams',
  help: 'Open live-notification connections on this instance',
  registers: [registry],
});

/** Runs a background job and records its outcome; errors are re-thrown. */
export async function trackJob<T>(job: string, run: () => Promise<T>): Promise<T> {
  try {
    const result = await run();
    jobRuns.inc({ job, result: 'ok' });
    jobLastSuccess.set({ job }, Date.now() / 1000);
    return result;
  } catch (err) {
    jobRuns.inc({ job, result: 'error' });
    throw err;
  }
}

const ID_SEGMENT = /^(?:[0-9a-f]{24}|[0-9a-f-]{36}|\d+|[\w.~-]{20,})$/i;

/**
 * The path with ids, numbers and tokens replaced by ":id". Requests that
 * matched no route are grouped as "unmatched", so random URLs cannot create
 * new series.
 */
export function routeLabel(req: Request): string {
  if (!req.route) return 'unmatched';
  const path = (req.originalUrl.split('?')[0] ?? '/')
    .split('/')
    .map((seg) => (ID_SEGMENT.test(seg) ? ':id' : seg))
    .join('/');
  return path || '/';
}

export const httpMetrics: RequestHandler = (req, res, next) => {
  const end = httpDuration.startTimer();
  res.once('finish', () => {
    end({
      method: req.method,
      route: routeLabel(req),
      status: `${Math.floor(res.statusCode / 100)}xx`,
    });
  });
  next();
};

/**
 * GET /metrics, only with "Authorization: Bearer <METRICS_TOKEN>". Without a
 * token configured the endpoint does not exist. It is not under /api, so the
 * web server never proxies it to the internet.
 */
export async function metricsHandler(req: Request, res: Response, next: NextFunction) {
  const token = env.METRICS_TOKEN;
  if (!token) return next();
  const given = Buffer.from(req.get('authorization') ?? '');
  const expected = Buffer.from(`Bearer ${token}`);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    res.status(401).set('WWW-Authenticate', 'Bearer').end();
    return;
  }
  res.set('Content-Type', registry.contentType).set('Cache-Control', 'no-store');
  res.send(await registry.metrics());
}
