import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DEMO_ACCOUNTS, DEMO_PASSWORD } from '@kc/shared';
import { useAuth } from '../auth/AuthContext';
import { errorMessage } from '../lib/errors';
import { Alert, Card, Spinner } from './ui';

/** One button per demo account: no typing needed. */
export function DemoAccounts({ onSignedIn }: { onSignedIn: () => void }) {
  const { t } = useTranslation();
  const { login, awake } = useAuth();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const enter = async (identifier: string) => {
    setBusy(identifier);
    setError(null);
    try {
      await login(identifier, DEMO_PASSWORD);
      onSignedIn();
    } catch (err) {
      setError(errorMessage(t, err));
      setBusy(null);
    }
  };

  return (
    <Card>
      <h2 className="text-2xl font-black text-brand-900">{t('demo.title')}</h2>
      <p className="mt-2 text-slate-600">{t('demo.intro')}</p>
      <div className="mt-4 flex flex-col gap-3">
        {!awake && <WakingUp />}
        {error && <Alert>{error}</Alert>}
      </div>
      <ul className="mt-4 grid gap-3 sm:grid-cols-2">
        {DEMO_ACCOUNTS.map((a) => (
          <li key={a.key}>
            <button
              type="button"
              disabled={busy !== null}
              aria-busy={busy === a.identifier || undefined}
              onClick={() => void enter(a.identifier)}
              className="flex h-full w-full items-start gap-3 rounded-2xl p-3 text-start ring-2 ring-brand-100 transition hover:bg-brand-50 hover:ring-brand-500 disabled:cursor-wait"
            >
              <span
                aria-hidden="true"
                className="grid size-10 shrink-0 place-items-center text-3xl"
              >
                {busy === a.identifier ? <Spinner className="size-7 text-brand-700" /> : a.icon}
              </span>
              <span className="min-w-0">
                <span className="block font-bold text-slate-900">{t(`demo.${a.key}`)}</span>
                <span className="block text-sm text-slate-600">{t(`demo.${a.key}_text`)}</span>
                <span dir="ltr" className="block text-sm break-all text-brand-700">
                  {a.identifier}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      <p className="mt-4 text-sm text-slate-600">
        {t('demo.password')} <bdi className="font-mono font-bold">{DEMO_PASSWORD}</bdi>
      </p>
      <p className="mt-1 text-sm text-slate-600">{t('demo.reset')}</p>
    </Card>
  );
}

/** Shown only after a short wait, so a server that is awake never flashes it. */
function WakingUp() {
  const { t } = useTranslation();
  const [show, setShow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setShow(true), 1_500);
    return () => clearTimeout(timer);
  }, []);
  return show ? <Alert tone="info">{t('demo.waking')}</Alert> : null;
}
