import { Router } from 'express';
import { z } from 'zod';
import { verifyUrlToken } from '../../lib/crypto.js';
import { notFound } from '../../lib/errors.js';
import { getStorage } from '../../lib/storage.js';
import { validate } from '../../middleware/validate.js';
import { CourseMediaModel, type CourseMedia } from '../../models/course.model.js';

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
  if (!id || !/^[0-9a-f]{24}$/.test(id)) throw notFound('File');
  const media = await CourseMediaModel.findOne({ _id: { $eq: id } }).lean<CourseMedia>();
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
        ? `attachment; filename="lesson.pdf"; filename*=UTF-8''${encodeURIComponent(media.originalName ?? 'lesson.pdf')}`
        : 'inline',
  });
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
