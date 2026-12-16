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
import { errorMessage } from '../lib/errors';

export default function Login() {
  const { t } = useTranslation();
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [error, setError] = useState<string | null>(null);
  const [unverified, setUnverified] = useState<string | null>(null);
  const { register, handleSubmit, formState } = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
  });

  const onSubmit = handleSubmit(async (values) => {
    setError(null);
    try {
      await login(values.identifier, values.password);
      const from = (location.state as { from?: string } | null)?.from;
      navigate(from?.startsWith('/app') ? from : '/app', { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'EMAIL_NOT_VERIFIED') {
        setUnverified(values.identifier);
        return;
      }
      setError(errorMessage(t, err));
    }
  });

  if (unverified) return <CheckEmail email={unverified} extra={t('verify.login_blocked')} />;

  return (
    <div className="mx-auto max-w-md px-4 py-10 sm:py-16">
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
          <Link
            to="/forgot-password"
            className="self-center font-bold text-brand-700 underline-offset-4 hover:underline"
          >
            {t('reset.forgot_link')}
          </Link>
        </form>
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
          </Link>
        </p>
      </Card>
    </div>
  );
}
