import type { Role } from './roles.js';

/**
 * Accounts of the public demo (DEMO_MODE on the API, VITE_DEMO_MODE on the
 * web app). They hold fictional data only and exist nowhere else, so the
 * password is public on purpose.
 */
export const DEMO_PASSWORD = 'KidsConnect#2026';

export interface DemoAccount {
  /** Also the translation key of its description on the sign-in page. */
  key: string;
  role: Role;
  identifier: string;
  name: string;
  icon: string;
}

export const DEMO_ACCOUNTS: readonly DemoAccount[] = [
  {
    key: 'student',
    role: 'student',
    identifier: 'student.demo',
    name: 'Yassine Ben Salah',
    icon: '🎒',
  },
  {
    key: 'teacher',
    role: 'teacher',
    identifier: 'teacher@demo.tn',
    name: 'Amel Gharbi',
    icon: '📚',
  },
  {
    key: 'teacher_french',
    role: 'teacher',
    identifier: 'french.teacher@demo.tn',
    name: 'Karim Jlassi',
    icon: '✏️',
  },
  {
    key: 'parent',
    role: 'parent',
    identifier: 'parent@demo.tn',
    name: 'Leila Ben Salah',
    icon: '👨‍👩‍👧',
  },
  {
    key: 'director',
    role: 'director',
    identifier: 'director@demo.tn',
    name: 'Sonia Trabelsi',
    icon: '🏫',
  },
  {
    key: 'pending_teacher',
    role: 'teacher',
    identifier: 'pending.teacher@demo.tn',
    name: 'Nadia Ayari',
    icon: '⏳',
  },
  { key: 'admin', role: 'admin', identifier: 'admin@demo.tn', name: 'Mehdi Zouari', icon: '🛠️' },
] as const;
