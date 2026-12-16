import { Link, Outlet } from 'react-router';
import { useTranslation } from 'react-i18next';
import { LanguageSwitcher } from '../components/LanguageSwitcher';
import { Logo } from '../components/Logo';

export function PublicLayout() {
  const { t } = useTranslation();
  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:start-2 focus:top-2 focus:rounded-xl focus:bg-white focus:p-3"
      >
        Skip to content
      </a>
      <header className="sticky top-0 z-20 border-b border-slate-100 bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <Logo />
          <div className="flex items-center gap-2">
            <LanguageSwitcher />
            <Link
              to="/login"
              className="hidden min-h-11 items-center rounded-2xl px-4 font-bold text-brand-700 hover:bg-brand-50 sm:inline-flex"
            >
              {t('nav.login')}
            </Link>
          </div>
        </div>
      </header>
      <main id="main" className="flex-1">
        <Outlet />
      </main>
      <footer className="border-t border-slate-100 bg-white py-6 text-center text-sm text-slate-500">
        © {new Date().getFullYear()} Kids Connect · {t('app.tagline')}
      </footer>
    </div>
  );
}
