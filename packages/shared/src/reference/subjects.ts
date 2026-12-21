import { z } from 'zod';
import type { LocalizedText } from '../i18n.js';
import type { Grade } from './grades.js';

export interface SubjectDefinition {
  code: string;
  name: LocalizedText;
  /** Grades where the subject is taught. Seeded defaults; admins can edit them in the database. */
  grades: Grade[];
}

/**
 * Subjects of the Tunisian primary school (Ministry of Education programmes).
 * Sources: the official 2026-2027 primary textbook list (French from the
 * 2nd year, English from the 4th year, history-geography and social
 * studies in the 5th and 6th years) and the Ministry's subject areas.
 * These are seed values: the reference collection in the database is
 * the source of truth and admins can correct grade ranges without a deploy.
 */
export const DEFAULT_SUBJECTS: SubjectDefinition[] = [
  {
    code: 'arabic',
    name: { ar: 'اللغة العربية', fr: 'Langue arabe', en: 'Arabic' },
    grades: [1, 2, 3, 4, 5, 6],
  },
  {
    code: 'mathematics',
    name: { ar: 'الرياضيات', fr: 'Mathématiques', en: 'Mathematics' },
    grades: [1, 2, 3, 4, 5, 6],
  },
  {
    code: 'scientific_awakening',
    name: { ar: 'الإيقاظ العلمي', fr: 'Éveil scientifique', en: 'Science' },
    grades: [1, 2, 3, 4, 5, 6],
  },
  {
    code: 'technology',
    name: { ar: 'التربية التكنولوجية', fr: 'Éducation technologique', en: 'Technology' },
    grades: [1, 2, 3, 4, 5, 6],
  },
  {
    code: 'islamic_education',
    name: { ar: 'التربية الإسلامية', fr: 'Éducation islamique', en: 'Islamic education' },
    grades: [1, 2, 3, 4, 5, 6],
  },
  {
    code: 'french',
    name: { ar: 'اللغة الفرنسية', fr: 'Langue française', en: 'French' },
    grades: [2, 3, 4, 5, 6],
  },
  {
    code: 'english',
    name: { ar: 'اللغة الإنجليزية', fr: 'Langue anglaise', en: 'English' },
    grades: [4, 5, 6],
  },
  { code: 'history', name: { ar: 'التاريخ', fr: 'Histoire', en: 'History' }, grades: [5, 6] },
  {
    code: 'geography',
    name: { ar: 'الجغرافيا', fr: 'Géographie', en: 'Geography' },
    grades: [5, 6],
  },
  {
    code: 'civic_education',
    name: { ar: 'التربية المدنية', fr: 'Éducation civique', en: 'Civic education' },
    grades: [5, 6],
  },
  {
    code: 'art',
    name: { ar: 'التربية التشكيلية', fr: 'Éducation plastique', en: 'Art' },
    grades: [1, 2, 3, 4, 5, 6],
  },
  {
    code: 'music',
    name: { ar: 'التربية الموسيقية', fr: 'Éducation musicale', en: 'Music' },
    grades: [1, 2, 3, 4, 5, 6],
  },
  {
    code: 'physical_education',
    name: { ar: 'التربية البدنية', fr: 'Éducation physique', en: 'Physical education' },
    grades: [1, 2, 3, 4, 5, 6],
  },
  {
    code: 'computing',
    name: { ar: 'الإعلامية', fr: 'Informatique', en: 'Computing' },
    grades: [3, 4, 5, 6],
  },
];

export const SUBJECT_CODES = DEFAULT_SUBJECTS.map((s) => s.code);

/**
 * Subject codes are internal ids (never shown: people see the translated
 * name). The defaults above are seeded; admins add more, so any well-formed
 * code is accepted here and the API checks it against the subjects list.
 */
export const subjectCodeSchema = z.string().regex(/^[a-z][a-z0-9_]{1,39}$/, 'Unknown subject');
