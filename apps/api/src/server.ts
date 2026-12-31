import { createApp } from './app.js';
import { env } from './config/env.js';
import { connectDb, disconnectDb } from './db/connect.js';
import { logger } from './lib/logger.js';
import { trackJob } from './lib/metrics.js';
import { closeRealtime, endAllStreams } from './lib/realtime.js';
import { closeRedis } from './lib/redis.js';
import { addDemoPictures, resetDemo } from './services/demo.service.js';
import { runMigrations } from './services/migrations.js';
import { ensureReferenceData } from './services/reference.service.js';
import { announceLiveContent, remindDeadlines } from './services/notifications.service.js';
import { purgeExpiredDocuments } from './services/teacherDocuments.service.js';

async function main() {
  await connectDb();
  if (env.DEMO_MODE) await resetDemo();
  await ensureReferenceData();
  await runMigrations();
  const app = createApp();
  const server = app.listen(env.PORT, () => logger.info({ port: env.PORT }, 'API listening'));
  if (env.DEMO_MODE) void addDemoPictures();
  server.keepAliveTimeout = 65_000; // Longer than typical load balancer idle timeouts.
  server.headersTimeout = 66_000;

  // Hourly clean-up of teacher documents past their retention period. Safe to
  // run on every instance: each document is deleted at most once.
  const purge = () =>
    trackJob('purge_documents', purgeExpiredDocuments).catch((err) =>
      logger.error({ err }, 'purge failed'),
    );
  setTimeout(purge, 60_000).unref();
  setInterval(purge, 3_600_000).unref();

  // Every minute: announce scheduled courses and assignments whose time came.
  const announce = () =>
    trackJob('announce_content', announceLiveContent)
      .then(() => trackJob('deadline_reminders', () => remindDeadlines()))
      .catch((err) => logger.error({ err }, 'announce failed'));
  setInterval(announce, 60_000).unref();

  let closing = false;
  const shutdown = (signal: string) => {
    if (closing) return;
    closing = true;
    logger.info({ signal }, 'shutting down');
    endAllStreams();
    server.close(async () => {
      await Promise.allSettled([disconnectDb(), closeRealtime(), closeRedis()]);
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 15_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('unhandledRejection', (err) => logger.error({ err }, 'unhandled rejection'));
}

main().catch((err) => {
  logger.fatal({ err }, 'failed to start');
  process.exit(1);
});
