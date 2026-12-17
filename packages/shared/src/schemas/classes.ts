import { z } from 'zod';
import { GRADES, type Grade } from '../reference/grades.js';
import { SUBJECT_CODES } from '../reference/subjects.js';
import { nameSchema } from './auth.js';
import { objectIdSchema, paginationQuerySchema } from './common.js';

export const CLASS_VISIBILITIES = ['public', 'private'] as const;
export type ClassVisibility = (typeof CLASS_VISIBILITIES)[number];
/** How students get into a public class: teacher approval, or a code given by the teacher. */
export const JOIN_MODES = ['request', 'code'] as const;
export type JoinMode = (typeof JOIN_MODES)[number];
export const JOIN_REQUEST_STATUSES = ['pending', 'accepted', 'rejected', 'cancelled'] as const;
export const ATTENDANCE_STATUSES = ['present', 'absent', 'late'] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

/** A Tunisian primary class rarely exceeds 40 pupils; this leaves room. */
export const MAX_STUDENTS_PER_CLASS = 60;
/** Characters used in codes read aloud or copied by hand: no 0/O, 1/I/L. */
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export const gradeSchema = z.coerce
  .number()
  .int()
  .refine((g) => (GRADES as readonly number[]).includes(g), 'Invalid grade')
  .transform((g) => g as Grade);

/** "2026-2027": the Tunisian school year starts in September. */
export const schoolYearSchema = z
  .string()
  .regex(/^\d{4}-\d{4}$/)
  .refine((v) => Number(v.slice(5)) === Number(v.slice(0, 4)) + 1, 'Invalid school year');

export function currentSchoolYear(now = new Date()): string {
  const y = now.getUTCFullYear();
  const start = now.getUTCMonth() >= 7 ? y : y - 1; // From August on, the next year is set up.
  return `${start}-${start + 1}`;
}

const classFields = {
  name: z.string().trim().min(2).max(60),
  grade: gradeSchema,
  subjects: z
    .array(z.enum(SUBJECT_CODES as [string, ...string[]]))
    .min(1)
    .max(12),
  schoolYear: schoolYearSchema,
  description: z.string().trim().max(500).optional(),
  visibility: z.enum(CLASS_VISIBILITIES),
  joinMode: z.enum(JOIN_MODES),
};
export const createClassSchema = z.object(classFields);
export type CreateClassInput = z.infer<typeof createClassSchema>;
export const updateClassSchema = z.object(classFields).partial();
export type UpdateClassInput = z.infer<typeof updateClassSchema>;
export const archiveClassSchema = z.object({ archived: z.boolean() });

export const listClassesQuerySchema = paginationQuerySchema.extend({
  archived: z.enum(['true', 'false']).optional(),
  schoolId: objectIdSchema.optional(),
});

export const discoverQuerySchema = paginationQuerySchema.extend({
  grade: gradeSchema.optional(),
  subject: z.enum(SUBJECT_CODES as [string, ...string[]]).optional(),
  q: z.string().trim().max(60).optional(),
});

export const studentInputSchema = z.object({
  firstName: nameSchema,
  lastName: nameSchema,
  grade: gradeSchema.optional(),
});
export type StudentInput = z.infer<typeof studentInputSchema>;

/** One form or a bulk import (a CSV read in the browser): same endpoint. */
export const createStudentsSchema = z.object({
  students: z.array(studentInputSchema).min(1).max(MAX_STUDENTS_PER_CLASS),
});
export type CreateStudentsInput = z.infer<typeof createStudentsSchema>;

export const addExistingStudentSchema = z.object({
  username: z.string().trim().toLowerCase().min(3).max(32),
});
export const moveStudentSchema = z.object({ toClassId: objectIdSchema });

export const joinCodeSchema = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .transform((v) => v.replace(/[\s-]/g, ''))
    .pipe(z.string().regex(new RegExp(`^[${CODE_ALPHABET}]{6}$`), 'Invalid code')),
});
export const joinRequestSchema = z.object({ message: z.string().trim().max(200).optional() });
export const decideJoinRequestSchema = z.object({
  decision: z.enum(['accept', 'reject']),
  message: z.string().trim().max(200).optional(),
});

/** Parent keys look like KC-7F3Q-9MZ2; spaces, dashes and case are forgiven. */
export const PARENT_KEY_LENGTH = 8;
export function normalizeParentKey(raw: string): string {
  const v = raw.toUpperCase().replace(/[\s-]/g, '');
  return v.startsWith('KC') && v.length === PARENT_KEY_LENGTH + 2 ? v.slice(2) : v;
}
export function formatParentKey(key: string): string {
  return `KC-${key.slice(0, 4)}-${key.slice(4)}`;
}
export const parentKeySchema = z.object({
  key: z
    .string()
    .max(30)
    .transform(normalizeParentKey)
    .pipe(
      z.string().regex(new RegExp(`^[${CODE_ALPHABET}]{${PARENT_KEY_LENGTH}}$`), 'Invalid key'),
    ),
});

export const createChildSchema = studentInputSchema.extend({ grade: gradeSchema });
export type CreateChildInput = z.infer<typeof createChildSchema>;

export const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)), 'Invalid date');
export const attendanceQuerySchema = z.object({ date: isoDateSchema });
export const saveAttendanceSchema = z.object({
  date: isoDateSchema,
  records: z
    .array(z.object({ student: objectIdSchema, status: z.enum(ATTENDANCE_STATUSES) }))
    .max(MAX_STUDENTS_PER_CLASS),
});
export type SaveAttendanceInput = z.infer<typeof saveAttendanceSchema>;
