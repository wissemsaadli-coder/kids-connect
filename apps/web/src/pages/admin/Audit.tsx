import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import { Alert, Button, Card, Field, Input, PageLoader, Select } from '../../components/ui';
import { errorMessage } from '../../lib/errors';

interface AuditItem {
  id: string;
  action: string;
  createdAt: string;
  actor?: { id: string; name: string; role?: string };
  targetType?: string;
  targetId?: string;
  meta?: Record<string, unknown>;
  ip?: string;
}

/** Families of actions to filter on (the part before the dot). */
const FAMILIES = [
  'auth.',
  'user.',
  'teacher.',
  'director.',
  'school.',
  'settings.',
  'subject.',
  'class.',
  'student.',
  'parent.',
  'course.',
  'assignment.',
  'announcement.',
  'home.',
  'message.',
] as const;
const LIMIT = 50;

export default function Audit() {
  const { t, i18n } = useTranslation();
  const [action, setAction] = useState('');
  const [target, setTarget] = useState('');
  const [actor, setActor] = useState<{ id: string; name: string } | null>(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: ['admin', 'audit', action, target, actor?.id, from, to, page],
    queryFn: () =>
      api<{ items: AuditItem[]; total: number }>('/admin/audit', {
        query: {
          action: action || undefined,
          target: target.trim() || undefined,
          actor: actor?.id,
          from: from || undefined,
          // The whole "to" day counts.
          to: to ? `${to}T23:59:59.999Z` : undefined,
          page,
          limit: LIMIT,
        },
      }),
    placeholderData: keepPreviousData,
  });
  const locale = i18n.language === 'ar' ? 'ar-TN' : i18n.language;
  const pages = q.data ? Math.max(1, Math.ceil(q.data.total / LIMIT)) : 1;
  const reset = (fn: () => void) => {
    fn();
    setPage(1);
  };
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-3xl font-black">🧾 {t('audit.title')}</h1>
      <p className="text-slate-600">{t('audit.intro')}</p>
      <Card>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label={t('audit.action')}>
            {(p) => (
              <Select
                {...p}
                value={action}
                onChange={(e) => reset(() => setAction(e.target.value))}
              >
                <option value="">{t('audit.all')}</option>
                {FAMILIES.map((f) => (
                  <option key={f} value={f}>
                    {f.slice(0, -1)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t('audit.target')} hint={t('audit.target_hint')}>
            {(p) => (
              <Input
                {...p}
                dir="ltr"
                value={target}
                onChange={(e) => reset(() => setTarget(e.target.value))}
              />
            )}
          </Field>
          <Field label={t('audit.from')}>
            {(p) => (
              <Input
                {...p}
                type="date"
                value={from}
                onChange={(e) => reset(() => setFrom(e.target.value))}
              />
            )}
          </Field>
          <Field label={t('audit.to')}>
            {(p) => (
              <Input
                {...p}
                type="date"
                value={to}
                onChange={(e) => reset(() => setTo(e.target.value))}
              />
            )}
          </Field>
        </div>
        {actor && (
          <p className="mt-3 flex flex-wrap items-center gap-2">
            {t('audit.only_actor', { name: actor.name || actor.id })}
            <Button size="sm" variant="ghost" onClick={() => reset(() => setActor(null))}>
              ✕ {t('audit.clear')}
            </Button>
          </p>
        )}
      </Card>
      {q.error && <Alert>{errorMessage(t, q.error)}</Alert>}
      {q.isPending ? (
        <PageLoader />
      ) : (
        <Card>
          <p className="mb-3 text-sm text-slate-600">
            {t('audit.count', { count: q.data?.total ?? 0 })}
          </p>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[44rem] text-start text-sm">
              <caption className="sr-only">{t('audit.title')}</caption>
              <thead className="text-slate-600">
                <tr className="border-b border-slate-200">
                  <th scope="col" className="py-2 text-start">
                    {t('audit.when')}
                  </th>
                  <th scope="col" className="text-start">
                    {t('audit.who')}
                  </th>
                  <th scope="col" className="text-start">
                    {t('audit.action')}
                  </th>
                  <th scope="col" className="text-start">
                    {t('audit.target')}
                  </th>
                  <th scope="col" className="text-start">
                    {t('audit.details')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {q.data?.items.map((i) => (
                  <tr key={i.id} className="border-b border-slate-100 align-top">
                    <td className="py-2 whitespace-nowrap tabular-nums">
                      {new Date(i.createdAt).toLocaleString(locale)}
                    </td>
                    <td>
                      {i.actor ? (
                        <button
                          type="button"
                          className="text-start font-semibold text-brand-700 hover:underline"
                          title={t('audit.filter_actor')}
                          onClick={() =>
                            reset(() => setActor({ id: i.actor!.id, name: i.actor!.name }))
                          }
                        >
                          {i.actor.name || i.actor.id}
                        </button>
                      ) : (
                        <span className="text-slate-500">{t('audit.system')}</span>
                      )}
                      {i.ip && (
                        <span className="block text-xs text-slate-500" dir="ltr">
                          {i.ip}
                        </span>
                      )}
                    </td>
                    <td dir="ltr" className="font-mono text-xs">
                      {i.action}
                    </td>
                    <td dir="ltr" className="font-mono text-xs break-all">
                      {i.targetType && `${i.targetType}:`}
                      {i.targetId}
                    </td>
                    <td dir="ltr" className="max-w-xs font-mono text-xs break-all text-slate-600">
                      {i.meta ? JSON.stringify(i.meta) : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {pages > 1 && (
            <nav
              className="mt-4 flex items-center justify-between gap-3"
              aria-label={t('audit.title')}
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
