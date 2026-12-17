import { useDeferredValue, useState } from 'react';
import { Link } from 'react-router';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { GRADES } from '@kc/shared';
import { api } from '../../api/client';
import type { ClassSummary, Page } from '../../api/types';
import { useLabels } from '../../api/useClassNames';
import { Alert, Badge, Button, Card, Field, Input, PageLoader, Select } from '../../components/ui';
import { errorMessage } from '../../lib/errors';
import { ClassCard } from './Classes';

/** Students browse public classes and ask to join (or are told to use a code). */
export default function Discover() {
  const { t } = useTranslation();
  const labels = useLabels();
  const qc = useQueryClient();
  const [grade, setGrade] = useState('');
  const [q, setQ] = useState('');
  const deferred = useDeferredValue(q);
  const list = useQuery({
    queryKey: ['classes', 'discover', grade, deferred],
    queryFn: () =>
      api<Page<ClassSummary>>('/classes/discover', { query: { grade, q: deferred, limit: 30 } }),
    placeholderData: keepPreviousData,
  });
  const ask = useMutation({
    mutationFn: (id: string) => api(`/classes/${id}/join-requests`, { method: 'POST', body: {} }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['classes', 'discover'] }),
  });
  const cancel = useMutation({
    mutationFn: (id: string) => api(`/classes/${id}/join-requests/mine`, { method: 'DELETE' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['classes', 'discover'] }),
  });

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link to="/app/classes" className="font-bold text-brand-700 hover:underline">
          ← {t('classes.my_classes')}
        </Link>
        <h1 className="mt-2 text-3xl font-black">🔎 {t('classes.discover')}</h1>
      </div>
      <Card className="grid gap-4 sm:grid-cols-2">
        <Field label={t('admin.search')}>
          {(p) => <Input {...p} value={q} onChange={(e) => setQ(e.target.value)} type="search" />}
        </Field>
        <Field label={t('classes.grade')}>
          {(p) => (
            <Select {...p} value={grade} onChange={(e) => setGrade(e.target.value)}>
              <option value="">{t('classes.all_grades')}</option>
              {GRADES.map((g) => (
                <option key={g} value={g}>
                  {labels.grade(g)}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </Card>
      {(list.error ?? ask.error ?? cancel.error) && (
        <Alert>{errorMessage(t, list.error ?? ask.error ?? cancel.error)}</Alert>
      )}
      {list.isLoading && <PageLoader />}
      {list.data?.items.length === 0 && (
        <Card className="text-center text-slate-500">{t('classes.nothing_found')}</Card>
      )}
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {list.data?.items.map((c) => (
          <li key={c.id} className="flex flex-col gap-2">
            <ClassCard c={c} />
            {c.joinMode === 'code' ? (
              <p className="px-2 text-sm text-slate-600">{t('classes.needs_code')}</p>
            ) : c.myRequest === 'pending' ? (
              <div className="flex flex-wrap items-center gap-2 px-2">
                <Badge tone="amber">{t('classes.request_pending')}</Badge>
                <Button variant="ghost" onClick={() => cancel.mutate(c.id)}>
                  {t('classes.cancel_request')}
                </Button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  loading={ask.isPending && ask.variables === c.id}
                  onClick={() => ask.mutate(c.id)}
                >
                  🙋 {t('classes.ask_to_join')}
                </Button>
                {c.myRequest === 'rejected' && (
                  <Badge tone="red">{t('classes.request_rejected')}</Badge>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
