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
import { HandoverPicker } from '../../components/HandoverPicker';
import { errorMessage } from '../../lib/errors';

const STATUSES = ['pending', 'active', 'suspended', 'rejected'] as const;

type Kind = 'teachers' | 'directors';
type Row = User & { schoolName?: string };

/**
 * Teachers: used by directors (own school, enforced by the API) and admins
 * (all schools). Directors: admins review school directors who asked for
 * an account.
 */
export default function TeacherReview({ kind = 'teachers' }: { kind?: Kind }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as Language;
  const qc = useQueryClient();
  const [status, setStatus] = useState<(typeof STATUSES)[number]>('pending');
  const [removing, setRemoving] = useState<string | null>(null);
  const [handing, setHanding] = useState<string | null>(null);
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
    queryKey: [kind, status, page],
    queryFn: () => api<Page<Row>>(`/${kind}`, { query: { status, page, limit: 10 } }),
    placeholderData: keepPreviousData,
  });

  const review = useMutation({
    mutationFn: (v: {
      id: string;
      decision: 'approve' | 'reject' | 'request_changes';
      reason?: string;
    }) =>
      api(`/${kind}/${v.id}/review`, {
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
      void qc.invalidateQueries({ queryKey: [kind] });
      void qc.invalidateQueries({ queryKey: ['admin', 'stats'] });
    },
  });

  // A teacher who left the school is removed (suspended), and can be taken back.
  const changeStatus = useMutation({
    mutationFn: (v: { id: string; status: 'active' | 'suspended'; reason?: string }) =>
      api(`/teachers/${v.id}/status`, {
        method: 'POST',
        body: v.status === 'active' ? { status: 'active' } : { status: v.status, reason: v.reason },
      }),
    onSuccess: () => {
      setRemoving(null);
      setReason('');
      void qc.invalidateQueries({ queryKey: [kind] });
      void qc.invalidateQueries({ queryKey: ['school', 'stats'] });
    },
  });
  const statuses = kind === 'directors' ? STATUSES.filter((s) => s !== 'suspended') : STATUSES;

  const subjectName = (code: string) =>
    reference.data?.subjects.find((s) => s.code === code)?.name[lang] ?? code;

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-3xl font-black">
        {kind === 'directors' ? t('review.directors_title') : t('review.title')}
      </h1>
      <div role="tablist" className="flex flex-wrap gap-2">
        {statuses.map((s) => (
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
      {changeStatus.error && <Alert>{errorMessage(t, changeStatus.error)}</Alert>}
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
                  {u.schoolName && (
                    <p className="font-semibold text-brand-900">🏫 {u.schoolName}</p>
                  )}
                  {u.removedReason && (
                    <p className="text-sm text-slate-600">
                      {t('review.removed_reason', { reason: u.removedReason })}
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
                  {kind === 'teachers' && status === 'active' && removing !== u.id && (
                    <Button
                      variant="ghost"
                      className="text-rose-700"
                      onClick={() => setRemoving(u.id)}
                    >
                      {t('review.remove')}
                    </Button>
                  )}
                  {kind === 'teachers' &&
                    (status === 'active' || status === 'suspended') &&
                    handing !== u.id && (
                      <Button variant="ghost" onClick={() => setHanding(u.id)}>
                        {t('handover.teacher_button')}
                      </Button>
                    )}
                  {kind === 'teachers' && status === 'suspended' && (
                    <Button
                      variant="secondary"
                      loading={changeStatus.isPending && changeStatus.variables?.id === u.id}
                      onClick={() => changeStatus.mutate({ id: u.id, status: 'active' })}
                    >
                      {t('review.take_back')}
                    </Button>
                  )}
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
                {removing === u.id && (
                  <form
                    className="flex w-full flex-col gap-2 md:max-w-sm"
                    onSubmit={(e) => {
                      e.preventDefault();
                      changeStatus.mutate({ id: u.id, status: 'suspended', reason });
                    }}
                  >
                    <p className="text-sm text-slate-700">{t('review.remove_help')}</p>
                    <Field label={t('review.remove_reason')}>
                      {(p) => (
                        <Input
                          {...p}
                          value={reason}
                          onChange={(e) => setReason(e.target.value)}
                          minLength={3}
                          maxLength={300}
                          required
                        />
                      )}
                    </Field>
                    <div className="flex gap-2">
                      <Button
                        type="submit"
                        variant="danger"
                        disabled={reason.trim().length < 3}
                        loading={changeStatus.isPending}
                      >
                        {t('review.confirm_remove')}
                      </Button>
                      <Button type="button" variant="ghost" onClick={() => setRemoving(null)}>
                        {t('admin.cancel')}
                      </Button>
                    </div>
                  </form>
                )}
              </div>
              {handing === u.id && <HandoverPanel teacher={u} onClose={() => setHanding(null)} />}
              {openId === u.id && <TeacherDocuments id={u.id} kind={kind} />}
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
function TeacherDocuments({ id, kind }: { id: string; kind: Kind }) {
  const { t } = useTranslation();
  const viewer = useDocumentViewer();
  const detail = useQuery({
    queryKey: [kind, 'detail', id],
    queryFn: () =>
      api<{ user: User; documents: TeacherDocument[]; otherActiveDirectors?: number }>(
        `/${kind}/${id}`,
      ),
  });
  if (detail.isLoading) return <PageLoader />;
  if (detail.error) return <Alert>{errorMessage(t, detail.error)}</Alert>;
  const docs = detail.data?.documents ?? [];
  return (
    <div className="flex flex-col gap-2 border-t border-slate-100 pt-4">
      {viewer.viewer}
      {!!detail.data?.otherActiveDirectors && (
        <Alert tone="info">
          {t('review.other_directors', { count: detail.data.otherActiveDirectors })}
        </Alert>
      )}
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
                onClick={() => void viewer.open(`/${kind}/${id}/documents/${d.id}/file`, d)}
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

/** All of a teacher's classes, with their courses, assignments and Homes, go to a colleague. */
function HandoverPanel({ teacher, onClose }: { teacher: Row; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const colleagues = useQuery({
    queryKey: ['teachers', 'active-of', teacher.schoolId],
    queryFn: () =>
      api<Page<Row>>('/teachers', {
        query: { status: 'active', schoolId: teacher.schoolId, limit: 100 },
      }),
  });
  const handover = useMutation({
    mutationFn: (teacherId: string) =>
      api<{ moved: { classes: number; courses: number; assignments: number; homes: number } }>(
        `/teachers/${teacher.id}/handover`,
        { method: 'POST', body: { teacherId } },
      ),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['classes'] }),
  });
  const name = `${teacher.firstName} ${teacher.lastName}`;
  return (
    <div className="mt-4 flex flex-col gap-3 rounded-2xl bg-slate-50 p-4">
      <h3 className="font-black">{t('handover.teacher_title', { name })}</h3>
      <p className="text-slate-600">{t('handover.teacher_hint')}</p>
      {handover.data ? (
        <Alert tone="success">{t('handover.teacher_done', handover.data.moved)}</Alert>
      ) : colleagues.data ? (
        <HandoverPicker
          teachers={colleagues.data.items
            .filter((x) => x.id !== teacher.id)
            .map((x) => ({ id: x.id, name: `${x.firstName} ${x.lastName}` }))}
          question={(to) => t('handover.teacher_confirm', { name, to })}
          loading={handover.isPending}
          onConfirm={(id) => handover.mutate(id)}
        />
      ) : null}
      {(handover.error || colleagues.error) && (
        <Alert>{errorMessage(t, handover.error ?? colleagues.error)}</Alert>
      )}
      <Button variant="ghost" className="w-fit" onClick={onClose}>
        {t('common.close')}
      </Button>
    </div>
  );
}
