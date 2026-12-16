import { useState } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import { errorMessage } from '../lib/errors';
import { Alert, Button, Card } from './ui';

/** Shown after sign-up: the account opens once the e-mail link is used. */
export function CheckEmail({ email, extra }: { email: string; extra?: string }) {
  const { t } = useTranslation();
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [error, setError] = useState<string | null>(null);

  const resend = async () => {
    setState('sending');
    setError(null);
    try {
      await api('/auth/resend-verification', { method: 'POST', body: { email } });
      setState('sent');
    } catch (err) {
      setError(errorMessage(t, err));
      setState('idle');
    }
  };

  return (
    <div className="mx-auto max-w-xl px-4 py-16">
      <Card className="flex flex-col items-center gap-4 text-center">
        <p className="text-6xl" aria-hidden="true">
          📬
        </p>
        <h1 className="text-3xl font-black text-brand-900">{t('verify.check_title')}</h1>
        <p className="text-lg text-slate-600">
          {t('verify.check_text')}{' '}
          <bdi dir="ltr" className="font-bold text-slate-800">
            {email}
          </bdi>
        </p>
        {extra && <p className="text-slate-600">{extra}</p>}
        <p className="text-sm text-slate-500">{t('verify.check_spam')}</p>
        {error && <Alert>{error}</Alert>}
        {state === 'sent' && <Alert tone="success">{t('verify.resent')}</Alert>}
        <div className="flex flex-wrap justify-center gap-3">
          <Button variant="secondary" onClick={resend} loading={state === 'sending'}>
            {t('verify.resend')}
          </Button>
          <Link
            to="/login"
            className="inline-flex min-h-11 items-center rounded-2xl bg-brand-700 px-4 font-bold text-white"
          >
            {t('nav.login')}
          </Link>
        </div>
      </Card>
    </div>
  );
}
