import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  ANNOUNCEMENT_BODY_MAX,
  ANNOUNCEMENT_TITLE_MAX,
  announcementCreateSchema,
  schoolAnnouncementSchema,
} from '@kc/shared';
import { api } from '../../api/client';
import type { ChildSummary, ClassSummary, Page } from '../../api/types';
import { useAuth } from '../../auth/AuthContext';
import { Alert, Badge, Button, Card, Field, Input, PageLoader, Select } from '../../components/ui';
import { errorMessage } from '../../lib/errors';
import { cn } from '../../lib/cn';
import { ConfirmButton } from '../courses/CourseDetail';

export interface Announcement {
  id: string;
  title: string;
  body: string;
  parents: boolean;
  schoolWide?: boolean;
  createdAt: string;
  author: string;
  classes: { id: string; name: string }[];
  canDelete: boolean;
}

/** Teachers write to their classes; a director writes to the whole school. */
function Compose({ onDone, school = false }: { onDone: () => void; school?: boolean }) {
  const { t } = useTranslation();
  const classes = useQuery({
    queryKey: ['classes', 'list', false],
    queryFn: () => api<Page<ClassSummary>>('/classes', { query: { archived: false, limit: 100 } }),
    enabled: !school,
  });
  const [v, setV] = useState({ classes: [] as string[], title: '', body: '', parents: true });
  const [sent, setSent] = useState<number>();
  const body = school ? { title: v.title, body: v.body, parents: v.parents } : v;
  const valid = (school ? schoolAnnouncementSchema : announcementCreateSchema).safeParse(
    body,
  ).success;
  const create = useMutation({
    mutationFn: () =>
      api<{ notified: number }>(school ? '/announcements/school' : '/announcements', {
        method: 'POST',
        body,
      }),
    onSuccess: (r) => {
      setSent(r.notified);
      setV((o) => ({ ...o, title: '', body: '' }));
      onDone();
    },
  });
  const list = classes.data?.items ?? [];
  const toggle = (id: string) =>
    setV((o) => ({
      ...o,
      classes: o.classes.includes(id) ? o.classes.filter((c) => c !== id) : [...o.classes, id],
    }));

  return (
    <Card>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          setSent(undefined);
          create.mutate();
        }}
      >
        <h2 className="text-xl font-extrabold">✏️ {school ? t('ann.new_school') : t('ann.new')}</h2>
        {school && <p className="text-slate-600">{t('ann.school_help')}</p>}
        {!school && (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 font-semibold text-slate-700">{t('ann.to')}</legend>
            {list.length === 0 && <p className="text-slate-500">{t('ann.no_classes')}</p>}
            <div className="flex flex-wrap gap-2">
              {list.map((c) => {
                const on = v.classes.includes(c.id);
                return (
                  <label
                    key={c.id}
                    className={cn(
                      'flex min-h-11 cursor-pointer items-center gap-2 rounded-2xl px-4 font-semibold ring-2 transition',
                      on ? 'bg-brand-50 text-brand-900 ring-brand-500' : 'ring-slate-200',
                    )}
                  >
                    <input
                      type="checkbox"
                      className="size-5 accent-brand-700"
                      checked={on}
                      onChange={() => toggle(c.id)}
                    />
                    {c.name}
                  </label>
                );
              })}
            </div>
          </fieldset>
        )}
        <Field label={t('ann.title_label')}>
          {(p) => (
            <Input
              {...p}
              value={v.title}
              maxLength={ANNOUNCEMENT_TITLE_MAX}
              onChange={(e) => setV({ ...v, title: e.target.value })}
            />
          )}
        </Field>
        <Field label={t('ann.body_label')}>
          {(p) => (
            <textarea
              {...p}
              rows={5}
              value={v.body}
              maxLength={ANNOUNCEMENT_BODY_MAX}
              onChange={(e) => setV({ ...v, body: e.target.value })}
              className="w-full rounded-2xl border-2 border-slate-200 bg-white p-4 text-base outline-none focus:border-brand-500"
            />
          )}
        </Field>
        <label className="flex min-h-11 cursor-pointer items-center gap-3">
          <input
            type="checkbox"
            className="size-5 accent-brand-700"
            checked={v.parents}
            onChange={(e) => setV({ ...v, parents: e.target.checked })}
          />
          <span>{t('ann.parents')}</span>
        </label>
        {create.error && <Alert>{errorMessage(t, create.error)}</Alert>}
        {sent !== undefined && <Alert tone="success">{t('ann.sent', { count: sent })}</Alert>}
        <Button type="submit" className="self-start" disabled={!valid} loading={create.isPending}>
          📣 {t('ann.send')}
        </Button>
      </form>
    </Card>
  );
}

