import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { changePasswordSchema, updateProfileSchema } from '@kc/shared';
import type { z } from 'zod';
import { api } from '../api/client';
import type { User } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { Alert, Button, Card, Field, Input, PasswordInput } from '../components/ui';
import { errorMessage } from '../lib/errors';

export default function Profile() {
  const { t } = useTranslation();
  const { user, setUser, setSession, logoutAll } = useAuth();
  const navigate = useNavigate();
  const [msg, setMsg] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  const profile = useForm<z.input<typeof updateProfileSchema>>({
    resolver: zodResolver(updateProfileSchema),
    values: { firstName: user?.firstName, lastName: user?.lastName },
  });
  const pwd = useForm<z.input<typeof changePasswordSchema>>({
    resolver: zodResolver(changePasswordSchema),
  });

  if (!user) return null;

  const saveProfile = profile.handleSubmit(async (values) => {
    try {
      const r = await api<{ user: User }>('/auth/me', { method: 'PATCH', body: values });
      setUser(r.user);
      setMsg({ tone: 'success', text: t('admin.saved') });
    } catch (err) {
      setMsg({ tone: 'error', text: errorMessage(t, err) });
    }
  });

  const savePassword = pwd.handleSubmit(async (values) => {
    try {
      const s = await api<{ accessToken: string; user: User }>('/auth/change-password', {
        method: 'POST',
        body: values,
      });
      setSession(s);
      pwd.reset();
      setMsg({ tone: 'success', text: t('admin.saved') });
    } catch (err) {
      setMsg({ tone: 'error', text: errorMessage(t, err) });
    }
  });

  return (
    <div className="flex max-w-2xl flex-col gap-6">
      <h1 className="text-3xl font-black">{t('profile.title')}</h1>
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
      <Card>
        <form onSubmit={saveProfile} className="flex flex-col gap-5" noValidate>
          <div className="grid gap-5 sm:grid-cols-2">
            <Field
              label={t('auth.first_name')}
              error={profile.formState.errors.firstName && t('errors.invalid')}
            >
              {(p) => <Input {...p} {...profile.register('firstName')} />}
            </Field>
            <Field
              label={t('auth.last_name')}
              error={profile.formState.errors.lastName && t('errors.invalid')}
            >
              {(p) => <Input {...p} {...profile.register('lastName')} />}
            </Field>
          </div>
          <p className="text-slate-500" dir="ltr">
            {user.email ?? user.username}
          </p>
          <Button type="submit" className="w-fit" loading={profile.formState.isSubmitting}>
            {t('profile.save')}
          </Button>
        </form>
      </Card>
      <Card>
        <h2 className="mb-4 text-xl font-black">{t('profile.change_password')}</h2>
        <form onSubmit={savePassword} className="flex flex-col gap-5" noValidate>
          <Field
            label={t('profile.current_password')}
            error={pwd.formState.errors.currentPassword && t('errors.required')}
          >
            {(p) => (
              <PasswordInput
                {...p}
                {...pwd.register('currentPassword')}
                autoComplete="current-password"
                dir="ltr"
              />
            )}
          </Field>
          <Field
            label={t('profile.new_password')}
            hint={t('auth.password_hint')}
            error={pwd.formState.errors.newPassword && t('errors.password_weak')}
          >
            {(p) => (
              <PasswordInput
                {...p}
                {...pwd.register('newPassword')}
                autoComplete="new-password"
                dir="ltr"
              />
            )}
          </Field>
          <Button type="submit" className="w-fit" loading={pwd.formState.isSubmitting}>
            {t('profile.change_password')}
          </Button>
        </form>
      </Card>
      <Card>
        <h2 className="text-xl font-black">{t('profile.logout_all')}</h2>
        <p className="mt-1 mb-4 text-slate-600">{t('profile.logout_all_text')}</p>
        <Button
          variant="danger"
          onClick={async () => {
            await logoutAll();
            navigate('/login', { replace: true });
          }}
        >
          {t('profile.logout_all')}
        </Button>
      </Card>
    </div>
  );
}
