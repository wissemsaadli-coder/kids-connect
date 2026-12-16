import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { parentRegisterSchema, type Language } from '@kc/shared';
import type { z } from 'zod';
import { api } from '../api/client';
import type { User } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { Alert, Button, Card, Field, Input, PasswordInput } from '../components/ui';
import { errorMessage } from '../lib/errors';

type FormValues = z.input<typeof parentRegisterSchema>;

export default function RegisterParent() {
  const { t, i18n } = useTranslation();
  const { setSession } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState } = useForm<FormValues>({
    resolver: zodResolver(parentRegisterSchema),
    defaultValues: { language: i18n.language as Language },
  });
  const e = formState.errors;

  const onSubmit = handleSubmit(async (values) => {
    setError(null);
    try {
      const s = await api<{ accessToken: string; user: User }>('/auth/register/parent', {
        method: 'POST',
        body: values,
      });
      setSession(s);
      navigate('/app', { replace: true });
    } catch (err) {
      setError(errorMessage(t, err));
    }
  });

  return (
    <div className="mx-auto max-w-xl px-4 py-10">
      <Card>
        <h1 className="mb-6 text-3xl font-black text-brand-900">{t('auth.parent_title')}</h1>
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
          {error && <Alert>{error}</Alert>}
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label={t('auth.first_name')} error={e.firstName && t('errors.invalid')}>
              {(p) => <Input {...p} {...register('firstName')} autoComplete="given-name" />}
            </Field>
            <Field label={t('auth.last_name')} error={e.lastName && t('errors.invalid')}>
              {(p) => <Input {...p} {...register('lastName')} autoComplete="family-name" />}
            </Field>
          </div>
          <Field label={t('auth.email')} error={e.email && t('errors.invalid')}>
            {(p) => (
              <Input {...p} {...register('email')} type="email" autoComplete="email" dir="ltr" />
            )}
          </Field>
          <Field
            label={t('auth.phone')}
            hint={t('auth.phone_hint')}
            error={e.phone && t('errors.invalid')}
          >
            {(p) => (
              <Input
                {...p}
                {...register('phone', {
                  setValueAs: (v: string) => v?.replace(/\s/g, '') || undefined,
                })}
                type="tel"
                autoComplete="tel"
                dir="ltr"
              />
            )}
          </Field>
          <Field
            label={t('auth.password')}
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
          <label className="flex items-start gap-3">
            <input
              type="checkbox"
              {...register('acceptTerms')}
              className="mt-1 size-5 accent-brand-700"
            />
            <span>{t('auth.accept_terms')}</span>
          </label>
          {e.acceptTerms && (
            <p className="text-sm font-semibold text-rose-700">{t('errors.required')}</p>
          )}
          <Button type="submit" size="lg" loading={formState.isSubmitting}>
            {t('auth.submit_register')}
          </Button>
        </form>
        <p className="mt-6 text-center text-slate-600">
          {t('auth.have_account')}{' '}
          <Link to="/login" className="font-bold text-brand-700 hover:underline">
            {t('nav.login')}
          </Link>
        </p>
      </Card>
    </div>
  );
}
