import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { DEMO } from '../lib/demo';

const FEATURES = [
  { key: 'students', icon: '🎒', color: 'bg-sun-300' },
  { key: 'teachers', icon: '📚', color: 'bg-brand-100' },
  { key: 'parents', icon: '👨‍👩‍👧', color: 'bg-rose-100' },
  { key: 'schools', icon: '🏫', color: 'bg-emerald-100' },
] as const;

export default function Landing() {
  const { t } = useTranslation();
  return (
    <>
      <section className="bg-gradient-to-b from-brand-50 to-slate-50">
        <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 py-14 md:grid-cols-2 md:py-20">
          <div className="flex flex-col gap-6">
            <h1 className="text-4xl leading-tight font-black text-brand-900 sm:text-5xl">
              {t('landing.title')}
            </h1>
            <p className="text-lg text-slate-600 sm:text-xl">{t('landing.subtitle')}</p>
            {DEMO ? (
              <Link
                to="/login"
                className="inline-flex min-h-14 items-center justify-center self-start rounded-2xl bg-brand-700 px-6 text-lg font-bold text-white shadow-sm hover:bg-brand-900"
              >
                {t('demo.cta')}
              </Link>
            ) : (
              <>
                <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
                  <Link
                    to="/register/parent"
                    className="inline-flex min-h-14 items-center justify-center rounded-2xl bg-brand-700 px-6 text-lg font-bold text-white shadow-sm hover:bg-brand-900"
                  >
                    {t('landing.cta_parent')}
                  </Link>
                  <Link
                    to="/register/teacher"
                    className="inline-flex min-h-14 items-center justify-center rounded-2xl bg-sun-400 px-6 text-lg font-bold text-slate-900 shadow-sm hover:bg-sun-300"
                  >
                    {t('landing.cta_teacher')}
                  </Link>
                  <Link
                    to="/login"
                    className="inline-flex min-h-14 items-center justify-center rounded-2xl px-6 text-lg font-bold text-brand-700 ring-2 ring-brand-100 hover:ring-brand-500"
                  >
                    {t('landing.cta_login')}
                  </Link>
                </div>
                <p className="text-slate-600">
                  <Link
                    to="/register/director"
                    className="font-bold text-brand-700 underline underline-offset-4"
                  >
                    {t('landing.cta_director')}
                  </Link>
                </p>
              </>
            )}
          </div>
          <div
            aria-hidden="true"
            className="relative mx-auto grid aspect-square w-full max-w-sm grid-cols-2 gap-4"
          >
            {['📖', '✏️', '🧮', '🌍'].map((e, i) => (
              <div
                key={e}
                className={`flex items-center justify-center rounded-[2rem] text-6xl shadow-sm ${['bg-sun-300', 'bg-rose-200', 'bg-brand-100', 'bg-emerald-200'][i]}`}
              >
                {e}
              </div>
            ))}
          </div>
        </div>
      </section>
      <section className="mx-auto grid max-w-6xl gap-4 px-4 py-14 sm:grid-cols-2 lg:grid-cols-4">
        {FEATURES.map((f) => (
          <article
            key={f.key}
            className="flex flex-col gap-3 rounded-3xl bg-white p-6 shadow-sm ring-1 ring-slate-100"
          >
            <span
              aria-hidden="true"
              className={`flex size-14 items-center justify-center rounded-2xl text-3xl ${f.color}`}
            >
              {f.icon}
            </span>
            <h2 className="text-xl font-black text-slate-900">{t(`landing.f_${f.key}_title`)}</h2>
            <p className="text-slate-600">{t(`landing.f_${f.key}`)}</p>
          </article>
        ))}
      </section>
    </>
  );
}
