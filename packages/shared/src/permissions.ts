import type { Role } from './roles.js';

/**
 * Coarse permissions checked by the API on every request. Ownership
 * (a teacher only touches their own classes, a director only their own
 * school) is checked in the services on top of these.
 */
export const PERMISSIONS = [
  'platform:settings:manage',
  'platform:audit:read',
  'schools:manage',
  'schools:read',
  'schools:stats:own',
  'directors:manage',
  'users:manage',
  'teachers:review:any',
  'teachers:review:own-school',
  'teachers:read:own-school',
  'classes:manage:own',
  'classes:manage:any',
  'classes:read:own-school',
  'classes:join',
  'students:create',
  'children:link',
  'children:read',
  'courses:manage:own',
  'courses:manage:any',
  'courses:read:own-school',
  'courses:learn',
  'assignments:manage:own',
  'assignments:manage:any',
  'assignments:read:own-school',
  'assignments:submit',
  'announcements:manage:own',
  'announcements:manage:any',
  'notifications:read',
  'homes:manage:own',
  'homes:post',
  'homes:read',
  'profile:read',
  'profile:update',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const COMMON: Permission[] = ['profile:read', 'profile:update', 'notifications:read'];

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  admin: [
    ...COMMON,
    'platform:settings:manage',
    'platform:audit:read',
    'schools:manage',
    'schools:read',
    'directors:manage',
    'users:manage',
    'teachers:review:any',
    'classes:manage:any',
    'courses:manage:any',
    'assignments:manage:any',
    'announcements:manage:any',
    'students:create',
  ],
  director: [
    ...COMMON,
    'schools:read',
    'schools:stats:own',
    'announcements:manage:own',
    'teachers:review:own-school',
    'teachers:read:own-school',
    'classes:read:own-school',
    'courses:read:own-school',
    'assignments:read:own-school',
  ],
  teacher: [
    ...COMMON,
    'schools:read',
    'classes:manage:own',
    'students:create',
    'courses:manage:own',
    'assignments:manage:own',
    'announcements:manage:own',
    'homes:manage:own',
    'homes:read',
  ],
  // Decision (Dec 2026): parents can create child accounts and only view Homes.
  parent: [...COMMON, 'students:create', 'children:link', 'children:read', 'homes:read'],
  student: [
    ...COMMON,
    'classes:join',
    'courses:learn',
    'assignments:submit',
    'homes:post',
    'homes:read',
  ],
};

export function hasPermission(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}