export function AnnouncementCard({
  a,
  highlight,
  onDelete,
  deleting,
}: {
  a: Announcement;
  highlight?: boolean;
  onDelete?: () => void;
  deleting?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (highlight) ref.current?.scrollIntoView({ block: 'center' });
  }, [highlight]);
  const locale = i18n.language === 'ar' ? 'ar-TN' : i18n.language;
  return (
    <article
      ref={ref}
      className={cn(
        'flex flex-col gap-2 rounded-3xl bg-white p-5 shadow-sm ring-1 ring-slate-100',
        highlight && 'ring-2 ring-brand-500',
      )}
    >
      <div className="flex flex-wrap items-center gap-2 text-sm text-slate-500">
        {a.schoolWide && <Badge tone="green">🏫 {t('ann.whole_school')}</Badge>}
        {a.classes.map((c) => (
          <Badge key={c.id} tone="blue">
            {c.name}
          </Badge>
        ))}
        {!a.parents && <Badge>{t('ann.students_only')}</Badge>}
        <span>
          {a.author} ·{' '}
          {new Date(a.createdAt).toLocaleString(locale, {
            day: 'numeric',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit',
          })}
        </span>
      </div>
      <h3 className="text-lg font-extrabold">{a.title}</h3>
      <p className="whitespace-pre-line text-slate-700">{a.body}</p>
      {a.canDelete && onDelete && (
        <div className="self-end">
          <ConfirmButton
            label={`🗑️ ${t('common.delete')}`}
            question={t('ann.delete_confirm')}
            onConfirm={onDelete}
            loading={deleting}
          />
        </div>
      )}
    </article>
  );
}

export default function Announcements() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const highlight = params.get('id') ?? undefined;
  const child = params.get('child') ?? '';
  const isParent = user?.role === 'parent';
  const canPost = user?.role === 'teacher' || user?.role === 'admin';
  const isDirector = user?.role === 'director';

  const children = useQuery({
    queryKey: ['children'],
    queryFn: () => api<{ items: ChildSummary[] }>('/children'),
    enabled: isParent,
  });
  const list = useInfiniteQuery({
    queryKey: ['announcements', child],
    queryFn: ({ pageParam }) =>
      api<{ items: Announcement[]; hasMore: boolean }>('/announcements', {
        query: { limit: 20, before: pageParam, child: child || undefined },
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.hasMore ? last.items.at(-1)?.id : undefined),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/announcements/${id}`, { method: 'DELETE' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['announcements'] }),
  });

  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-3xl font-extrabold">📣 {t('ann.title')}</h1>
      {canPost && (
        <Compose onDone={() => void qc.invalidateQueries({ queryKey: ['announcements'] })} />
      )}
      {isDirector && (
        <Compose school onDone={() => void qc.invalidateQueries({ queryKey: ['announcements'] })} />
      )}
      {isParent && (children.data?.items.length ?? 0) > 1 && (
        <div className="max-w-xs">
          <Field label={t('ann.child')}>
            {(p) => (
              <Select
                {...p}
                value={child}
                onChange={(e) =>
                  setParams(e.target.value ? { child: e.target.value } : {}, { replace: true })
                }
              >
                <option value="">{t('ann.all_children')}</option>
                {children.data!.items.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.firstName} {c.lastName}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
      )}
      {list.isPending ? (
        <PageLoader />
      ) : list.error ? (
        <Alert>{errorMessage(t, list.error)}</Alert>
      ) : items.length === 0 ? (
        <Card>
          <p className="text-slate-600">{t('ann.empty')}</p>
        </Card>
      ) : (
        <div className="flex flex-col gap-4">
          {canPost && <h2 className="text-xl font-extrabold">{t('ann.sent_list')}</h2>}
          {items.map((a) => (
            <AnnouncementCard
              key={a.id}
              a={a}
              highlight={a.id === highlight}
              onDelete={() => remove.mutate(a.id)}
              deleting={remove.isPending && remove.variables === a.id}
            />
          ))}
          {remove.error && <Alert>{errorMessage(t, remove.error)}</Alert>}
          {list.hasNextPage && (
            <Button
              variant="ghost"
              className="self-start"
              loading={list.isFetchingNextPage}
              onClick={() => void list.fetchNextPage()}
            >
              {t('notif.more')}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
