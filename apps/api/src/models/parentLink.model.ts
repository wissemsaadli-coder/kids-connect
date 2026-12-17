import { Schema, model, type InferSchemaType, type Types } from 'mongoose';

const parentLinkSchema = new Schema(
  {
    parent: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    student: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    via: { type: String, enum: ['key', 'created'], required: true },
  },
  { timestamps: true },
);
parentLinkSchema.index({ parent: 1, student: 1 }, { unique: true });

export type ParentLink = InferSchemaType<typeof parentLinkSchema> & {
  _id: Types.ObjectId;
  createdAt: Date;
};
export const ParentLinkModel = model('ParentLink', parentLinkSchema);
