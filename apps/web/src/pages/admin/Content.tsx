import { useDeferredValue, useState } from 'react';
import { Link } from 'react-router';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { Language } from '@kc/shared';
import { api } from '../../api/client';
import { useReference } from '../../api/hooks';
import { Alert, Badge, Button, Card, Field, Input, PageLoader } from '../../components/ui';
import { cn } from '../../lib/cn';
import { errorMessage } from '../../lib/errors';
import { ConfirmButton } from '../courses/CourseDetail';

type Kind = 'course' | 'assignment' | 'class';
const PATH: Record<Kind, string> = {
  course: 'courses',
  assignment: 'assignments',
  class: 'classes',
};
interface Item {
  id: string;
  type: Kind;
  title: string;
  subject: string;
  grade: number;
  status: string;
  teacher: string;
  school: string;
  updatedAt: string;
}
const LIMIT = 20;

/** Admins find any course or assignment on the platform and remove what breaks the rules. */
export default function Content() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as Language;
  const qc = useQueryClient();
  const reference = useReference();
  const [type, setType] = useState<Kind>('course');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const search = useDeferredValue(q);
  const list = useQuery({
    queryKey: ['admin', 'content', type, search, page],
    queryFn: () =>
      api<{ items: Item[]; total: number }>('/admin/content', {
        query: { type, q: search || undefined, page, limit: LIMIT },
      }),
    placeholderData: keepPreviousData,
  });
  const remove = useMutation({
    // Classes are archived (pupils, marks and history are kept); the rest is deleted.
    mutationFn: (i: Item) =>
      i.type === 'class'
        ? api(`/classes/${i.id}/archive`, { method: 'POST', body: { archived: true } })
        : api(`/${PATH[i.type]}/${i.id}`, { method: 'DELETE' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['admin', 'content'] }),
  });
  const pages = list.data ? Math.max(1, Math.ceil(list.data.total / LIMIT)) : 1;
  const subject = (code: string) =>
    reference.data?.subjects.find((s) => s.code === code)?.name[lang] ?? code;
  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <h1 className="text-3xl font-black">🧹 {t('content.title')}</h1>
      <p className="text-slate-600">{t('content.intro')}</p>
      <div role="tablist" className="flex gap-2">
        {(['course', 'assignment', 'class'] as const).map((k) => (
          <button
            key={k}
            role="tab"
            aria-selected={type === k}
            onClick={() => {
              setType(k);
              setPage(1);
            }}
            className={cn(
              'min-h-11 rounded-2xl px-4 font-bold',
              type === k ? 'bg-brand-700 text-white' : 'bg-white ring-1 ring-slate-200',
            )}
          >
            {t(`content.${k}s`)}
          </button>
        ))}
      </div>
      <Card>
        <Field label={t('content.search')}>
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
      </Card>
      {(list.error ?? remove.error) && <Alert>{errorMessage(t, list.error ?? remove.error)}</Alert>}
      {list.isPending ? (
        <PageLoader />
      ) : (
        <Card>
          {list.data?.items.length === 0 ? (
            <p className="text-slate-600">{t('content.empty')}</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {list.data?.items.map((i) => (
                <li
                  key={i.id}
                  className="flex flex-col gap-2 py-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex flex-col gap-1">
                    <Link
                      to={`/app/${PATH[i.type]}/${i.id}`}
                      className="font-bold text-brand-700 hover:underline"
                    >
                      {i.title}
                    </Link>
                    <p className="text-sm text-slate-600">
                      {i.teacher}
                      {i.school && ` · ${i.school}`}
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      <Badge tone="blue">{subject(i.subject)}</Badge>
                      <Badge>{t(`content.s_${i.status}`, { defaultValue: i.status })}</Badge>
                    </div>
                  </div>
                  {i.type === 'class' ? (
                    i.status !== 'archived' && (
                      <ConfirmButton
                        label={`📦 ${t('classes.archive')}`}
                        question={t('content.archive_confirm')}
                        loading={remove.isPending && remove.variables?.id === i.id}
                        onConfirm={() => remove.mutate(i)}
                      />
                    )
                  ) : (
                    <ConfirmButton
                      label={`🗑️ ${t('common.delete')}`}
                      question={t('content.delete_confirm')}
                      loading={remove.isPending && remove.variables?.id === i.id}
                      onConfirm={() => remove.mutate(i)}
                    />
                  )}
                </li>
              ))}
            </ul>
          )}
          {pages > 1 && (
            <nav
              className="mt-4 flex items-center justify-between gap-3"
              aria-label={t('content.title')}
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
