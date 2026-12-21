import { z } from 'zod';
import { SettingModel } from '../models/setting.model.js';
import { AppError } from '../lib/errors.js';

/**
 * Platform settings live in MongoDB so admins can change them without a
 * deploy. Every key has a schema and a default; unknown keys are refused.
 * Secrets never live here: they stay in environment variables.
 */
export const SETTINGS_SCHEMA = z.object({
  maintenanceMode: z.boolean(),
  parentSignupOpen: z.boolean(),
  teacherSignupOpen: z.boolean(),
  directorSignupOpen: z.boolean(),
  loginMaxAttempts: z.number().int().min(3).max(20),
  loginLockMinutes: z.number().int().min(1).max(1440),
  maxParentsPerChild: z.number().int().min(1).max(4),
  uploadMaxMb: z.number().int().min(1).max(500),
  defaultMaxScore: z.number().int().min(1).max(100),
  homePostsRequireApproval: z.boolean(),
  teacherDocumentsRetentionDays: z.number().int().min(1).max(3650),
  messagingEnabled: z.boolean(),
  rewardsEnabled: z.boolean(),
  /** Admins and directors must use two-step sign-in. */
  twoFactorRequired: z.boolean(),
});
export type Settings = z.infer<typeof SETTINGS_SCHEMA>;
export type SettingKey = keyof Settings;

export const DEFAULT_SETTINGS: Settings = {
  maintenanceMode: false,
  parentSignupOpen: true,
  teacherSignupOpen: true,
  directorSignupOpen: true,
  loginMaxAttempts: 5,
  loginLockMinutes: 15,
  maxParentsPerChild: 2,
  uploadMaxMb: 50,
  defaultMaxScore: 20,
  homePostsRequireApproval: true,
  teacherDocumentsRetentionDays: 90,
  messagingEnabled: true,
  rewardsEnabled: true,
  twoFactorRequired: true,
};

export const settingsPatchSchema = SETTINGS_SCHEMA.partial().strict();

const CACHE_MS = 15_000;
let cache: { value: Settings; at: number } | undefined;

export async function getSettings(): Promise<Settings> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.value;
  const rows = await SettingModel.find({}, { key: 1, value: 1 }).lean();
  const merged: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const row of rows) {
    if (row.key in DEFAULT_SETTINGS) merged[row.key] = row.value;
  }
  // Fall back to defaults for any value that no longer matches its schema.
  const parsed = SETTINGS_SCHEMA.safeParse(merged);
  const value = parsed.success ? parsed.data : DEFAULT_SETTINGS;
  cache = { value, at: Date.now() };
  return value;
}

export async function updateSettings(patch: Partial<Settings>, actorId: string) {
  const ops = Object.entries(patch).map(([key, value]) => ({
    updateOne: {
      filter: { key },
      update: { $set: { key, value, updatedBy: actorId } },
      upsert: true,
    },
  }));
  if (ops.length) await SettingModel.bulkWrite(ops);
  clearSettingsCache();
  return getSettings();
}

export function clearSettingsCache() {
  cache = undefined;
}

/**
 * Refuses a file over the limit for its kind or over the admin's platform-wide
 * limit ("uploadMaxMb"), whichever is lower.
 */
export async function assertUploadSize(bytes: number, kindMax: number): Promise<void> {
  const { uploadMaxMb } = await getSettings();
  const max = Math.min(kindMax, uploadMaxMb * 1024 * 1024);
  if (bytes > max)
    throw new AppError(
      'PAYLOAD_TOO_LARGE',
      `This kind of file can be at most ${Math.floor((max / 1024 / 1024) * 10) / 10} MB`,
      [{ path: 'file', message: `max ${max}` }],
    );
}
