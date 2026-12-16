import { Schema, model, type InferSchemaType, type Types } from 'mongoose';
import { ALLOWED_DOCUMENT_MIME, TEACHER_DOCUMENT_TYPES } from '@kc/shared';

/**
 * Metadata of a document a teacher uploaded to prove their employment.
 * The file itself is in private storage under a random key; it is never
 * served from a public URL. After the retention period following the
 * review decision, the file is deleted and only this record remains.
 */
const teacherDocumentSchema = new Schema(
  {
    teacher: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    type: { type: String, enum: TEACHER_DOCUMENT_TYPES, required: true },
    storageKey: { type: String, required: true },
    mimeType: { type: String, enum: ALLOWED_DOCUMENT_MIME, required: true },
    size: { type: Number, required: true },
    originalName: { type: String, maxlength: 120 },
    sha256: { type: String, required: true },
    /** Set when the application is approved or rejected; starts the retention clock. */
    decidedAt: { type: Date, index: true },
    deletedAt: Date,
  },
  { timestamps: true },
);
teacherDocumentSchema.index({ teacher: 1, type: 1 });

export type TeacherDocument = InferSchemaType<typeof teacherDocumentSchema> & {
  _id: Types.ObjectId;
};
export const TeacherDocumentModel = model('TeacherDocument', teacherDocumentSchema);

export function toPublicDocument(d: TeacherDocument) {
  return {
    id: String(d._id),
    type: d.type,
    mimeType: d.mimeType,
    size: d.size,
    originalName: d.originalName ?? undefined,
    uploadedAt: d.createdAt,
    deleted: Boolean(d.deletedAt),
  };
}
