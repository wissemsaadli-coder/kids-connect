import { z } from 'zod';
import { emailSchema, languageSchema, nameSchema, passwordSchema, phoneSchema } from './auth.js';
import { objectIdSchema } from './common.js';
import { ANNOUNCEMENT_BODY_MAX, ANNOUNCEMENT_TITLE_MAX } from './notifications.js';

/** Admins name the school; directors always get their own. */
export const schoolScopeQuerySchema = z.object({ schoolId: objectIdSchema.optional() });

/** A director removes a teacher who left the school, or takes them back. */
export const teacherStatusSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('suspended'), reason: z.string().trim().min(3).max(300) }).strict(),
  z.object({ status: z.literal('active') }).strict(),
]);
export type TeacherStatusInput = z.infer<typeof teacherStatusSchema>;

/** A message from the director to the whole school. */
export const schoolAnnouncementSchema = z
  .object({
    title: z.string().trim().min(2).max(ANNOUNCEMENT_TITLE_MAX),
    body: z.string().trim().min(1).max(ANNOUNCEMENT_BODY_MAX),
    /** Also show it to the pupils' linked parents. */
    parents: z.boolean().default(true),
    /** Admins only: which school. */
    schoolId: objectIdSchema.optional(),
  })
  .strict();
export type SchoolAnnouncementInput = z.infer<typeof schoolAnnouncementSchema>;

/** A school director asks for an account and proves who they are, like teachers do. */
export const directorRegisterSchema = z.object({
  firstName: nameSchema,
  lastName: nameSchema,
  email: emailSchema,
  phone: phoneSchema,
  password: passwordSchema,
  language: languageSchema.default('ar'),
  schoolId: objectIdSchema,
  acceptTerms: z.literal(true),
});
export type DirectorRegisterInput = z.infer<typeof directorRegisterSchema>;

/** What an admin can correct on someone's account. */
export const adminUserUpdateSchema = z
  .object({
    firstName: nameSchema.optional(),
    lastName: nameSchema.optional(),
    email: emailSchema.optional(),
    phone: phoneSchema.nullable().optional(),
    language: languageSchema.optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to change');
export type AdminUserUpdateInput = z.infer<typeof adminUserUpdateSchema>;

/** Hands a class, or all of a teacher's classes, to another teacher of the school. */
export const handoverSchema = z.object({ teacherId: objectIdSchema }).strict();
export type HandoverInput = z.infer<typeof handoverSchema>;
