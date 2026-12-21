/**
 * Every account has exactly one role. Order matters only for display.
 * - admin: runs the whole platform (Ministry / platform operator).
 * - director: runs one school; manages that school's teachers.
 * - teacher: runs classes, courses, assignments and Homes.
 * - parent: follows linked children (read only).
 * - student: a child in grades 1 to 6.
 */
export const ROLES = ['admin', 'director', 'teacher', 'parent', 'student'] as const;
export type Role = (typeof ROLES)[number];

/** deleted: an admin erased the person's data; the empty record keeps history readable. */
export const ACCOUNT_STATUSES = ['active', 'pending', 'rejected', 'suspended', 'deleted'] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

/** Roles that sign in with an email address. Students sign in with a username. */
export const EMAIL_ROLES: readonly Role[] = ['admin', 'director', 'teacher', 'parent'];

/** Roles that ask for an account and prove who they are before using it. */
export const APPLICANT_ROLES = ['teacher', 'director'] as const satisfies readonly Role[];
export type ApplicantRole = (typeof APPLICANT_ROLES)[number];
export const isApplicantRole = (r: Role): r is ApplicantRole =>
  (APPLICANT_ROLES as readonly Role[]).includes(r);
