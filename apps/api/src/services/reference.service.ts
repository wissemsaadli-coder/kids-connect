import { DEFAULT_SUBJECTS } from '@kc/shared';
import { AppError } from '../lib/errors.js';
import { SubjectModel } from '../models/subject.model.js';

/** Inserts missing default subjects; never overwrites admin edits. */
export async function ensureReferenceData() {
  await SubjectModel.bulkWrite(
    DEFAULT_SUBJECTS.map((s, i) => ({
      updateOne: {
        filter: { code: s.code },
        update: { $setOnInsert: { ...s, order: i, active: true } },
        upsert: true,
      },
    })),
  );
}

/**
 * Checks subject codes against the subjects list. New work must use a subject
 * that is shown (active); edits may keep a subject the admin has since hidden.
 */
export async function assertSubjects(codes: string[] | undefined, activeOnly: boolean) {
  if (!codes?.length) return;
  const unique = [...new Set(codes)];
  const filter: Record<string, unknown> = { code: { $in: unique } };
  if (activeOnly) filter.active = true;
  if ((await SubjectModel.countDocuments(filter)) !== unique.length)
    throw new AppError('VALIDATION_FAILED', 'Unknown subject');
}
