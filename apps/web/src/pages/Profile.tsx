import { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { TEACHER_BIO_MAX, changePasswordSchema, updateProfileSchema } from '@kc/shared';
import type { z } from 'zod';
import { api } from '../api/client';
import type { User } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { PictureUpload } from '../components/PictureUpload';
import { Alert, Button, Card, Field, Input, PasswordInput } from '../components/ui';
import { errorMessage } from '../lib/errors';
import { GRADES, type Grade, type Language } from '@kc/shared';
import { useReference } from '../api/hooks';
import { cn } from '../lib/cn';

export default function Profile() {
  const { t } = useTranslation();
  const { user, setUser, setSession, logoutAll } = useAuth();
  const navigate = useNavigate();
  const [msg, setMsg] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  const profile = useForm<z.input<typeof updateProfileSchema>>({
    resolver: zodResolver(updateProfileSchema),
    values: { firstName: user?.firstName, lastName: user?.lastName },
  });
  const [bio, setBio] = useState(user?.bio ?? '');
  useEffect(() => setBio(user?.bio ?? ''), [user?.bio]);
  const [teaching, setTeaching] = useState<Teaching>(() => teachingOf(user));
  useEffect(() => setTeaching(teachingOf(user)), [user]);
  const pwd = useForm<z.input<typeof changePasswordSchema>>({
    resolver: zodResolver(changePasswordSchema),
  });

  if (!user) return null;

  const saveProfile = profile.handleSubmit(async (values) => {
    try {
      const r = await api<{ user: User }>('/auth/me', {
        method: 'PATCH',
        body:
          user.role === 'teacher'
            ? {
                ...values,
                bio: bio.trim(),
                ...(teaching.subjects.length ? { subjects: teaching.subjects } : {}),
                ...(teaching.grades.length ? { grades: teaching.grades } : {}),
                yearsOfExperience: teaching.years === '' ? null : Number(teaching.years),
              }
            : values,
      });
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
      {user.role !== 'student' && (
        <Card>
          <h2 className="mb-4 text-xl font-black">{t('pictures.photo')}</h2>
          <PictureUpload<{ user: User }>
            kind="avatar"
            url={user.avatarUrl}
            endpoint="/auth/me/avatar"
            label={t('pictures.photo_of', { name: `${user.firstName} ${user.lastName}` })}
            onChange={(r) => r && setUser(r.user)}
          />
          {user.role === 'teacher' && user.status === 'active' && (
            <Link
              to={`/app/teacher/${user.id}`}
              className="mt-4 inline-block font-bold text-brand-700 underline underline-offset-4"
            >
              {t('tprofile.see_mine')}
            </Link>
          )}
        </Card>
      )}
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
          {user.role === 'teacher' && <TeachingFields value={teaching} onChange={setTeaching} />}
          {user.role === 'teacher' && (
            <Field label={t('tprofile.bio')} hint={t('tprofile.bio_hint')}>
              {(p) => (
                <textarea
                  {...p}
                  rows={4}
                  value={bio}
                  maxLength={TEACHER_BIO_MAX}
                  onChange={(e) => setBio(e.target.value)}
                  className="w-full rounded-2xl border-2 border-slate-200 bg-white p-4 text-base outline-none focus:border-brand-500"
                />
              )}
            </Field>
          )}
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
      {user.role === 'parent' && <CloseAccount />}
    </div>
  );
}

interface Teaching {
  subjects: string[];
  grades: Grade[];
  years: string;
}

const teachingOf = (u: User | null | undefined): Teaching => ({
  subjects: u?.subjects ?? [],
  grades: (u?.grades ?? []) as Grade[],
  years: u?.yearsOfExperience === undefined ? '' : String(u.yearsOfExperience),
});

/** What a teacher teaches: shown on their page, and used to suggest subjects. */
function TeachingFields({ value, onChange }: { value: Teaching; onChange: (v: Teaching) => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as Language;
  const reference = useReference();
  const chip = (on: boolean) =>
    cn(
      'min-h-11 rounded-2xl px-4 font-bold ring-2',
      on ? 'bg-brand-700 text-white ring-brand-700' : 'bg-white ring-slate-200',
    );
  const toggle = <T,>(list: T[], x: T) =>
    list.includes(x) ? list.filter((y) => y !== x) : [...list, x];
  return (
    <>
      <fieldset>
        <legend className="mb-2 font-semibold text-slate-700">{t('auth.grades')}</legend>
        <div className="flex flex-wrap gap-2">
          {GRADES.map((g) => (
            <button
              key={g}
              type="button"
              aria-pressed={value.grades.includes(g)}
              className={chip(value.grades.includes(g))}
              onClick={() => onChange({ ...value, grades: toggle(value.grades, g) })}
            >
              {reference.data?.grades.find((x) => x.value === g)?.label[lang] ?? g}
            </button>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="mb-2 font-semibold text-slate-700">{t('auth.subjects')}</legend>
        <div className="flex flex-wrap gap-2">
          {(reference.data?.subjects ?? [])
            .filter((s) => s.active || value.subjects.includes(s.code))
            .map((s) => (
              <button
                key={s.code}
                type="button"
                aria-pressed={value.subjects.includes(s.code)}
                className={chip(value.subjects.includes(s.code))}
                onClick={() => onChange({ ...value, subjects: toggle(value.subjects, s.code) })}
              >
                {s.name[lang]}
              </button>
            ))}
        </div>
      </fieldset>
      <Field label={t('tprofile.years')} hint={t('tprofile.years_hint')}>
        {(p) => (
          <Input
            {...p}
            type="number"
            inputMode="numeric"
            min={0}
            max={50}
            className="max-w-32"
            value={value.years}
            onChange={(e) => onChange({ ...value, years: e.target.value })}
          />
        )}
      </Field>
    </>
  );
}

/** A parent closes their account. Their children's accounts stay with the school. */
function CloseAccount() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { logout } = useAuth();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const close = useMutation({
    mutationFn: () => api('/auth/me/delete', { method: 'POST', body: { password } }),
    onSuccess: async () => {
      await logout().catch(() => undefined);
      navigate('/login', { replace: true });
    },
  });
  return (
    <Card>
      <h2 className="text-xl font-black">{t('profile.close_title')}</h2>
      <p className="mt-1 mb-4 text-slate-600">{t('profile.close_text')}</p>
      {open ? (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            close.mutate();
          }}
        >
          {close.error && <Alert>{errorMessage(t, close.error)}</Alert>}
          <Field label={t('profile.close_password')}>
            {(p) => (
              <PasswordInput
                {...p}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                dir="ltr"
                required
              />
            )}
          </Field>
          <div className="flex gap-2">
            <Button type="submit" variant="danger" loading={close.isPending} disabled={!password}>
              {t('profile.close_confirm')}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              {t('admin.cancel')}
            </Button>
          </div>
        </form>
      ) : (
        <Button variant="danger" onClick={() => setOpen(true)}>
          {t('profile.close_title')}
        </Button>
      )}
    </Card>
  );
}
