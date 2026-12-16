import type { LocalizedText } from '../i18n.js';

/** Primary school grades (التعليم الابتدائي), 1st to 6th year. */
export const GRADES = [1, 2, 3, 4, 5, 6] as const;
export type Grade = (typeof GRADES)[number];

export const GRADE_LABELS: Record<Grade, LocalizedText> = {
  1: { ar: 'السنة الأولى', fr: '1ère année', en: 'Grade 1' },
  2: { ar: 'السنة الثانية', fr: '2ème année', en: 'Grade 2' },
  3: { ar: 'السنة الثالثة', fr: '3ème année', en: 'Grade 3' },
  4: { ar: 'السنة الرابعة', fr: '4ème année', en: 'Grade 4' },
  5: { ar: 'السنة الخامسة', fr: '5ème année', en: 'Grade 5' },
  6: { ar: 'السنة السادسة', fr: '6ème année', en: 'Grade 6' },
};
