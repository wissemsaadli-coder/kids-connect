import { useDeferredValue, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ACCOUNT_STATUSES, LANGUAGES, ROLES, type Role } from '@kc/shared';
import { api } from '../../api/client';
import type { Page, User } from '../../api/types';
import { useAuth } from '../../auth/AuthContext';
import { Alert, Badge, Button, Card, Field, Input, PageLoader, Select } from '../../components/ui';
import { errorMessage } from '../../lib/errors';
import { ConfirmButton } from '../courses/CourseDetail';

const LIMIT = 20;
const LANGUAGE_NAMES = { ar: 'عربي', fr: 'Français', en: 'English' } as const;

function UserRow({ u, self }: { u: User; self: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const [edit, setEdit] = useState<null | {
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
    language: User['language'];
  }>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const done = () => qc.invalidateQueries({ queryKey: ['admin', 'users'] });
  const update = useMutation({
    mutationFn: (v: NonNullable<typeof edit>) =>
      api(`/admin/users/${u.id}`, {
        method: 'PATCH',
        body: {
          firstName: v.firstName,
          lastName: v.lastName,
          language: v.language,
          ...(u.role === 'student' ? {} : { email: v.email }),
          phone: v.phone.trim() ? v.phone.replace(/\s/g, '') : null,
        },
      }),
    onSuccess: () => {
      setEdit(null);
      return done();
    },
  });
  const passwordReset = useMutation({
    mutationFn: () =>
      api<{ password?: string; sentTo?: string }>(`/admin/users/${u.id}/password-reset`, {
        method: 'POST',
      }),
    onSuccess: (r) =>
      setNotice(
        r.password
          ? t('users.new_password', { password: r.password })
          : t('users.reset_sent', { email: r.sentTo }),
      ),
  });
  const remove = useMutation({
    mutationFn: () => api(`/admin/users/${u.id}`, { method: 'DELETE' }),
    onSuccess: done,
  });
  const status = useMutation({
    mutationFn: (next: 'active' | 'suspended') =>
      api(`/admin/users/${u.id}/status`, { method: 'PATCH', body: { status: next } }),
    onSuccess: done,
  });
  const reset = useMutation({
    mutationFn: () => api(`/admin/users/${u.id}/two-factor/reset`, { method: 'POST' }),
    onSuccess: () => {
      setConfirm(false);
      return done();
    },
  });
  const error = status.error ?? reset.error ?? update.error ?? passwordReset.error ?? remove.error;
  const deleted = u.status === 'deleted';
  return (
    <li className="flex flex-col gap-3 py-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-bold">
          {u.firstName} {u.lastName}
        </span>
        <Badge tone="blue">{t(`dash.role_${u.role}`)}</Badge>
        <Badge
          tone={
            u.status === 'active' ? 'green' : u.status === 'suspended' || deleted ? 'red' : 'amber'
          }
        >
          {t(`users.status_${u.status}`)}
        </Badge>
        {u.twoFactorEnabled && <Badge tone="green">🔐 {t('users.two_factor_on')}</Badge>}
      </div>
      <span dir="ltr" className="self-start text-sm text-slate-600">
        {u.email ?? u.username}
      </span>
      {error && <Alert>{errorMessage(t, error)}</Alert>}
      {notice && (
        <Alert tone="success">
          <span dir="auto">{notice}</span>
        </Alert>
      )}
      {edit && (
        <form
          className="grid gap-3 rounded-2xl bg-slate-50 p-4 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            update.mutate(edit);
          }}
        >
          <Field label={t('auth.first_name')}>
            {(p) => (
              <Input
                {...p}
                value={edit.firstName}
                required
                onChange={(e) => setEdit({ ...edit, firstName: e.target.value })}
              />
            )}
          </Field>
          <Field label={t('auth.last_name')}>
            {(p) => (
              <Input
                {...p}
                value={edit.lastName}
                required
                onChange={(e) => setEdit({ ...edit, lastName: e.target.value })}
              />
            )}
          </Field>
          {u.role !== 'student' && (
            <Field label={t('auth.email')} hint={t('users.email_hint')}>
              {(p) => (
                <Input
                  {...p}
                  type="email"
                  dir="ltr"
                  value={edit.email}
                  required
                  onChange={(e) => setEdit({ ...edit, email: e.target.value })}
                />
              )}
            </Field>
          )}
          <Field label={t('auth.phone')}>
            {(p) => (
              <Input
                {...p}
                type="tel"
                dir="ltr"
                value={edit.phone}
                onChange={(e) => setEdit({ ...edit, phone: e.target.value })}
              />
            )}
          </Field>
          <Field label={t('nav.language')}>
            {(p) => (
              <Select
                {...p}
                value={edit.language}
                onChange={(e) => setEdit({ ...edit, language: e.target.value as User['language'] })}
              >
                {LANGUAGES.map((l) => (
                  <option key={l} value={l} lang={l}>
                    {LANGUAGE_NAMES[l]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <div className="flex items-end gap-2 sm:col-span-2">
            <Button type="submit" loading={update.isPending}>
              {t('admin.save')}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setEdit(null)}>
              {t('admin.cancel')}
            </Button>
          </div>
        </form>
      )}
      {!self && !deleted && !edit && (
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="secondary"
            onClick={() =>
              setEdit({
                firstName: u.firstName,
                lastName: u.lastName,
                email: u.email ?? '',
                phone: u.phone ?? '',
                language: u.language,
              })
            }
          >
            ✏️ {t('users.edit')}
          </Button>
          {u.status !== 'suspended' && (
            <Button
              size="sm"
              variant="secondary"
              loading={passwordReset.isPending}
              onClick={() => passwordReset.mutate()}
            >
              🔑 {u.role === 'student' ? t('users.new_password_button') : t('users.send_reset')}
            </Button>
          )}
          <ConfirmButton
            label={`🗑️ ${t('users.delete')}`}
            question={t('users.delete_confirm')}
            loading={remove.isPending}
            onConfirm={() => remove.mutate()}
          />
        </div>
      )}
      {!self && !deleted && (
        <div className="flex flex-wrap gap-2">
          {u.status === 'active' && (
            <Button
              size="sm"
              variant="secondary"
              loading={status.isPending}
              onClick={() => status.mutate('suspended')}
            >
              {t('users.suspend')}
            </Button>
          )}
          {u.status === 'suspended' && (
            <Button
              size="sm"
              variant="secondary"
              loading={status.isPending}
              onClick={() => status.mutate('active')}
            >
              {t('users.reactivate')}
            </Button>
          )}
          {u.twoFactorEnabled &&
            (confirm ? (
              <>
                <Button
                  size="sm"
                  variant="danger"
                  loading={reset.isPending}
                  onClick={() => reset.mutate()}
                >
                  {t('users.reset_confirm')}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setConfirm(false)}>
                  {t('admin.cancel')}
                </Button>
              </>
            ) : (
              <Button size="sm" variant="secondary" onClick={() => setConfirm(true)}>
                {t('users.reset_two_factor')}
              </Button>
            ))}
        </div>
      )}
      {confirm && <p className="text-sm text-slate-700">{t('users.reset_help')}</p>}
    </li>
  );
}

export default function Users() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [q, setQ] = useState('');
  const [role, setRole] = useState<Role | ''>('');
  const [status, setStatus] = useState<User['status'] | ''>('');
  const [page, setPage] = useState(1);
  const search = useDeferredValue(q);
  const query = useQuery({
    queryKey: ['admin', 'users', search, role, status, page],
    queryFn: () =>
      api<Page<User>>('/admin/users', {
        query: {
          q: search || undefined,
          role: role || undefined,
          status: status || undefined,
          page,
          limit: LIMIT,
        },
      }),
    placeholderData: keepPreviousData,
  });
  const pages = query.data ? Math.max(1, Math.ceil(query.data.total / LIMIT)) : 1;
  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <h1 className="text-3xl font-black">{t('users.title')}</h1>
      <Card>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label={t('admin.search')}>
            {(p) => (
              <Input
                {...p}
                type="search"
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  setPage(1);
                }}
              />
            )}
          </Field>
          <Field label={t('users.role')}>
            {(p) => (
              <Select
                {...p}
                value={role}
                onChange={(e) => {
                  setRole(e.target.value as Role | '');
                  setPage(1);
                }}
              >
                <option value="">{t('users.all_roles')}</option>
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {t(`dash.role_${r}`)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t('users.status')}>
            {(p) => (
              <Select
                {...p}
                value={status}
                onChange={(e) => {
                  setStatus(e.target.value as User['status'] | '');
                  setPage(1);
                }}
              >
                <option value="">{t('users.all_statuses')}</option>
                {ACCOUNT_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {t(`users.status_${st}`)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
      </Card>
      {query.isLoading || !query.data ? (
        <PageLoader />
      ) : (
        <Card>
          {query.data.items.length === 0 ? (
            <p className="text-slate-600">{t('users.empty')}</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {query.data.items.map((u) => (
                <UserRow key={u.id} u={u} self={u.id === user?.id} />
              ))}
            </ul>
          )}
          {pages > 1 && (
            <nav
              className="mt-4 flex items-center justify-between gap-3"
              aria-label={t('users.title')}
            >
              <Button
                size="sm"
                variant="secondary"
                disabled={page <= 1}
                onClick={() => setPage(page - 1)}
              >
                {t('common.previous')}
              </Button>
              <span>{t('common.page', { page })}</span>
              <Button
                size="sm"
                variant="secondary"
                disabled={page >= pages}
                onClick={() => setPage(page + 1)}
              >
                {t('common.next')}
              </Button>
            </nav>
          )}
        </Card>
      )}
    </div>
  );
}
