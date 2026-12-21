import { useDeferredValue, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useTranslation } from 'react-i18next';
import { directorRegisterSchema, teacherRegisterSchema, type Language } from '@kc/shared';
import type { z } from 'zod';
import { api } from '../api/client';
import { usePublicSchools, useReference } from '../api/hooks';
import { CheckEmail } from '../components/CheckEmail';
import { Alert, Button, Card, Field, Input, PasswordInput } from '../components/ui';
import { cn } from '../lib/cn';
import { errorMessage } from '../lib/errors';

type FormValues = z.input<typeof teacherRegisterSchema>;

function Chip({
  selected,
  onClick,
  children,
}: {
  selected: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={cn(
        'min-h-11 rounded-2xl px-4 font-bold ring-2 transition',
        selected
          ? 'bg-brand-700 text-white ring-brand-700'
          : 'bg-white text-slate-700 ring-slate-200 hover:ring-brand-500',
      )}
    >
      {children}
    </button>
  );
}

/** Teachers and school directors ask for an account the same way. */
export default function RegisterTeacher({ role = 'teacher' }: { role?: 'teacher' | 'director' }) {
  const director = role === 'director';
  const { t, i18n } = useTranslation();
  const lang = i18n.language as Language;
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const deferred = useDeferredValue(search);
  const reference = useReference();
  const schools = usePublicSchools(deferred);

  const { register, handleSubmit, control, formState } = useForm<FormValues>({
    resolver: zodResolver(
      (director ? directorRegisterSchema : teacherRegisterSchema) as typeof teacherRegisterSchema,
    ),
    defaultValues: director ? { language: lang } : { language: lang, grades: [], subjects: [] },
  });
  const e = formState.errors;

  const onSubmit = handleSubmit(async (values) => {
    setError(null);
    try {
      await api(`/auth/register/${role}`, { method: 'POST', body: values });
      setSentTo(values.email);
    } catch (err) {
      setError(errorMessage(t, err));
    }
  });

  if (sentTo)
    return (
      <CheckEmail
        email={sentTo}
        extra={director ? t('verify.director_next') : t('verify.teacher_next')}
      />
    );

  return (
    <div className="mx-auto max-w-2xl px-4 py-10">
      <Card>
        <h1 className="text-3xl font-black text-brand-900">
          {director ? t('auth.director_title') : t('auth.teacher_title')}
        </h1>
        <p className="mt-2 mb-6 text-slate-600">
          {director ? t('auth.director_intro') : t('auth.teacher_intro')}
        </p>
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
          {error && <Alert>{error}</Alert>}
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label={t('auth.first_name')} error={e.firstName && t('errors.invalid')}>
              {(p) => <Input {...p} {...register('firstName')} autoComplete="given-name" />}
            </Field>
            <Field label={t('auth.last_name')} error={e.lastName && t('errors.invalid')}>
              {(p) => <Input {...p} {...register('lastName')} autoComplete="family-name" />}
            </Field>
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
                  {...register('phone', { setValueAs: (v: string) => v?.replace(/\s/g, '') })}
                  type="tel"
                  autoComplete="tel"
                  dir="ltr"
                />
              )}
            </Field>
          </div>

          <Controller
            control={control}
            name="schoolId"
            render={({ field }) => (
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-1.5 font-semibold text-slate-700">{t('auth.school')}</legend>
                <Input
                  type="search"
                  value={search}
                  onChange={(ev) => setSearch(ev.target.value)}
                  placeholder={t('auth.school_search')}
                  aria-label={t('auth.school_search')}
                />
                <div
                  className="max-h-56 overflow-y-auto rounded-2xl ring-1 ring-slate-200"
                  role="radiogroup"
                  aria-label={t('auth.school')}
                >
                  {schools.data?.items.length === 0 && (
                    <p className="p-4 text-slate-500">{t('auth.no_school')}</p>
                  )}
                  {schools.data?.items.map((s) => (
                    <label
                      key={s.id}
                      className={cn(
                        'flex min-h-12 cursor-pointer items-center gap-3 border-b border-slate-100 px-4 py-2 last:border-0',
                        field.value === s.id && 'bg-brand-50',
                      )}
                    >
                      <input
                        type="radio"
                        name="school"
                        value={s.id}
                        checked={field.value === s.id}
                        onChange={() => field.onChange(s.id)}
                        className="size-5 accent-brand-700"
                      />
                      <span>
                        <span className="font-bold">
                          {lang === 'ar' && s.nameAr ? s.nameAr : s.name}
                        </span>
                        <span className="block text-sm text-slate-500">
                          {s.delegation} ·{' '}
                          {
                            reference.data?.governorates.find((g) => g.code === s.governorate)
                              ?.name[lang]
                          }
                        </span>
                      </span>
                    </label>
                  ))}
                </div>
                {e.schoolId && (
                  <p className="text-sm font-semibold text-rose-700">{t('errors.required')}</p>
                )}
              </fieldset>
            )}
          />

          {!director && (
            <>
              <Controller
                control={control}
                name="grades"
                render={({ field }) => (
                  <fieldset>
                    <legend className="mb-2 font-semibold text-slate-700">
                      {t('auth.grades')}
                    </legend>
                    <div className="flex flex-wrap gap-2">
                      {reference.data?.grades.map((g) => {
                        const sel = field.value?.includes(g.value) ?? false;
                        return (
                          <Chip
                            key={g.value}
                            selected={sel}
                            onClick={() =>
                              field.onChange(
                                sel
                                  ? field.value!.filter((x) => x !== g.value)
                                  : [...(field.value ?? []), g.value],
                              )
                            }
                          >
                            {g.label[lang]}
                          </Chip>
                        );
                      })}
                    </div>
                    {e.grades && (
                      <p className="mt-1 text-sm font-semibold text-rose-700">
                        {t('errors.required')}
                      </p>
                    )}
                  </fieldset>
                )}
              />

              <Controller
                control={control}
                name="subjects"
                render={({ field }) => (
                  <fieldset>
                    <legend className="mb-2 font-semibold text-slate-700">
                      {t('auth.subjects')}
                    </legend>
                    <div className="flex flex-wrap gap-2">
                      {reference.data?.subjects
                        .filter((s) => s.active)
                        .map((s) => {
                          const sel = field.value?.includes(s.code) ?? false;
                          return (
                            <Chip
                              key={s.code}
                              selected={sel}
                              onClick={() =>
                                field.onChange(
                                  sel
                                    ? field.value!.filter((x) => x !== s.code)
                                    : [...(field.value ?? []), s.code],
                                )
                              }
                            >
                              {s.name[lang]}
                            </Chip>
                          );
                        })}
                    </div>
                    {e.subjects && (
                      <p className="mt-1 text-sm font-semibold text-rose-700">
                        {t('errors.required')}
                      </p>
                    )}
                  </fieldset>
                )}
              />
            </>
          )}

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
          <Button type="submit" variant="sun" size="lg" loading={formState.isSubmitting}>
            {t('auth.submit_request')}
          </Button>
        </form>
      </Card>
    </div>
  );
}
