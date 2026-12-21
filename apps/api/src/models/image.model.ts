import { Schema, model, type InferSchemaType, type Types } from 'mongoose';

/**
 * A profile photo or a class or course cover. Uploads are re-encoded on
 * the server (see images.service), so what is stored is always a clean
 * WebP picture without metadata.
 */
const imageSchema = new Schema(
  {
    kind: { type: String, enum: ['avatar', 'cover', 'logo'], required: true },
    storageKey: { type: String, required: true },
    mimeType: { type: String, enum: ['image/webp'], required: true },
    size: { type: Number, required: true },
    width: Number,
    height: Number,
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  },
  { timestamps: true },
);

export type Image = InferSchemaType<typeof imageSchema> & { _id: Types.ObjectId };
export const ImageModel = model('Image', imageSchema);
