import type { Types } from 'mongoose';
import multer from 'multer';
import sharp from 'sharp';
import { fileTypeFromBuffer } from 'file-type';
import { AppError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { signUrlToken } from '../lib/crypto.js';
import { getStorage } from '../lib/storage.js';
import { ClassModel } from '../models/class.model.js';
import { CourseModel } from '../models/course.model.js';
import { ImageModel, type Image } from '../models/image.model.js';

export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
const ACCEPTED = ['image/jpeg', 'image/png', 'image/webp'];

/** Output sizes: square photos, wide covers. */
const SIZES = {
  avatar: { width: 256, height: 256 },
  cover: { width: 1200, height: 400 },
  logo: { width: 256, height: 256 },
} as const;
export type ImageKind = keyof typeof SIZES;

/**
 * Checks the real type from the bytes, then decodes and re-encodes the
 * picture at a fixed size. Re-encoding drops metadata (GPS position, camera,
 * names) and anything hidden after the picture data, so only pixels are kept.
 */
export async function storeImage(
  buffer: Buffer,
  kind: ImageKind,
  uploadedBy: string,
): Promise<Image> {
  if (!buffer.length || buffer.length > IMAGE_MAX_BYTES)
    throw new AppError('PAYLOAD_TOO_LARGE', 'Pictures must be at most 5 MB');
  const type = await fileTypeFromBuffer(buffer);
  if (!type || !ACCEPTED.includes(type.mime))
    throw new AppError('FILE_INVALID', 'Only JPEG, PNG or WebP pictures are accepted');
  const { width, height } = SIZES[kind];
  let out: Buffer;
  try {
    out = await sharp(buffer, { limitInputPixels: 40_000_000, failOn: 'error' })
      .rotate()
      // Logos are never cropped: they are fitted on a transparent square.
      .resize(
        width,
        height,
        kind === 'logo'
          ? { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }
          : { fit: 'cover', position: 'attention' },
      )
      .webp({ quality: 80 })
      .toBuffer();
  } catch (err) {
    logger.info({ err }, 'picture could not be read');
    throw new AppError('FILE_INVALID', 'This picture could not be read');
  }
  const storageKey = await getStorage().put(out, 'image/webp', 'images');
  const doc = await ImageModel.create({
    kind,
    storageKey,
    mimeType: 'image/webp',
    size: out.length,
    width,
    height,
    uploadedBy,
  });
  return doc.toObject() as Image;
}

/** Deletes a picture that was replaced or removed. Never throws. */
export async function removeImage(id: Types.ObjectId | string | null | undefined) {
  if (!id) return;
  try {
    const img = await ImageModel.findOneAndDelete({ _id: id }).lean<Image>();
    if (img) await getStorage().remove(img.storageKey);
  } catch (err) {
    logger.error({ err, id: String(id) }, 'picture removal failed');
  }
}

/** A signed URL for a picture, valid about two hours (see the media router). */
export function imageUrl(id: Types.ObjectId | string | null | undefined, now = Date.now()) {
  if (!id) return undefined;
  const halfHour = 30 * 60_000;
  const aligned = Math.floor(now / halfHour) * halfHour;
  return `/api/v1/media/${signUrlToken(`i${String(id)}`, 2 * 3600, aligned)}`;
}

/** Multipart parser for one picture in the "file" field. */
export const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: IMAGE_MAX_BYTES, files: 1, fields: 0, parts: 1 },
}).single('file');

type CoverOwner = { cover?: Types.ObjectId | null } | null;
const coverModel = (kind: 'class' | 'course') =>
  (kind === 'class' ? ClassModel : CourseModel) as unknown as typeof ClassModel;

/** Stores a new cover for a class or course and drops the old one. */
export async function replaceCover(
  kind: 'class' | 'course',
  id: Types.ObjectId,
  file: { buffer: Buffer } | undefined,
  userId: string,
) {
  if (!file)
    throw new AppError('VALIDATION_FAILED', 'No file', [{ path: 'file', message: 'Required' }]);
  const img = await storeImage(file.buffer, 'cover', userId);
  const before = await coverModel(kind)
    .findOneAndUpdate({ _id: id }, { $set: { cover: img._id } })
    .select('cover')
    .lean<CoverOwner>();
  await removeImage(before?.cover);
  return imageUrl(img._id);
}

/** Removes a class's or course's cover. */
export async function clearCover(kind: 'class' | 'course', id: Types.ObjectId) {
  const before = await coverModel(kind)
    .findOneAndUpdate({ _id: id }, { $unset: { cover: 1 } })
    .select('cover')
    .lean<CoverOwner>();
  await removeImage(before?.cover);
}
