import { useDeferredValue, useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link } from 'react-router';
import { zodResolver } from '@hookform/resolvers/zod';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { createDirectorSchema, createSchoolSchema, type Language } from '@kc/shared';
import type { z } from 'zod';
import { api } from '../../api/client';
import { useReference } from '../../api/hooks';
import type { Page, School, User } from '../../api/types';
import {
  Alert,
  Badge,
  Button,
  Card,
  Field,
  Input,
  PageLoader,
  PasswordInput,
  Select,
} from '../../components/ui';
import { errorMessage } from '../../lib/errors';

function NewSchoolForm({ onDone }: { onDone: () => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as Language;
  const reference = useReference();
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState } = useForm<z.input<typeof createSchoolSchema>>({
    resolver: zodResolver(createSchoolSchema),
    defaultValues: { type: 'public' },
  });
  const e = formState.errors;
  const submit = handleSubmit(async (values) => {
    setError(null);
    try {
      await api('/admin/schools', {
        method: 'POST',
        body: { ...values, code: values.code || undefined, nameAr: values.nameAr || undefined },
      });
      await qc.invalidateQueries({ queryKey: ['admin', 'schools'] });
      onDone();
    } catch (err) {
      setError(errorMessage(t, err));
    }
  });
  return (
    <Card>
      <form onSubmit={submit} noValidate className="grid gap-4 sm:grid-cols-2">
        {error && (
          <div className="sm:col-span-2">
            <Alert>{error}</Alert>
          </div>
        )}
        <Field label={t('admin.name')} error={e.name && t('errors.invalid')}>
          {(p) => <Input {...p} {...register('name')} />}
        </Field>
        <Field label={t('admin.name_ar')} error={e.nameAr && t('errors.invalid')}>
          {(p) => <Input {...p} {...register('nameAr')} dir="rtl" />}
        </Field>
        <Field label={t('admin.type')}>
          {(p) => (
            <Select {...p} {...register('type')}>
              <option value="public">{t('admin.public')}</option>
              <option value="private">{t('admin.private')}</option>
            </Select>
          )}
        </Field>
        <Field label={t('admin.governorate')} error={e.governorate && t('errors.required')}>
          {(p) => (
            <Select {...p} {...register('governorate')} defaultValue="">
              <option value="" disabled>
                —
              </option>
              {reference.data?.governorates.map((g) => (
                <option key={g.code} value={g.code}>
                  {g.name[lang]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={t('admin.delegation')} error={e.delegation && t('errors.invalid')}>
          {(p) => <Input {...p} {...register('delegation')} />}
        </Field>
        <Field label={t('admin.code')} error={e.code && t('errors.invalid')}>
          {(p) => (
            <Input
              {...p}
              {...register('code', { setValueAs: (v: string) => v || undefined })}
              dir="ltr"
            />
          )}
        </Field>
        <div className="flex gap-2 sm:col-span-2">
          <Button type="submit" loading={formState.isSubmitting}>
            {t('admin.create')}
          </Button>
          <Button type="button" variant="ghost" onClick={onDone}>
            {t('admin.cancel')}
          </Button>
        </div>
      </form>
    </Card>
  );
}

function Directors({ school }: { school: School }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const list = useQuery({
    queryKey: ['admin', 'schools', school.id, 'directors'],
    queryFn: () => api<{ items: User[] }>(`/admin/schools/${school.id}/directors`),
  });
  const form = useForm<z.input<typeof createDirectorSchema>>({
    resolver: zodResolver(createDirectorSchema),
    defaultValues: { language: i18n.language as Language },
  });
  const create = useMutation({
    mutationFn: (v: z.input<typeof createDirectorSchema>) =>
      api(`/admin/schools/${school.id}/directors`, { method: 'POST', body: v }),
    onSuccess: () => {
      form.reset();
      setAdding(false);
      void qc.invalidateQueries({ queryKey: ['admin', 'schools', school.id, 'directors'] });
    },
  });
  const e = form.formState.errors;
  return (
    <div className="mt-3 flex flex-col gap-2 border-t border-slate-100 pt-3">
      <p className="font-bold text-slate-700">{t('admin.directors')}</p>
      {list.data?.items.length === 0 && <p className="text-slate-500">{t('admin.no_directors')}</p>}
      <ul className="flex flex-col gap-1">
        {list.data?.items.map((d) => (
          <li key={d.id} className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">
              {d.firstName} {d.lastName}
            </span>
            <span className="text-slate-500" dir="ltr">
              {d.email}
            </span>
          </li>
        ))}
      </ul>
      {!adding && (
        <Button variant="secondary" className="w-fit" onClick={() => setAdding(true)}>
          + {t('admin.add_director')}
        </Button>
      )}
      {adding && (
        <form
          onSubmit={form.handleSubmit((v) => create.mutate(v))}
          noValidate
          className="grid gap-3 sm:grid-cols-2"
        >
          {create.error && (
            <div className="sm:col-span-2">
              <Alert>{errorMessage(t, create.error)}</Alert>
            </div>
          )}
          <Field label={t('auth.first_name')} error={e.firstName && t('errors.invalid')}>
            {(p) => <Input {...p} {...form.register('firstName')} />}
          </Field>
          <Field label={t('auth.last_name')} error={e.lastName && t('errors.invalid')}>
            {(p) => <Input {...p} {...form.register('lastName')} />}
          </Field>
          <Field label={t('auth.email')} error={e.email && t('errors.invalid')}>
            {(p) => <Input {...p} {...form.register('email')} type="email" dir="ltr" />}
          </Field>
          <Field
            label={t('auth.password')}
            hint={t('auth.password_hint')}
            error={e.password && t('errors.password_weak')}
          >
            {(p) => (
              <PasswordInput
                {...p}
                {...form.register('password')}
                autoComplete="new-password"
                dir="ltr"
              />
            )}
          </Field>
          <div className="flex gap-2 sm:col-span-2">
            <Button type="submit" loading={create.isPending}>
              {t('admin.create')}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setAdding(false)}>
              {t('admin.cancel')}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

export default function Schools() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as Language;
  const reference = useReference();
  const [creating, setCreating] = useState(false);
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const deferred = useDeferredValue(q);
  const list = useQuery({
    queryKey: ['admin', 'schools', deferred, page],
    queryFn: () => api<Page<School>>('/admin/schools', { query: { q: deferred, page, limit: 20 } }),
    placeholderData: keepPreviousData,
  });

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-black">{t('admin.schools_title')}</h1>
        {!creating && <Button onClick={() => setCreating(true)}>+ {t('admin.new_school')}</Button>}
      </div>
      {creating && <NewSchoolForm onDone={() => setCreating(false)} />}
      <Input
        type="search"
        placeholder={t('admin.search')}
        aria-label={t('admin.search')}
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setPage(1);
        }}
      />
      {list.isLoading && <PageLoader />}
      {list.error && <Alert>{errorMessage(t, list.error)}</Alert>}
      <ul className="grid gap-3 md:grid-cols-2">
        {list.data?.items.map((s) => (
          <li key={s.id}>
            <Card>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-lg font-black">
                    {lang === 'ar' && s.nameAr ? s.nameAr : s.name}
                  </p>
                  <p className="text-slate-500">
                    {s.delegation} ·{' '}
                    {reference.data?.governorates.find((g) => g.code === s.governorate)?.name[lang]}
                    {s.code && <span dir="ltr"> · {s.code}</span>}
                  </p>
                </div>
                <div className="flex flex-col items-end gap-1">
                  <Badge tone="blue">{t(`admin.${s.type}`)}</Badge>
                  <Badge tone={s.active ? 'green' : 'red'}>
                    {t(s.active ? 'admin.active' : 'admin.inactive')}
                  </Badge>
                </div>
              </div>
              <Button
                variant="ghost"
                className="mt-2"
                aria-expanded={open === s.id}
                onClick={() => setOpen(open === s.id ? null : s.id)}
              >
                {t('admin.directors')} {open === s.id ? '▲' : '▼'}
              </Button>
              <Link
                to={`/app/school?schoolId=${s.id}`}
                className="ms-2 inline-flex min-h-11 items-center rounded-2xl px-4 font-bold text-brand-700 hover:bg-slate-100"
              >
                📈 {t('school.title')}
              </Link>
              {open === s.id && <Directors school={s} />}
            </Card>
          </li>
        ))}
      </ul>
      {list.data && list.data.total > list.data.limit && (
        <nav className="flex items-center justify-center gap-3" aria-label="pagination">
          <Button variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            {t('common.previous')}
          </Button>
          <span>{t('common.page', { page })}</span>
          <Button
            variant="secondary"
            disabled={page * list.data.limit >= list.data.total}
            onClick={() => setPage((p) => p + 1)}
          >
            {t('common.next')}
          </Button>
        </nav>
      )}
    </div>
  );
}
