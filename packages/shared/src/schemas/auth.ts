import { z } from 'zod';
import { LANGUAGES } from '../i18n.js';
import { GRADES } from '../reference/grades.js';
import { subjectCodeSchema } from '../reference/subjects.js';
import { objectIdSchema } from './common.js';

/** Adult password policy (NIST SP 800-63B style: length over complexity). */
export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 128;
/** Children's passwords are set by a teacher or parent; shorter but still checked. */
export const STUDENT_PASSWORD_MIN = 6;

const COMMON_PASSWORDS = new Set([
  '1234567890',
  '0123456789',
  'azertyuiop',
  'qwertyuiop',
  'password123',
  'motdepasse',
  'tunisie123',
  'tunisia123',
  '1111111111',
  'aaaaaaaaaa',
]);

export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN)
  .max(PASSWORD_MAX)
  .refine((v) => !COMMON_PASSWORDS.has(v.toLowerCase()), { message: 'Password is too common' })
  .refine((v) => new Set(v).size >= 4, { message: 'Password is too simple' });

export const emailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email());

export const nameSchema = z
  .string()
  .trim()
  .min(2)
  .max(80)
  // Letters in any script, spaces, apostrophes, hyphens and dots.
  .regex(/^[\p{L}\p{M}' .-]+$/u, 'Invalid characters in name');

export const phoneSchema = z
  .string()
  .trim()
  .regex(/^(\+216)?[2-9]\d{7}$/, 'Invalid Tunisian phone number');

export const languageSchema = z.enum(LANGUAGES);

export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3)
  .max(32)
  .regex(/^[a-z0-9._-]+$/, 'Only letters, numbers, dots, dashes and underscores');

export const loginSchema = z.object({
  /** Email for adults, username for students. */
  identifier: z.string().trim().toLowerCase().min(3).max(254),
  password: z.string().min(1).max(PASSWORD_MAX),
});
export type LoginInput = z.infer<typeof loginSchema>;

/** A 6-digit code from the authenticator app, or a recovery code ("k7m2-9qpx"). */
export const twoFactorCodeSchema = z
  .string()
  .trim()
  .min(6)
  .max(12)
  .regex(/^[0-9a-zA-Z -]+$/);

/** Second sign-in step: the ticket from a correct password, and a code. */
export const twoFactorLoginSchema = z.object({
  ticket: z.string().min(20).max(2000),
  code: twoFactorCodeSchema,
});
export type TwoFactorLoginInput = z.infer<typeof twoFactorLoginSchema>;

/** Roles that must use two-step sign-in when the admin setting is on. */
export const TWO_FACTOR_REQUIRED_ROLES = ['admin', 'director'] as const;

export const parentRegisterSchema = z.object({
  firstName: nameSchema,
  lastName: nameSchema,
  email: emailSchema,
  phone: phoneSchema.optional(),
  password: passwordSchema,
  language: languageSchema.default('ar'),
  acceptTerms: z.literal(true),
});
export type ParentRegisterInput = z.infer<typeof parentRegisterSchema>;

export const teacherRegisterSchema = z.object({
  firstName: nameSchema,
  lastName: nameSchema,
  email: emailSchema,
  phone: phoneSchema,
  password: passwordSchema,
  language: languageSchema.default('ar'),
  schoolId: objectIdSchema,
  grades: z
    .array(z.union(GRADES.map((g) => z.literal(g))))
    .min(1)
    .max(6),
  subjects: z.array(subjectCodeSchema).min(1).max(30),
  acceptTerms: z.literal(true),
});
export type TeacherRegisterInput = z.infer<typeof teacherRegisterSchema>;

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(PASSWORD_MAX),
  newPassword: passwordSchema,
});

export const TEACHER_BIO_MAX = 500;

export const updateProfileSchema = z.object({
  firstName: nameSchema.optional(),
  lastName: nameSchema.optional(),
  language: languageSchema.optional(),
  phone: phoneSchema.optional(),
  /** Teachers only: a few words shown on their profile. Empty removes it. */
  bio: z.string().trim().max(TEACHER_BIO_MAX).optional(),
  /** Teachers only: what they teach, shown on their profile. */
  subjects: z.array(subjectCodeSchema).min(1).max(30).optional(),
  grades: z
    .array(z.union(GRADES.map((g) => z.literal(g))))
    .min(1)
    .max(6)
    .optional(),
  /** Teachers only; null removes it. */
  yearsOfExperience: z.number().int().min(0).max(50).nullable().optional(),
});

/** Single-use tokens sent by e-mail (verification, password reset). */
export const emailTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{32,128}$/, 'Invalid token');

export const verifyEmailSchema = z.object({ token: emailTokenSchema });

export const emailOnlySchema = z.object({ email: emailSchema });

export const resetPasswordSchema = z.object({
  token: emailTokenSchema,
  password: passwordSchema,
});
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
