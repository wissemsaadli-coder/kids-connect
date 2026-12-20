import { z } from 'zod';
import { objectIdSchema } from './common.js';

/** Parent–teacher messages, always about one child. */
export const MESSAGE_MAX = 2000;

export const startConversationSchema = z
  .object({
    /** The child the conversation is about. */
    student: objectIdSchema,
    /** The teacher (for a parent) or the parent (for a teacher). */
    with: objectIdSchema,
  })
  .strict();
export type StartConversationInput = z.infer<typeof startConversationSchema>;

export const sendMessageSchema = z
  .object({ body: z.string().trim().min(1).max(MESSAGE_MAX) })
  .strict();

export const messagesQuerySchema = z.object({
  before: objectIdSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

export interface ConversationSummary {
  id: string;
  student: { id: string; firstName: string; lastName: string };
  other: { id: string; firstName: string; lastName: string; role: 'parent' | 'teacher' };
  lastMessage?: { body: string; at: string; mine: boolean };
  unread: number;
  /** False once the parent link or the teacher's class membership is gone. */
  canWrite: boolean;
}

export interface MessageItem {
  id: string;
  body: string;
  mine: boolean;
  createdAt: string;
}

export interface MessageContact {
  user: { id: string; firstName: string; lastName: string; role: 'parent' | 'teacher' };
  student: { id: string; firstName: string; lastName: string };
  /** Classes the child shares with the teacher. */
  classes: string[];
  conversation?: string;
}
