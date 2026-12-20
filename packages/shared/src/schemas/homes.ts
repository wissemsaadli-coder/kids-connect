import { z } from 'zod';
import { objectIdSchema } from './common.js';

/**
 * Homes: class walls. A Home belongs to one teacher and groups one or more of
 * that teacher's classes. Students of those classes read it, post (after the
 * teacher approves), react and comment. Linked parents only read it.
 */
export const HOME_NAME_MAX = 60;
export const HOME_DESCRIPTION_MAX = 300;
export const POST_TEXT_MAX = 2000;
export const COMMENT_TEXT_MAX = 500;
export const POST_MEDIA_MAX = 4;
export const MAX_CLASSES_PER_HOME = 20;

export const REACTION_TYPES = ['like', 'love', 'haha', 'wow', 'sad', 'bravo'] as const;
export type ReactionType = (typeof REACTION_TYPES)[number];
export const REACTION_EMOJI: Record<ReactionType, string> = {
  like: '👍',
  love: '❤️',
  haha: '😄',
  wow: '😮',
  sad: '😢',
  bravo: '👏',
};

export const POST_STATUSES = ['pending', 'approved', 'rejected'] as const;
export type PostStatus = (typeof POST_STATUSES)[number];

export const REPORT_REASONS = ['unkind', 'unsafe', 'personal_info', 'spam', 'other'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

const name = z.string().trim().min(2).max(HOME_NAME_MAX);
const description = z.string().trim().max(HOME_DESCRIPTION_MAX);
const classIds = z.array(objectIdSchema).min(1).max(MAX_CLASSES_PER_HOME);

export const createHomeSchema = z
  .object({
    name,
    description: description.optional(),
    classes: classIds,
    commentApproval: z.boolean().default(false),
  })
  .strict();
export type CreateHomeInput = z.infer<typeof createHomeSchema>;

export const updateHomeSchema = z
  .object({
    name: name.optional(),
    description: description.optional(),
    classes: classIds.optional(),
    commentApproval: z.boolean().optional(),
  })
  .strict();
export type UpdateHomeInput = z.infer<typeof updateHomeSchema>;

export const createPostSchema = z
  .object({
    text: z.string().trim().max(POST_TEXT_MAX).default(''),
    media: z.array(objectIdSchema).max(POST_MEDIA_MAX).default([]),
  })
  .strict()
  .refine((p) => p.text.length > 0 || p.media.length > 0, { message: 'Write something' });
export type CreatePostInput = z.infer<typeof createPostSchema>;

export const postsQuerySchema = z.object({
  /** feed: approved posts (pinned first); pending: the approval queue; mine: my own posts. */
  view: z.enum(['feed', 'pending', 'mine']).default('feed'),
  before: objectIdSchema.optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const decisionSchema = z
  .object({
    approve: z.boolean(),
    reason: z.string().trim().max(200).optional(),
  })
  .strict();

export const pinSchema = z.object({ pinned: z.boolean() }).strict();
export const reactionSchema = z.object({ type: z.enum(REACTION_TYPES) }).strict();
export const commentSchema = z
  .object({ text: z.string().trim().min(1).max(COMMENT_TEXT_MAX) })
  .strict();
export const muteSchema = z.object({ student: objectIdSchema, muted: z.boolean() }).strict();

export const reportSchema = z
  .object({
    targetType: z.enum(['post', 'comment']),
    target: objectIdSchema,
    reason: z.enum(REPORT_REASONS),
    note: z.string().trim().max(300).optional(),
  })
  .strict();
export type ReportInput = z.infer<typeof reportSchema>;

export const resolveReportSchema = z
  .object({
    /** remove: delete the reported post or comment; dismiss: keep it. */
    action: z.enum(['remove', 'dismiss']),
  })
  .strict();

export interface HomePerson {
  id: string;
  firstName: string;
  lastName: string;
  role: 'teacher' | 'student' | 'director' | 'admin';
}

export interface HomeSummary {
  id: string;
  name: string;
  description?: string;
  teacher: { id: string; firstName: string; lastName: string };
  classes: { id: string; name: string }[];
  commentApproval: boolean;
  /** For parents: which of their children are in it. */
  children?: string[];
  /** For moderators. */
  pending?: number;
  openReports?: number;
}

export interface HomeDetail extends HomeSummary {
  canModerate: boolean;
  canManage: boolean;
  canPost: boolean;
  canReact: boolean;
  muted: boolean;
  /** For moderators: students of the Home's classes, with whether each is muted. */
  students?: { id: string; firstName: string; lastName: string; muted: boolean }[];
}

export interface HomeMediaItem {
  id: string;
  kind: 'image' | 'video';
  url: string;
}

export interface PostItem {
  id: string;
  author: HomePerson;
  text: string;
  media: HomeMediaItem[];
  status: PostStatus;
  rejectReason?: string;
  pinned: boolean;
  reactions: Record<ReactionType, number>;
  myReaction?: ReactionType;
  commentCount: number;
  createdAt: string;
  mine: boolean;
}

export interface CommentItem {
  id: string;
  author: HomePerson;
  text: string;
  status: PostStatus;
  createdAt: string;
  mine: boolean;
}

export interface ReportItem {
  id: string;
  home: { id: string; name: string };
  targetType: 'post' | 'comment';
  target: string;
  /** The reported text, so the moderator can judge it without opening the wall. */
  excerpt: string;
  author: HomePerson;
  reason: ReportReason;
  note?: string;
  createdAt: string;
}
