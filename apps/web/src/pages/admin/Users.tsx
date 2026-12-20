import { useDeferredValue, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ROLES, type Role } from '@kc/shared';
import { api } from '../../api/client';
import type { Page, User } from '../../api/types';
import { useAuth } from '../../auth/AuthContext';
import { Alert, Badge, Button, Card, Field, Input, PageLoader, Select } from '../../components/ui';
import { errorMessage } from '../../lib/errors';

const LIMIT = 20;

function UserRow({ u, self }: { u: User; self: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const done = () => qc.invalidateQueries({ queryKey: ['admin', 'users'] });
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
  const error = status.error ?? reset.error;
  return (
    <li className="flex flex-col gap-3 py-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-bold">
          {u.firstName} {u.lastName}
        </span>
        <Badge tone="blue">{t(`dash.role_${u.role}`)}</Badge>
        <Badge tone={u.status === 'active' ? 'green' : u.status === 'suspended' ? 'red' : 'amber'}>
          {t(`users.status_${u.status}`)}
        </Badge>
        {u.twoFactorEnabled && <Badge tone="green">🔐 {t('users.two_factor_on')}</Badge>}
      </div>
      <span dir="ltr" className="self-start text-sm text-slate-600">
        {u.email ?? u.username}
      </span>
      {error && <Alert>{errorMessage(t, error)}</Alert>}
      {!self && (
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
  const [page, setPage] = useState(1);
  const search = useDeferredValue(q);
  const query = useQuery({
    queryKey: ['admin', 'users', search, role, page],
    queryFn: () =>
      api<Page<User>>('/admin/users', {
        query: { q: search || undefined, role: role || undefined, page, limit: LIMIT },
      }),
    placeholderData: keepPreviousData,
  });
  const pages = query.data ? Math.max(1, Math.ceil(query.data.total / LIMIT)) : 1;
  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <h1 className="text-3xl font-black">{t('users.title')}</h1>
      <Card>
        <div className="grid gap-4 sm:grid-cols-2">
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
