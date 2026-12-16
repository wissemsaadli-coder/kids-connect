import { AppError } from '../lib/errors.js';
import { generateOpaqueToken, sha256 } from '../lib/tokens.js';
import { EmailTokenModel, type EmailTokenPurpose } from '../models/emailToken.model.js';

const TTL_MS: Record<EmailTokenPurpose, number> = {
  verify_email: 24 * 3_600_000,
  reset_password: 3_600_000,
};

/** Creates a single-use token and invalidates older unused ones of the same purpose. */
export async function createEmailToken(userId: string, purpose: EmailTokenPurpose) {
  await EmailTokenModel.updateMany(
    { user: userId, purpose, usedAt: { $exists: false } },
    { $set: { usedAt: new Date() } },
  );
  const token = generateOpaqueToken();
  await EmailTokenModel.create({
    user: userId,
    purpose,
    tokenHash: sha256(token),
    expiresAt: new Date(Date.now() + TTL_MS[purpose]),
  });
  return token;
}

/** Atomically marks the token used and returns its user id, or throws TOKEN_INVALID. */
export async function consumeEmailToken(
  token: string,
  purpose: EmailTokenPurpose,
): Promise<string> {
  const row = await EmailTokenModel.findOneAndUpdate(
    {
      tokenHash: { $eq: sha256(token) },
      purpose,
      usedAt: { $exists: false },
      expiresAt: { $gt: new Date() },
    },
    { $set: { usedAt: new Date() } },
  );
  if (!row) throw new AppError('TOKEN_INVALID', 'This link is invalid or has expired');
  return String(row.user);
}
