import { useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { Language } from '@kc/shared';
import { api } from '../../api/client';
import { useReference } from '../../api/hooks';
import type { Page, TeacherDocument, User } from '../../api/types';
import { formatSize, useDocumentViewer } from '../../components/DocumentViewer';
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
  // Which teacher has a reason form open, and for which decision.
  const [action, setAction] = useState<{
    id: string;
    decision: 'reject' | 'request_changes';
  } | null>(null);
  const [reason, setReason] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const reference = useReference();

  const list = useQuery({
    queryKey: ['teachers', status, page],
    queryFn: () => api<Page<User>>('/teachers', { query: { status, page, limit: 10 } }),
    placeholderData: keepPreviousData,
  });

  const review = useMutation({
    mutationFn: (v: {
      id: string;
      decision: 'approve' | 'reject' | 'request_changes';
      reason?: string;
    }) =>
      api(`/teachers/${v.id}/review`, {
        method: 'POST',
        body:
          v.decision === 'approve'
            ? { decision: 'approve' }
            : { decision: v.decision, reason: v.reason },
      }),
    onSuccess: () => {
      setAction(null);
      setOpenId(null);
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
            <Card className="flex flex-col gap-4">
              <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                <div className="flex flex-col gap-1">
                  <p className="text-lg font-black">
                    {u.firstName} {u.lastName}
                  </p>
                  <p className="text-slate-500" dir="ltr">
                    {u.email} {u.phone && `· ${u.phone}`}
                  </p>
                  {u.submittedAt && status === 'pending' && (
                    <p className="text-sm text-slate-500">
                      {t('review.submitted_on', {
                        date: new Date(u.submittedAt).toLocaleDateString(
                          lang === 'ar' ? 'ar-TN' : lang,
                        ),
                      })}
                    </p>
                  )}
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
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="secondary"
                    aria-expanded={openId === u.id}
                    onClick={() => setOpenId(openId === u.id ? null : u.id)}
                  >
                    {openId === u.id ? t('review.hide_documents') : t('review.documents')}
                  </Button>
                  {status === 'pending' && action?.id !== u.id && (
                    <>
                      <Button
                        onClick={() => review.mutate({ id: u.id, decision: 'approve' })}
                        loading={review.isPending && review.variables?.id === u.id}
                      >
                        {t('review.approve')}
                      </Button>
                      <Button
                        variant="ghost"
                        onClick={() => setAction({ id: u.id, decision: 'request_changes' })}
                      >
                        {t('review.request_changes')}
                      </Button>
                      <Button
                        variant="ghost"
                        className="text-rose-700"
                        onClick={() => setAction({ id: u.id, decision: 'reject' })}
                      >
                        {t('review.reject')}
                      </Button>
                    </>
                  )}
                </div>
                {action?.id === u.id && (
                  <form
                    className="flex w-full flex-col gap-2 md:max-w-sm"
                    onSubmit={(e) => {
                      e.preventDefault();
                      review.mutate({ id: u.id, decision: action.decision, reason });
                    }}
                  >
                    <Field
                      label={
                        action.decision === 'reject'
                          ? t('review.reason')
                          : t('review.changes_reason')
                      }
                    >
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
                      <Button
                        type="submit"
                        variant={action.decision === 'reject' ? 'danger' : 'primary'}
                        disabled={reason.trim().length < 5}
                        loading={review.isPending}
                      >
                        {action.decision === 'reject'
                          ? t('review.confirm_reject')
                          : t('review.confirm_changes')}
                      </Button>
                      <Button type="button" variant="ghost" onClick={() => setAction(null)}>
                        {t('admin.cancel')}
                      </Button>
                    </div>
                  </form>
                )}
              </div>
              {openId === u.id && <TeacherDocuments id={u.id} />}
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

/** The proof documents of one teacher, fetched only when a reviewer opens them. */
function TeacherDocuments({ id }: { id: string }) {
  const { t } = useTranslation();
  const viewer = useDocumentViewer();
  const detail = useQuery({
    queryKey: ['teachers', 'detail', id],
    queryFn: () => api<{ user: User; documents: TeacherDocument[] }>(`/teachers/${id}`),
  });
  if (detail.isLoading) return <PageLoader />;
  if (detail.error) return <Alert>{errorMessage(t, detail.error)}</Alert>;
  const docs = detail.data?.documents ?? [];
  return (
    <div className="flex flex-col gap-2 border-t border-slate-100 pt-4">
      {viewer.viewer}
      {docs.length === 0 && <p className="text-slate-500">{t('review.no_documents')}</p>}
      <ul className="grid gap-2 sm:grid-cols-2">
        {docs.map((d) => (
          <li
            key={d.id}
            className="flex items-center justify-between gap-3 rounded-2xl bg-slate-50 p-3"
          >
            <div className="min-w-0">
              <p className="font-bold">{t(`docs.${d.type}`)}</p>
              <p className="truncate text-sm text-slate-500">
                {d.deleted ? (
                  t('review.document_purged')
                ) : (
                  <bdi dir="ltr">{formatSize(d.size)}</bdi>
                )}
              </p>
            </div>
            {!d.deleted && (
              <Button
                variant="secondary"
                loading={viewer.loadingId === d.id}
                onClick={() => void viewer.open(`/teachers/${id}/documents/${d.id}/file`, d)}
              >
                {t('application.view')}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
