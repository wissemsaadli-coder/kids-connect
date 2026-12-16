import { Schema, model } from 'mongoose';

/**
 * One row per issued refresh token. Tokens rotate on every use; a reused
 * (already rotated) token revokes its whole family, which stops a stolen
 * token from being used in parallel with the real one.
 */
const refreshTokenSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    tokenHash: { type: String, required: true, unique: true },
    family: { type: String, required: true, index: true },
    expiresAt: { type: Date, required: true },
    revokedAt: Date,
    replacedBy: String,
    ip: String,
    userAgent: { type: String, maxlength: 300 },
  },
  { timestamps: true },
);

// MongoDB deletes expired tokens automatically.
refreshTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const RefreshTokenModel = model('RefreshToken', refreshTokenSchema);
