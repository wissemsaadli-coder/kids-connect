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

export const ACCOUNT_STATUSES = ['active', 'pending', 'rejected', 'suspended'] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

/** Roles that sign in with an email address. Students sign in with a username. */
export const EMAIL_ROLES: readonly Role[] = ['admin', 'director', 'teacher', 'parent'];
