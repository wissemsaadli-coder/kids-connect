import { randomUUID } from 'node:crypto';
import express, { type RequestHandler } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { pinoHttp } from 'pino-http';
import { env } from './config/env.js';
import { AppError } from './lib/errors.js';
import { logger } from './lib/logger.js';
import { demoGuard } from './middleware/demo.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { globalLimiter } from './middleware/rateLimit.js';
import { maintenanceGate, rejectOperators } from './middleware/security.js';
import { adminRouter } from './modules/admin/admin.routes.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { childrenRouter } from './modules/children/children.routes.js';
import { classesRouter } from './modules/classes/classes.routes.js';
import { coursesRouter } from './modules/courses/courses.routes.js';
import { assignmentsRouter } from './modules/assignments/assignments.routes.js';
import { gradebookRouter } from './modules/gradebook/gradebook.routes.js';
import { homesRouter } from './modules/homes/homes.routes.js';
import { rewardsRouter } from './modules/rewards/rewards.routes.js';
import { messagesRouter } from './modules/messages/messages.routes.js';
import { announcementsRouter } from './modules/notifications/announcements.routes.js';
import { notificationsRouter } from './modules/notifications/notifications.routes.js';
import { mediaRouter } from './modules/courses/media.routes.js';
import { healthRouter } from './modules/health/health.routes.js';
import { httpMetrics, metricsHandler } from './lib/metrics.js';
import { referenceRouter } from './modules/reference/reference.routes.js';
import { adminSchoolsRouter, publicSchoolsRouter } from './modules/schools/schools.routes.js';
import { teachersRouter } from './modules/teachers/teachers.routes.js';
import { schoolRouter } from './modules/school/school.routes.js';
import { directorsRouter } from './modules/directors/directors.routes.js';
import { progressRouter } from './modules/progress/progress.routes.js';
import { profilesRouter } from './modules/profiles/profiles.routes.js';
import { teacherApplicationRouter } from './modules/teacherApplication/teacherApplication.routes.js';

/**
 * Cookie-carrying requests that change state must come from an allowed
 * origin. Together with SameSite=Strict cookies this blocks CSRF.
 */
const originGuard: RequestHandler = (req, _res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.headers.origin;
  if (origin && !env.CORS_ORIGINS.includes(origin)) {
    return next(new AppError('FORBIDDEN', 'Origin not allowed'));
  }
  next();
};

/**
 * The URL as written to the log. Signed file links carry a token that opens
 * the file for two hours, so it is never logged.
 */
export function logUrl(url: string) {
  return url.replace(/^(\/api\/v1\/media\/)[^?#]*/, '$1[redacted]');
}

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', env.TRUST_PROXY);
  app.set('query parser', 'simple');

  app.use(
    pinoHttp({
      logger,
      genReqId: (req, res) => {
        const incoming = req.headers['x-request-id'];
        const id =
          typeof incoming === 'string' && /^[\w-]{8,64}$/.test(incoming) ? incoming : randomUUID();
        res.setHeader('X-Request-Id', id);
        return id;
      },
      autoLogging: { ignore: (req) => req.url?.startsWith('/health') ?? false },
      // Log only what is needed to trace a request: no headers, IPs or bodies.
      serializers: {
        req: (req: { id: unknown; method: string; url: string }) => ({
          id: req.id,
          method: req.method,
          url: logUrl(req.url),
        }),
        res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
      },
    }),
  );

  app.use(
    helmet({
      contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
      crossOriginResourcePolicy: { policy: 'same-site' },
      strictTransportSecurity: { maxAge: 63_072_000, includeSubDomains: true, preload: true },
      frameguard: { action: 'deny' },
    }),
  );
  app.use(
    cors({
      origin: env.CORS_ORIGINS,
      credentials: true,
      methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id'],
      maxAge: 600,
    }),
  );

  app.use('/health', healthRouter);
  app.get('/metrics', metricsHandler);
  app.use(httpMetrics);

  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());
  app.use(rejectOperators);
  app.use(originGuard);

  const api = express.Router();
  api.use(globalLimiter);
  // API answers hold personal data: never keep them in browser or proxy caches.
  // Routes that may be cached (signed file links) set their own header.
  api.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  if (env.DEMO_MODE) api.use(demoGuard);
  api.use('/auth', authRouter);
  api.use(maintenanceGate);
  api.use('/reference', referenceRouter);
  api.use('/schools', publicSchoolsRouter);
  api.use('/admin/schools', adminSchoolsRouter);
  api.use('/admin', adminRouter);
  api.use('/teachers', teachersRouter);
  api.use('/school', schoolRouter);
  api.use('/directors', directorsRouter);
  api.use('/progress', progressRouter);
  api.use('/profiles', profilesRouter);
  api.use('/teacher-application', teacherApplicationRouter);
  api.use('/classes', classesRouter);
  api.use('/children', childrenRouter);
  api.use('/courses', coursesRouter);
  api.use('/assignments', assignmentsRouter);
  api.use('/gradebook', gradebookRouter);
  api.use('/notifications', notificationsRouter);
  api.use('/announcements', announcementsRouter);
  api.use('/messages', messagesRouter);
  api.use('/homes', homesRouter);
  api.use('/rewards', rewardsRouter);
  api.use('/media', mediaRouter);
  app.use('/api/v1', api);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
