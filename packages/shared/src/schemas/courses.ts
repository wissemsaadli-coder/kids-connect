import { z } from 'zod';
import { SUBJECT_CODES } from '../reference/subjects.js';
import { gradeSchema } from './classes.js';
import { objectIdSchema } from './common.js';

export const COURSE_STATUSES = ['draft', 'published'] as const;
export type CourseStatus = (typeof COURSE_STATUSES)[number];

/** Limits that keep one course document and one lesson small and fast to load. */
export const MAX_CHAPTERS = 40;
export const MAX_LESSONS_PER_CHAPTER = 40;
export const MAX_BLOCKS_PER_LESSON = 60;
export const MAX_CLASSES_PER_COURSE = 20;

/** Uploaded lesson media. The type is read from the file's bytes on the server. */
export const MEDIA_KINDS = ['image', 'video', 'file'] as const;
export type MediaKind = (typeof MEDIA_KINDS)[number];
export const MEDIA_MIME: Record<MediaKind, readonly string[]> = {
  image: ['image/jpeg', 'image/png', 'image/webp'],
  video: ['video/mp4', 'video/webm'],
  file: ['application/pdf'],
};
export const MEDIA_MAX_BYTES: Record<MediaKind, number> = {
  image: 5 * 1024 * 1024,
  video: 50 * 1024 * 1024,
  file: 20 * 1024 * 1024,
};
export function mediaKindOf(mime: string): MediaKind | undefined {
  return MEDIA_KINDS.find((k) => MEDIA_MIME[k].includes(mime));
}

/**
 * Reads the 11-character video id from a YouTube link (watch, youtu.be,
 * shorts or embed). Only the id is stored; the player uses youtube-nocookie.
 */
export function youtubeId(input: string): string | undefined {
  const s = input.trim();
  if (/^[\w-]{11}$/.test(s)) return s;
  let url: URL;
  try {
    url = new URL(s);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
  const host = url.hostname.replace(/^(www\.|m\.)/, '');
  let id: string | null | undefined;
  if (host === 'youtu.be') id = url.pathname.slice(1);
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    id =
      url.pathname === '/watch'
        ? url.searchParams.get('v')
        : url.pathname.match(/^\/(?:embed|shorts|live)\/([\w-]{11})/)?.[1];
  }
  return id && /^[\w-]{11}$/.test(id) ? id : undefined;
}

const httpsUrl = z
  .string()
  .trim()
  .max(500)
  .refine((v) => {
    try {
      return new URL(v).protocol === 'https:';
    } catch {
      return false;
    }
  }, 'Must be an https:// link');

export const blockSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('heading'), text: z.string().trim().min(1).max(200) }),
  z.object({ type: z.literal('text'), text: z.string().trim().min(1).max(10_000) }),
  z.object({
    type: z.literal('image'),
    media: objectIdSchema,
    caption: z.string().trim().max(200).optional(),
  }),
  z.object({ type: z.literal('video'), media: objectIdSchema }),
  z.object({
    type: z.literal('file'),
    media: objectIdSchema,
    label: z.string().trim().max(120).optional(),
  }),
  z.object({
    type: z.literal('youtube'),
    videoId: z.string().transform((v, ctx) => {
      const id = youtubeId(v);
      if (!id) ctx.addIssue({ code: 'custom', message: 'Not a YouTube link' });
      return id ?? '';
    }),
  }),
  z.object({
    type: z.literal('link'),
    url: httpsUrl,
    label: z.string().trim().max(120).optional(),
  }),
]);
export type LessonBlock = z.infer<typeof blockSchema>;
export type LessonBlockType = LessonBlock['type'];
export const BLOCK_TYPES = [
  'heading',
  'text',
  'image',
  'video',
  'youtube',
  'file',
  'link',
] as const satisfies readonly LessonBlockType[];

const title = z.string().trim().min(1).max(120);

const courseFields = {
  title: z.string().trim().min(2).max(120),
  description: z.string().trim().max(1000).optional(),
  subject: z.enum(SUBJECT_CODES as [string, ...string[]]),
  grade: gradeSchema,
  classes: z.array(objectIdSchema).min(1).max(MAX_CLASSES_PER_COURSE),
};
export const createCourseSchema = z.object(courseFields);
export type CreateCourseInput = z.infer<typeof createCourseSchema>;

export const updateCourseSchema = z
  .object({
    ...courseFields,
    status: z.enum(COURSE_STATUSES),
    /** When a published course becomes visible to students; null = at once. */
    publishAt: z.iso.datetime({ offset: true }).nullable(),
  })
  .partial();
export type UpdateCourseInput = z.infer<typeof updateCourseSchema>;

export const listCoursesQuerySchema = z.object({
  classId: objectIdSchema.optional(),
  /** Parents: the linked child whose courses to list. */
  child: objectIdSchema.optional(),
});

export const chapterSchema = z.object({ title });
export const createLessonSchema = z.object({ chapterId: objectIdSchema, title });
export const saveLessonSchema = z.object({
  title,
  blocks: z.array(blockSchema).max(MAX_BLOCKS_PER_LESSON),
});
export type SaveLessonInput = z.infer<typeof saveLessonSchema>;

/** The whole outline in its new order. It must hold exactly the course's chapters and lessons. */
export const outlineSchema = z.object({
  chapters: z
    .array(
      z.object({
        id: objectIdSchema,
        lessons: z.array(objectIdSchema).max(MAX_LESSONS_PER_CHAPTER),
      }),
    )
    .max(MAX_CHAPTERS),
});
export type OutlineInput = z.infer<typeof outlineSchema>;
