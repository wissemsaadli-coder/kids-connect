import { useTranslation } from 'react-i18next';
import type { Language } from '@kc/shared';
import { useReference } from './hooks';

/** Translated grade and subject names from the reference data. */
export function useLabels() {
  const { i18n } = useTranslation();
  const lang = i18n.language as Language;
  const ref = useReference();
  return {
    grade: (g?: number) =>
      ref.data?.grades.find((x) => x.value === g)?.label[lang] ?? (g ? String(g) : ''),
    subject: (code: string) => ref.data?.subjects.find((s) => s.code === code)?.name[lang] ?? code,
    reference: ref.data,
  };
}
