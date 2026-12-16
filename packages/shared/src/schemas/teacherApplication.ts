import { z } from 'zod';

/**
 * Documents a teacher can upload to prove they teach in a Tunisian school
 * (see the platform plan, "Teacher verification").
 */
export const TEACHER_DOCUMENT_TYPES = [
  'cin_front',
  'cin_back',
  'work_certificate',
  'appointment_or_contract',
  'payslip',
  'professional_card',
  'diploma',
  'selfie_with_cin',
  'private_school_certificate',
] as const;
export type TeacherDocumentType = (typeof TEACHER_DOCUMENT_TYPES)[number];

/** Each inner list is "at least one of". */
export function requiredDocumentGroups(schoolType: 'public' | 'private'): TeacherDocumentType[][] {
  const groups: TeacherDocumentType[][] = [
    ['cin_front'],
    ['cin_back'],
    ['work_certificate'],
    ['appointment_or_contract', 'payslip'],
  ];
  if (schoolType === 'private') groups.push(['private_school_certificate']);
  return groups;
}

export function missingDocumentGroups(
  schoolType: 'public' | 'private',
  uploaded: readonly string[],
): TeacherDocumentType[][] {
  return requiredDocumentGroups(schoolType).filter((g) => !g.some((t) => uploaded.includes(t)));
}

export const APPLICATION_STATUSES = ['draft', 'submitted', 'changes_requested', 'decided'] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

export const ALLOWED_DOCUMENT_MIME = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;
export const DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;
export const MAX_DOCUMENTS_PER_APPLICATION = 12;

export const uploadDocumentSchema = z.object({ type: z.enum(TEACHER_DOCUMENT_TYPES) });
