import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import { Card, Spinner } from '../../components/ui';
import { errorMessage } from '../../lib/errors';
import { takeHashToken } from '../../lib/hashToken';

export default function VerifyEmail() {
  const { t } = useTranslation();
  const [state, setState] = useState<'working' | 'done' | 'failed'>('working');
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    // Strict mode runs effects twice; the token can only be used once.
    if (started.current) return;
    started.current = true;
    const token = takeHashToken();
    if (!token) {
      setState('failed');
      setError(t('errors.TOKEN_INVALID'));
      return;
    }
    api('/auth/verify-email', { method: 'POST', body: { token } })
      .then(() => setState('done'))
      .catch((err: unknown) => {
        setError(errorMessage(t, err));
        setState('failed');
      });
  }, [t]);

  return (
    <div className="mx-auto max-w-xl px-4 py-16">
      <Card className="flex flex-col items-center gap-4 text-center">
        {state === 'working' && (
          <>
            <Spinner className="size-10 text-brand-700" />
            <p className="text-lg">{t('verify.working')}</p>
          </>
        )}
        {state === 'done' && (
          <>
            <p className="text-6xl" aria-hidden="true">
              ✅
            </p>
            <h1 className="text-3xl font-black text-brand-900">{t('verify.done_title')}</h1>
            <p className="text-lg text-slate-600">{t('verify.done_text')}</p>
            <Link
              to="/login"
              className="inline-flex min-h-12 items-center rounded-2xl bg-brand-700 px-6 font-bold text-white"
            >
              {t('nav.login')}
            </Link>
          </>
        )}
        {state === 'failed' && (
          <>
            <p className="text-6xl" aria-hidden="true">
              ⚠️
            </p>
            <h1 className="text-3xl font-black text-brand-900">{t('verify.failed_title')}</h1>
            <p role="alert" className="text-lg text-slate-600">
              {error}
            </p>
            <p className="text-slate-600">{t('verify.failed_text')}</p>
            <Link
              to="/login"
              className="inline-flex min-h-12 items-center rounded-2xl bg-brand-700 px-6 font-bold text-white"
            >
              {t('nav.login')}
            </Link>
          </>
        )}
      </Card>
    </div>
  );
}
