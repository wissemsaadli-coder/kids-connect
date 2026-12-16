import { Schema, model } from 'mongoose';
import { GRADES } from '@kc/shared';

/** Reference list of subjects, seeded from @kc/shared and editable by admins. */
const subjectSchema = new Schema(
  {
    code: { type: String, required: true, unique: true },
    name: {
      ar: { type: String, required: true },
      fr: { type: String, required: true },
      en: { type: String, required: true },
    },
    grades: { type: [Number], enum: GRADES, default: [] },
    active: { type: Boolean, default: true },
    order: { type: Number, default: 0 },
  },
  { timestamps: true },
);

export const SubjectModel = model('Subject', subjectSchema);
