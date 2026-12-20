import { Schema, model, type InferSchemaType, type Types } from 'mongoose';
import { BADGE_CODES } from '@kc/shared';

/** A badge a student has earned. Badges are never taken back. */
const studentBadgeSchema = new Schema({
  student: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  badge: { type: String, enum: BADGE_CODES, required: true },
  earnedAt: { type: Date, required: true },
});
studentBadgeSchema.index({ student: 1, badge: 1 }, { unique: true });
export type StudentBadge = InferSchemaType<typeof studentBadgeSchema> & { _id: Types.ObjectId };
export const StudentBadgeModel = model('StudentBadge', studentBadgeSchema);
