import { z } from 'zod';
import type { Role } from '../roles.js';
import { objectIdSchema } from './common.js';

/**
 * Everything that can notify someone. The text is built on the client (and
 * in e-mails) from the type and a few plain parameters, so it follows the
 * reader's language.
 */
export const NOTIFICATION_TYPES = [
  'course_published', // student: a course for one of their classes is open
  'assignment_published', // student and parents: new work to do
  'result_published', // student and parents: a mark is out
  'announcement', // students (and parents when asked): a message from the teacher
  'absence', // parents: child marked absent or late
  'join_request', // teacher: a student asks to join a class
  'join_decided', // student: their request was accepted or refused
  'submission_to_grade', // teacher: an attempt needs manual marking
  'teacher_application', // director: a teacher sent an application
  'director_application', // admin: a school director sent an application
  'message', // parent or teacher: a new message (first unread one only)
  'post_pending', // teacher: a student's Home post waits for approval
  'post_decided', // student: their Home post was approved or refused
  'home_comment', // post author: someone commented on their Home post
  'badge_earned', // student and parents: a new badge
  'assignment_due_soon', // student and parents: work not handed in, due within a day
  'assignment_missed', // student and parents: the deadline passed without a hand-in
  'classes_received', // teacher: classes were handed over to them
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/**
 * Types that can also be sent by e-mail, and whether that is on by default.
 * Teacher applications already have their own e-mail, so they are in-app only.
 */
export const EMAIL_NOTIFICATION_DEFAULTS: Partial<Record<NotificationType, boolean>> = {
  course_published: false,
  assignment_published: false,
  result_published: true,
  announcement: true,
  absence: true,
  join_request: true,
  join_decided: false,
  submission_to_grade: false,
  message: true,
  assignment_due_soon: false,
  assignment_missed: true,
  classes_received: true,
};
export const EMAIL_NOTIFICATION_TYPES = NOTIFICATION_TYPES.filter(
  (t) => EMAIL_NOTIFICATION_DEFAULTS[t] !== undefined,
);

/** Who can receive each type (used to show only the switches that matter). */
export const NOTIFICATION_ROLES: Record<NotificationType, readonly Role[]> = {
  course_published: ['student'],
  assignment_published: ['student', 'parent'],
  result_published: ['student', 'parent'],
  announcement: ['student', 'parent', 'teacher'],
  absence: ['parent'],
  join_request: ['teacher'],
  join_decided: ['student'],
  submission_to_grade: ['teacher'],
  teacher_application: ['director', 'admin'],
  director_application: ['admin'],
  message: ['parent', 'teacher'],
  post_pending: ['teacher'],
  post_decided: ['student'],
  home_comment: ['student', 'teacher'],
  badge_earned: ['student', 'parent'],
  assignment_due_soon: ['student', 'parent'],
  assignment_missed: ['student', 'parent'],
  classes_received: ['teacher'],
};

/** Plain values used to build the text. Titles and names only, never secrets. */
export interface NotificationParams {
  title?: string;
  className?: string;
  childName?: string;
  studentName?: string;
  teacherName?: string;
  accepted?: boolean;
  status?: 'absent' | 'late';
  date?: string;
  /** For messages: who wrote (the text itself is never copied into notices or e-mails). */
  senderName?: string;
  /** For badges: the badge code (its name is translated on the client). */
  badge?: string;
}

export interface NotificationItem {
  id: string;
  type: NotificationType;
  params: NotificationParams;
  link?: string;
  read: boolean;
  createdAt: string;
}

export const notificationListQuerySchema = z.object({
  before: objectIdSchema.optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  unread: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});

export const markReadSchema = z.union([
  z.object({ all: z.literal(true) }).strict(),
  z.object({ ids: z.array(objectIdSchema).min(1).max(100) }).strict(),
]);
export type MarkReadInput = z.infer<typeof markReadSchema>;

/** E-mail switches; a missing key keeps the default. */
export const notificationPrefsSchema = z
  .object(
    Object.fromEntries(EMAIL_NOTIFICATION_TYPES.map((t) => [t, z.boolean().optional()])) as Record<
      NotificationType,
      z.ZodOptional<z.ZodBoolean>
    >,
  )
  .strict();
export type NotificationPrefsInput = Partial<Record<NotificationType, boolean>>;

/* ------------------------------ Announcements ------------------------------ */

export const ANNOUNCEMENT_TITLE_MAX = 120;
export const ANNOUNCEMENT_BODY_MAX = 2000;

export const announcementCreateSchema = z
  .object({
    classes: z.array(objectIdSchema).min(1).max(20),
    title: z.string().trim().min(2).max(ANNOUNCEMENT_TITLE_MAX),
    body: z.string().trim().min(1).max(ANNOUNCEMENT_BODY_MAX),
    /** Also show it to the students' linked parents. */
    parents: z.boolean().default(true),
  })
  .strict();
export type AnnouncementCreateInput = z.infer<typeof announcementCreateSchema>;

export const announcementListQuerySchema = z.object({
  class: objectIdSchema.optional(),
  /** For parents: one child's feed. */
  child: objectIdSchema.optional(),
  before: objectIdSchema.optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
