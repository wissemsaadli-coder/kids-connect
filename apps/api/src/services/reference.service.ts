import { DEFAULT_SUBJECTS } from '@kc/shared';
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
