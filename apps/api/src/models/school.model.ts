import { Schema, model, type InferSchemaType, type Types } from 'mongoose';
import { GOVERNORATE_CODES, SCHOOL_TYPES } from '@kc/shared';
import { imageUrl } from '../services/images.service.js';

const schoolSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 150 },
    nameAr: { type: String, trim: true, maxlength: 150 },
    type: { type: String, enum: SCHOOL_TYPES, required: true },
    governorate: { type: String, enum: GOVERNORATE_CODES, required: true, index: true },
    delegation: { type: String, required: true, trim: true, maxlength: 80 },
    /** Regional education directorate (المندوبية الجهوية للتربية). */
    regionalDirectorate: { type: String, trim: true, maxlength: 120 },
    phone: { type: String, trim: true, maxlength: 20 },
    address: { type: String, trim: true, maxlength: 200 },
    logo: { type: Schema.Types.ObjectId, ref: 'Image' },
    code: { type: String, trim: true, maxlength: 20 },
    active: { type: Boolean, default: true, index: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);

schoolSchema.index(
  { code: 1 },
  { unique: true, partialFilterExpression: { code: { $type: 'string' } } },
);
schoolSchema.index({ name: 'text', nameAr: 'text', delegation: 'text' });

export type School = InferSchemaType<typeof schoolSchema> & { _id: Types.ObjectId };
export const SchoolModel = model('School', schoolSchema);

export function toPublicSchool(s: School) {
  return {
    id: String(s._id),
    name: s.name,
    nameAr: s.nameAr ?? undefined,
    type: s.type,
    governorate: s.governorate,
    delegation: s.delegation,
    code: s.code ?? undefined,
    regionalDirectorate: s.regionalDirectorate ?? undefined,
    phone: s.phone ?? undefined,
    address: s.address ?? undefined,
    logoUrl: imageUrl(s.logo),
    active: s.active,
  };
}
