import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { emailOnlySchema } from '@kc/shared';
import type { z } from 'zod';
import { api } from '../../api/client';
import { Alert, Button, Card, Field, Input } from '../../components/ui';
import { errorMessage } from '../../lib/errors';

type FormValues = z.input<typeof emailOnlySchema>;

export default function ForgotPassword() {
  const { t } = useTranslation();
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState } = useForm<FormValues>({
    resolver: zodResolver(emailOnlySchema),
  });

  const onSubmit = handleSubmit(async (values) => {
    setError(null);
    try {
      await api('/auth/forgot-password', { method: 'POST', body: values });
      setSent(true);
    } catch (err) {
      setError(errorMessage(t, err));
    }
  });

  return (
    <div className="mx-auto max-w-md px-4 py-10 sm:py-16">
      <Card>
        <h1 className="mb-2 text-3xl font-black text-brand-900">{t('reset.forgot_title')}</h1>
        {sent ? (
          <div className="mt-4 flex flex-col gap-4">
            <Alert tone="success">{t('reset.sent')}</Alert>
            <Link to="/login" className="font-bold text-brand-700 hover:underline">
              {t('reset.back_to_login')}
            </Link>
          </div>
        ) : (
          <>
            <p className="mb-6 text-slate-600">{t('reset.forgot_text')}</p>
            <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
              {error && <Alert>{error}</Alert>}
              <Field label={t('auth.email')} error={formState.errors.email && t('errors.invalid')}>
                {(p) => (
                  <Input
                    {...p}
                    {...register('email')}
                    type="email"
                    autoComplete="email"
                    dir="ltr"
                  />
                )}
              </Field>
              <Button type="submit" size="lg" loading={formState.isSubmitting}>
                {t('reset.send_link')}
              </Button>
            </form>
            <p className="mt-6 text-center">
              <Link to="/login" className="font-bold text-brand-700 hover:underline">
                {t('reset.back_to_login')}
              </Link>
            </p>
          </>
        )}
      </Card>
    </div>
  );
}
