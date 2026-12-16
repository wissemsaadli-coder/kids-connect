import { useTranslation } from 'react-i18next';
import { LANGUAGES, type Language } from '@kc/shared';
import { cn } from '../lib/cn';

const LABELS: Record<Language, string> = { ar: 'عربي', fr: 'Français', en: 'English' };

export function LanguageSwitcher({ onChange }: { onChange?: (lang: Language) => void }) {
  const { i18n, t } = useTranslation();
  return (
    <div
      role="group"
      aria-label={t('nav.language')}
      className="inline-flex rounded-2xl bg-slate-100 p-1"
    >
      {LANGUAGES.map((lang) => (
        <button
          key={lang}
          type="button"
          lang={lang}
          onClick={() => {
            void i18n.changeLanguage(lang);
            onChange?.(lang);
          }}
          aria-pressed={i18n.language === lang}
          className={cn(
            'min-h-9 rounded-xl px-3 text-sm font-bold transition',
            i18n.language === lang
              ? 'bg-white text-brand-700 shadow-sm'
              : 'text-slate-600 hover:text-slate-900',
          )}
        >
          {LABELS[lang]}
        </button>
      ))}
    </div>
  );
}
