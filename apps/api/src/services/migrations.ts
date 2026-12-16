import { logger } from '../lib/logger.js';
import { UserModel } from '../models/user.model.js';

/**
 * Idempotent data migrations, run at start-up and by the seed script.
 *
 * Phase 2 added e-mail verification. Accounts created before it have no
 * `emailVerifiedAt` field at all (new sign-ups store `null` until they
 * confirm), so they are treated as verified from their creation date and
 * keep signing in.
 */
export async function runMigrations() {
  const res = await UserModel.updateMany(
    { email: { $exists: true }, emailVerifiedAt: { $exists: false } },
    [{ $set: { emailVerifiedAt: { $ifNull: ['$createdAt', '$$NOW'] } } }],
    { updatePipeline: true },
  );
  if (res.modifiedCount) {
    logger.info({ count: res.modifiedCount }, 'migration: marked existing e-mails as verified');
  }
}
