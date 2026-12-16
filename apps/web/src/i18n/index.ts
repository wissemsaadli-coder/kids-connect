import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { DEFAULT_LANGUAGE, LANGUAGES, RTL_LANGUAGES, type Language } from '@kc/shared';
import ar from './locales/ar.json';
import fr from './locales/fr.json';
import en from './locales/en.json';

const STORAGE_KEY = 'kc.lang';

function initialLanguage(): Language {
  const saved = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
  if (saved && (LANGUAGES as readonly string[]).includes(saved)) return saved as Language;
  const nav = typeof navigator !== 'undefined' ? navigator.language.slice(0, 2) : '';
  return (LANGUAGES as readonly string[]).includes(nav) ? (nav as Language) : DEFAULT_LANGUAGE;
}

export function applyDocumentLanguage(lang: Language) {
  document.documentElement.lang = lang;
  document.documentElement.dir = RTL_LANGUAGES.includes(lang) ? 'rtl' : 'ltr';
}

void i18n.use(initReactI18next).init({
  resources: { ar: { translation: ar }, fr: { translation: fr }, en: { translation: en } },
  lng: initialLanguage(),
  fallbackLng: ['fr', 'ar'],
  interpolation: { escapeValue: false }, // React already escapes output.
});

applyDocumentLanguage(i18n.language as Language);
i18n.on('languageChanged', (lng) => {
  applyDocumentLanguage(lng as Language);
  localStorage.setItem(STORAGE_KEY, lng);
});

export default i18n;
