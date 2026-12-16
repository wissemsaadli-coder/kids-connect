import { useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { Language } from '@kc/shared';
import { api } from '../../api/client';
import { useReference } from '../../api/hooks';
import type { Page, User } from '../../api/types';
import { Alert, Badge, Button, Card, Field, Input, PageLoader } from '../../components/ui';
import { cn } from '../../lib/cn';
import { errorMessage } from '../../lib/errors';

const STATUSES = ['pending', 'active', 'rejected'] as const;

/** Used by directors (own school, enforced by the API) and admins (all schools). */
export default function TeacherReview() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as Language;
  const qc = useQueryClient();
  const [status, setStatus] = useState<(typeof STATUSES)[number]>('pending');
  const [page, setPage] = useState(1);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const reference = useReference();

  const list = useQuery({
    queryKey: ['teachers', status, page],
    queryFn: () => api<Page<User>>('/teachers', { query: { status, page, limit: 10 } }),
    placeholderData: keepPreviousData,
  });

  const review = useMutation({
    mutationFn: (v: { id: string; decision: 'approve' | 'reject'; reason?: string }) =>
      api(`/teachers/${v.id}/review`, {
        method: 'POST',
        body:
          v.decision === 'approve'
            ? { decision: 'approve' }
            : { decision: 'reject', reason: v.reason },
      }),
    onSuccess: () => {
      setRejecting(null);
      setReason('');
      void qc.invalidateQueries({ queryKey: ['teachers'] });
      void qc.invalidateQueries({ queryKey: ['admin', 'stats'] });
    },
  });

  const subjectName = (code: string) =>
    reference.data?.subjects.find((s) => s.code === code)?.name[lang] ?? code;

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-3xl font-black">{t('review.title')}</h1>
      <div role="tablist" className="flex flex-wrap gap-2">
        {STATUSES.map((s) => (
          <button
            key={s}
            role="tab"
            aria-selected={status === s}
            onClick={() => {
              setStatus(s);
              setPage(1);
            }}
            className={cn(
              'min-h-11 rounded-2xl px-4 font-bold',
              status === s ? 'bg-brand-700 text-white' : 'bg-white ring-1 ring-slate-200',
            )}
          >
            {t(`review.${s}`)}
          </button>
        ))}
      </div>
      {review.error && <Alert>{errorMessage(t, review.error)}</Alert>}
      {list.isLoading && <PageLoader />}
      {list.error && <Alert>{errorMessage(t, list.error)}</Alert>}
      {list.data?.items.length === 0 && (
        <Card className="text-center text-lg text-slate-500">
          <span aria-hidden="true">🎉 </span>
          {t('review.empty')}
        </Card>
      )}
      <ul className="flex flex-col gap-3">
        {list.data?.items.map((u) => (
          <li key={u.id}>
            <Card className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
              <div className="flex flex-col gap-1">
                <p className="text-lg font-black">
                  {u.firstName} {u.lastName}
                </p>
                <p className="text-slate-500" dir="ltr">
                  {u.email} {u.phone && `· ${u.phone}`}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {u.grades?.map((g) => (
                    <Badge key={g} tone="blue">
                      {reference.data?.grades.find((x) => x.value === g)?.label[lang]}
                    </Badge>
                  ))}
                  {u.subjects?.map((s) => (
                    <Badge key={s}>{subjectName(s)}</Badge>
                  ))}
                </div>
              </div>
              {status === 'pending' && rejecting !== u.id && (
                <div className="flex gap-2">
                  <Button
                    onClick={() => review.mutate({ id: u.id, decision: 'approve' })}
                    loading={review.isPending && review.variables?.id === u.id}
                  >
                    {t('review.approve')}
                  </Button>
                  <Button variant="secondary" onClick={() => setRejecting(u.id)}>
                    {t('review.reject')}
                  </Button>
                </div>
              )}
              {rejecting === u.id && (
                <form
                  className="flex w-full flex-col gap-2 md:max-w-sm"
                  onSubmit={(e) => {
                    e.preventDefault();
                    review.mutate({ id: u.id, decision: 'reject', reason });
                  }}
                >
                  <Field label={t('review.reason')}>
                    {(p) => (
                      <Input
                        {...p}
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        minLength={5}
                        required
                      />
                    )}
                  </Field>
                  <div className="flex gap-2">
                    <Button type="submit" variant="danger" disabled={reason.trim().length < 5}>
                      {t('review.confirm_reject')}
                    </Button>
                    <Button type="button" variant="ghost" onClick={() => setRejecting(null)}>
                      {t('admin.cancel')}
                    </Button>
                  </div>
                </form>
              )}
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
