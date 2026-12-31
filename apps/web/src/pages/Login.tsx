import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, useLocation, useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { loginSchema, type LoginInput } from '@kc/shared';
import { ApiError } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { CheckEmail } from '../components/CheckEmail';
import { Alert, Button, Card, Field, Input, PasswordInput } from '../components/ui';
import { DemoAccounts } from '../components/DemoAccounts';
import { DEMO } from '../lib/demo';
import { errorMessage } from '../lib/errors';

export default function Login() {
  const { t } = useTranslation();
  const { login, loginTwoFactor } = useAuth();
  const [ticket, setTicket] = useState<string | null>(null);
  const navigate = useNavigate();
  const location = useLocation();
  const [error, setError] = useState<string | null>(null);
  const [unverified, setUnverified] = useState<string | null>(null);
  const { register, handleSubmit, formState } = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
  });

  const goOn = () => {
    const from = (location.state as { from?: string } | null)?.from;
    navigate(from?.startsWith('/app') ? from : '/app', { replace: true });
  };

  const onSubmit = handleSubmit(async (values) => {
    setError(null);
    try {
      const r = await login(values.identifier, values.password);
      if ('ticket' in r) {
        setTicket(r.ticket);
        return;
      }
      goOn();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'EMAIL_NOT_VERIFIED') {
        setUnverified(values.identifier);
        return;
      }
      setError(errorMessage(t, err));
    }
  });

  if (unverified) return <CheckEmail email={unverified} extra={t('verify.login_blocked')} />;
  if (ticket) {
    return (
      <TwoFactorStep
        onCode={async (code) => {
          await loginTwoFactor(ticket, code);
          goOn();
        }}
        onRestart={() => {
          setTicket(null);
          setError(t('security.ticket_expired'));
        }}
      />
    );
  }

  return (
    <div
      className={
        DEMO
          ? 'mx-auto grid max-w-5xl items-start gap-6 px-4 py-8 lg:grid-cols-[3fr_2fr]'
          : 'mx-auto max-w-md px-4 py-10 sm:py-16'
      }
    >
      {DEMO && <DemoAccounts onSignedIn={goOn} />}
      <Card>
        <h1 className="mb-6 text-3xl font-black text-brand-900">{t('auth.login_title')} 👋</h1>
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
          {error && <Alert>{error}</Alert>}
          <Field
            label={t('auth.identifier')}
            hint={t('auth.identifier_hint')}
            error={formState.errors.identifier && t('errors.required')}
          >
            {(p) => (
              <Input
                {...p}
                {...register('identifier')}
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                dir="ltr"
              />
            )}
          </Field>
          <Field
            label={t('auth.password')}
            error={formState.errors.password && t('errors.required')}
          >
            {(p) => (
              <PasswordInput
                {...p}
                {...register('password')}
                autoComplete="current-password"
                dir="ltr"
              />
            )}
          </Field>
          <Button type="submit" size="lg" loading={formState.isSubmitting}>
            {t('auth.submit_login')}
          </Button>
          {!DEMO && (
            <Link
              to="/forgot-password"
              className="self-center font-bold text-brand-700 underline-offset-4 hover:underline"
            >
              {t('reset.forgot_link')}
            </Link>
          )}
        </form>
        {!DEMO && (
          <p className="mt-6 text-center text-slate-600">
            {t('auth.no_account')}{' '}
            <Link
              to="/register/parent"
              className="font-bold text-brand-700 underline-offset-4 hover:underline"
            >
              {t('landing.cta_parent')}
            </Link>{' '}
            ·{' '}
            <Link
              to="/register/teacher"
              className="font-bold text-brand-700 underline-offset-4 hover:underline"
            >
              {t('landing.cta_teacher')}
            </Link>{' '}
            ·{' '}
            <Link
              to="/register/director"
              className="font-bold text-brand-700 underline-offset-4 hover:underline"
            >
              {t('landing.cta_director')}
            </Link>
          </p>
        )}
      </Card>
    </div>
  );
}

/** Second step: a code from the authenticator app, or a recovery code. */
function TwoFactorStep({
  onCode,
  onRestart,
}: {
  onCode: (code: string) => Promise<void>;
  onRestart: () => void;
}) {
  const { t } = useTranslation();
  const [code, setCode] = useState('');
  const [recovery, setRecovery] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="mx-auto max-w-md px-4 py-10 sm:py-16">
      <Card>
        <h1 className="mb-3 text-3xl font-black text-brand-900">{t('security.login_title')} 🔐</h1>
        <p className="mb-6 text-slate-700">
          {recovery ? t('security.login_recovery_help') : t('security.login_help')}
        </p>
        <form
          noValidate
          className="flex flex-col gap-5"
          onSubmit={async (e) => {
            e.preventDefault();
            setError(null);
            setBusy(true);
            try {
              await onCode(code.trim());
            } catch (err) {
              setError(errorMessage(t, err));
              // An expired ticket means the password step must be done again.
              if (err instanceof ApiError && err.code === 'UNAUTHENTICATED') onRestart();
            } finally {
              setBusy(false);
            }
          }}
        >
          {error && <Alert>{error}</Alert>}
          <Field label={recovery ? t('security.recovery_code') : t('security.code')}>
            {(p) => (
              <Input
                {...p}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                inputMode={recovery ? 'text' : 'numeric'}
                autoComplete="one-time-code"
                autoCapitalize="none"
                spellCheck={false}
                autoFocus
                maxLength={12}
                dir="ltr"
                className="font-mono text-xl tracking-widest"
              />
            )}
          </Field>
          <Button type="submit" size="lg" loading={busy}>
            {t('security.verify')}
          </Button>
          <button
            type="button"
            className="self-center font-bold text-brand-700 underline-offset-4 hover:underline"
            onClick={() => {
              setRecovery(!recovery);
              setCode('');
            }}
          >
            {recovery ? t('security.use_app') : t('security.use_recovery')}
          </button>
        </form>
      </Card>
    </div>
  );
}
