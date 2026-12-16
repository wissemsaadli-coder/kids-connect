import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { passwordSchema } from '@kc/shared';
import { z } from 'zod';
import { api } from '../../api/client';
import { Alert, Button, Card, Field, PasswordInput } from '../../components/ui';
import { errorMessage } from '../../lib/errors';
import { takeHashToken } from '../../lib/hashToken';

const formSchema = z
  .object({ password: passwordSchema, confirm: z.string() })
  .refine((v) => v.password === v.confirm, { path: ['confirm'] });
type FormValues = z.input<typeof formSchema>;

export default function ResetPassword() {
  const { t } = useTranslation();
  // Read once on first render, then the fragment is cleared from the URL.
  const [token] = useState(takeHashToken);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState } = useForm<FormValues>({
    resolver: zodResolver(formSchema),
  });
  const e = formState.errors;

  const onSubmit = handleSubmit(async ({ password }) => {
    setError(null);
    try {
      await api('/auth/reset-password', { method: 'POST', body: { token, password } });
      setDone(true);
    } catch (err) {
      setError(errorMessage(t, err));
    }
  });

  return (
    <div className="mx-auto max-w-md px-4 py-10 sm:py-16">
      <Card>
        <h1 className="mb-6 text-3xl font-black text-brand-900">{t('reset.reset_title')}</h1>
        {!token ? (
          <div className="flex flex-col gap-4">
            <Alert>{t('errors.TOKEN_INVALID')}</Alert>
            <Link to="/forgot-password" className="font-bold text-brand-700 hover:underline">
              {t('reset.ask_again')}
            </Link>
          </div>
        ) : done ? (
          <div className="flex flex-col gap-4">
            <Alert tone="success">{t('reset.done')}</Alert>
            <Link
              to="/login"
              className="inline-flex min-h-12 items-center justify-center rounded-2xl bg-brand-700 px-6 font-bold text-white"
            >
              {t('nav.login')}
            </Link>
          </div>
        ) : (
          <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
            {error && (
              <Alert>
                {error}{' '}
                <Link to="/forgot-password" className="font-bold underline">
                  {t('reset.ask_again')}
                </Link>
              </Alert>
            )}
            <Field
              label={t('profile.new_password')}
              hint={t('auth.password_hint')}
              error={e.password && t('errors.password_weak')}
            >
              {(p) => (
                <PasswordInput
                  {...p}
                  {...register('password')}
                  autoComplete="new-password"
                  dir="ltr"
                />
              )}
            </Field>
            <Field label={t('reset.confirm')} error={e.confirm && t('reset.mismatch')}>
              {(p) => (
                <PasswordInput
                  {...p}
                  {...register('confirm')}
                  autoComplete="new-password"
                  dir="ltr"
                />
              )}
            </Field>
            <p className="text-sm text-slate-500">{t('reset.signs_out')}</p>
            <Button type="submit" size="lg" loading={formState.isSubmitting}>
              {t('reset.save')}
            </Button>
          </form>
        )}
      </Card>
    </div>
  );
}
