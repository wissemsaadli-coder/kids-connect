import { Router } from 'express';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { verifyUrlToken } from '../../lib/crypto.js';
import { notFound } from '../../lib/errors.js';
import { getStorage } from '../../lib/storage.js';
import { validate } from '../../middleware/validate.js';
import { AssignmentMediaModel, type AssignmentMedia } from '../../models/assignment.model.js';
import { CourseMediaModel, type CourseMedia } from '../../models/course.model.js';
import { HomeMediaModel, type HomeMedia } from '../../models/home.model.js';
import { ImageModel, type Image } from '../../models/image.model.js';

/**
 * Serves lesson files from short-lived signed URLs (see mediaUrl), so <img>
 * and <video> can load them without the access token. A URL only opens the
 * one file it was signed for, for about two hours.
 */
export const mediaRouter = Router();

const tokenParams = z.object({
  token: z
    .string()
    .max(200)
    .regex(/^[\w.-]+$/),
});

mediaRouter.get('/:token', validate({ params: tokenParams }), async (req, res) => {
  const { token } = req.valid.params as { token: string };
  const id = verifyUrlToken(token);
  // Assignment files are signed as "a" + id, Home post files as "h" + id,
  // photos and covers as "i" + id, lesson files as the bare id.
  const m = id ? /^([ahi]?)([0-9a-f]{24})$/.exec(id) : null;
  if (!m) throw notFound('File');
  const media: {
    mimeType: string;
    storageKey: string;
    kind: string;
    originalName?: string | null;
  } | null =
    m[1] === 'a'
      ? await AssignmentMediaModel.findOne({ _id: { $eq: m[2] } }).lean<AssignmentMedia>()
      : m[1] === 'h'
        ? await HomeMediaModel.findOne({ _id: { $eq: m[2] } }).lean<HomeMedia>()
        : m[1] === 'i'
          ? await ImageModel.findOne({ _id: { $eq: m[2] } })
              .lean<Image>()
              .then((i) => (i ? { ...i, kind: 'image' } : null))
          : await CourseMediaModel.findOne({ _id: { $eq: m[2] } }).lean<CourseMedia>();
  if (!media) throw notFound('File');
  const data = await getStorage().get(media.storageKey);
  const total = data.length;
  res.set({
    'Content-Type': media.mimeType,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, max-age=3600',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'X-Content-Type-Options': 'nosniff',
    'Content-Disposition':
      media.kind === 'file'
        ? `attachment; filename="document.pdf"; filename*=UTF-8''${encodeURIComponent(media.originalName ?? 'document.pdf')}`
        : 'inline',
  });
  if (env.CROSS_SITE_MEDIA) res.set('Cross-Origin-Resource-Policy', 'cross-origin');
  // Byte ranges let videos start playing and seek without downloading everything.
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
  if (range && (range[1] || range[2])) {
    let start = range[1] ? Number(range[1]) : total - Number(range[2]);
    let end = range[1] && range[2] ? Number(range[2]) : total - 1;
    start = Math.max(0, start);
    end = Math.min(end, total - 1);
    if (start > end || start >= total) {
      res.status(416).set('Content-Range', `bytes */${total}`).end();
      return;
    }
    res.status(206).set({
      'Content-Range': `bytes ${start}-${end}/${total}`,
      'Content-Length': String(end - start + 1),
    });
    res.end(data.subarray(start, end + 1));
    return;
  }
  res.set('Content-Length', String(total));
  res.end(data);
});
