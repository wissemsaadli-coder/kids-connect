import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';

export default function NotFound() {
  const { t } = useTranslation();
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4 px-4 text-center">
      <p className="text-7xl" aria-hidden="true">
        🧭
      </p>
      <h1 className="text-2xl font-black">{t('common.not_found')}</h1>
      <Link
        to="/"
        className="inline-flex min-h-12 items-center rounded-2xl bg-brand-700 px-6 font-bold text-white"
      >
        {t('common.go_home')}
      </Link>
    </div>
  );
}
