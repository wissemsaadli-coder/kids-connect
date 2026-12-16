import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import { fileTypeFromBuffer } from 'file-type';
import {
  ALLOWED_DOCUMENT_MIME,
  DOCUMENT_MAX_BYTES,
  MAX_DOCUMENTS_PER_APPLICATION,
  type TeacherDocumentType,
} from '@kc/shared';
import { AppError, notFound } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { getStorage } from '../lib/storage.js';
import { TeacherDocumentModel, type TeacherDocument } from '../models/teacherDocument.model.js';
import { audit } from './audit.service.js';
import { getSettings } from './settings.service.js';

const EXT: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

/** Keeps a short, safe display name: letters, digits, dot, dash, underscore and spaces. */
function safeName(name: string | undefined, mime: string): string {
  const base = (name ?? 'document')
    .normalize('NFKC')
    .replace(/\.[^.]*$/, '')
    .replace(/[^\p{L}\p{N} ._-]/gu, '')
    .trim()
    .slice(0, 80);
  return `${base || 'document'}.${EXT[mime]}`;
}

/**
 * Stores one document. The real type is read from the file's bytes, never
 * from the name or the browser's Content-Type, and only PDF and common
 * image formats are accepted. Uploading a type again replaces the old file.
 */
export async function storeDocument(
  req: Request,
  teacherId: string,
  type: TeacherDocumentType,
  file: { buffer: Buffer; originalname?: string },
) {
  const settings = await getSettings();
  const maxBytes = Math.min(DOCUMENT_MAX_BYTES, settings.uploadMaxMb * 1024 * 1024);
  if (file.buffer.length === 0 || file.buffer.length > maxBytes) {
    throw new AppError(
      'PAYLOAD_TOO_LARGE',
      `Files must be at most ${Math.floor(maxBytes / 1024 / 1024)} MB`,
    );
  }
  const detected = await fileTypeFromBuffer(file.buffer);
  if (!detected || !(ALLOWED_DOCUMENT_MIME as readonly string[]).includes(detected.mime)) {
    throw new AppError('FILE_INVALID', 'Only PDF, JPEG, PNG or WebP files are accepted');
  }

  const existing = await TeacherDocumentModel.find({
    teacher: teacherId,
    deletedAt: { $exists: false },
  }).lean<TeacherDocument[]>();
  const sameType = existing.filter((d) => d.type === type);
  if (existing.length - sameType.length >= MAX_DOCUMENTS_PER_APPLICATION) {
    throw new AppError('CONFLICT', 'Too many documents');
  }

  const storage = getStorage();
  const storageKey = await storage.put(file.buffer, detected.mime, 'teacher-docs');
  const doc = await TeacherDocumentModel.create({
    teacher: teacherId,
    type,
    storageKey,
    mimeType: detected.mime as (typeof ALLOWED_DOCUMENT_MIME)[number],
    size: file.buffer.length,
    originalName: safeName(file.originalname, detected.mime),
    sha256: createHash('sha256').update(file.buffer).digest('hex'),
  });
  for (const old of sameType) await removeDocument(old);
  await audit(req, {
    action: 'teacher.document_uploaded',
    actorId: req.user?.id,
    targetType: 'teacherDocument',
    targetId: String(doc._id),
    meta: { type, size: doc.size, mime: doc.mimeType },
  });
  return doc.toObject() as TeacherDocument;
}

/** Deletes the file and the record. */
export async function removeDocument(doc: TeacherDocument) {
  await getStorage().remove(doc.storageKey);
  await TeacherDocumentModel.deleteOne({ _id: doc._id });
}

export async function listDocuments(teacherId: string) {
  return TeacherDocumentModel.find({ teacher: teacherId })
    .sort({ createdAt: 1 })
    .lean<TeacherDocument[]>();
}

/**
 * Sends a document to an authorised viewer. Headers stop the browser from
 * guessing the type, caching it, or running anything inside it.
 */
export async function sendDocument(req: Request, res: Response, teacherId: string, docId: string) {
  const doc = await TeacherDocumentModel.findOne({
    _id: { $eq: docId },
    teacher: teacherId,
  }).lean<TeacherDocument>();
  if (!doc || doc.deletedAt) throw notFound('Document');
  const data = await getStorage().get(doc.storageKey);
  await audit(req, {
    action: 'teacher.document_viewed',
    actorId: req.user?.id,
    targetType: 'teacherDocument',
    targetId: docId,
  });
  res.set({
    'Content-Type': doc.mimeType,
    'Content-Length': String(data.length),
    'Content-Disposition': `inline; filename="document.${EXT[doc.mimeType]}"`,
    'Cache-Control': 'no-store',
    'Content-Security-Policy':
      "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
    'X-Content-Type-Options': 'nosniff',
  });
  res.send(data);
}

/** Starts the retention clock for every document of a decided application. */
export async function markDecided(teacherId: string) {
  await TeacherDocumentModel.updateMany(
    { teacher: teacherId, decidedAt: { $exists: false } },
    { $set: { decidedAt: new Date() } },
  );
}

/**
 * Deletes document files whose retention period after the decision has
 * passed (personal data minimisation, Loi organique 2004-63). The record is
 * kept, marked deleted, as evidence that documents were checked.
 */
export async function purgeExpiredDocuments(now = new Date()) {
  const { teacherDocumentsRetentionDays } = await getSettings();
  const cutoff = new Date(now.getTime() - teacherDocumentsRetentionDays * 86_400_000);
  const due = await TeacherDocumentModel.find({
    decidedAt: { $lte: cutoff },
    deletedAt: { $exists: false },
  })
    .limit(500)
    .lean<TeacherDocument[]>();
  let purged = 0;
  for (const doc of due) {
    try {
      await getStorage().remove(doc.storageKey);
      await TeacherDocumentModel.updateOne({ _id: doc._id }, { $set: { deletedAt: new Date() } });
      purged += 1;
    } catch (err) {
      logger.error({ err, doc: String(doc._id) }, 'document purge failed');
    }
  }
  if (purged) {
    await audit(undefined, { action: 'teacher.documents_purged', meta: { count: purged } });
  }
  return purged;
}
