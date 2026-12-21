import { z } from 'zod';
import { GOVERNORATE_CODES } from '../reference/governorates.js';
import { emailSchema, languageSchema, nameSchema, passwordSchema, phoneSchema } from './auth.js';

export const SCHOOL_TYPES = ['public', 'private'] as const;

export const createSchoolSchema = z.object({
  name: z.string().trim().min(3).max(150),
  nameAr: z.string().trim().min(3).max(150).optional(),
  type: z.enum(SCHOOL_TYPES),
  governorate: z.enum(GOVERNORATE_CODES),
  delegation: z.string().trim().min(2).max(80),
  /** Ministry school code, when known. */
  code: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9-]{2,20}$/)
    .optional(),
  regionalDirectorate: z.string().trim().min(2).max(120).optional(),
});
export type CreateSchoolInput = z.infer<typeof createSchoolSchema>;

export const updateSchoolSchema = createSchoolSchema.partial();

/**
 * What a director may change in their school's profile. The name, type,
 * governorate and ministry code identify the school and stay with the admin.
 */
export const directorSchoolSchema = z
  .object({
    nameAr: z.string().trim().min(3).max(150),
    delegation: z.string().trim().min(2).max(80),
    regionalDirectorate: z.string().trim().min(2).max(120),
    phone: phoneSchema.nullable(),
    address: z.string().trim().min(3).max(200).nullable(),
  })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to change');
export type DirectorSchoolInput = z.infer<typeof directorSchoolSchema>;

export const schoolListQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  governorate: z.enum(GOVERNORATE_CODES).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const createDirectorSchema = z.object({
  firstName: nameSchema,
  lastName: nameSchema,
  email: emailSchema,
  phone: phoneSchema.optional(),
  password: passwordSchema,
  language: languageSchema.default('ar'),
});
export type CreateDirectorInput = z.infer<typeof createDirectorSchema>;

export const reviewTeacherSchema = z.discriminatedUnion('decision', [
  z.object({ decision: z.literal('approve') }),
  z.object({ decision: z.literal('reject'), reason: z.string().trim().min(5).max(500) }),
  /** Sends the application back to the teacher with what to fix. */
  z.object({ decision: z.literal('request_changes'), reason: z.string().trim().min(5).max(500) }),
]);
export type ReviewTeacherInput = z.infer<typeof reviewTeacherSchema>;
