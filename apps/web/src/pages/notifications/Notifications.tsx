import { Link } from 'react-router';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import {
  EMAIL_NOTIFICATION_TYPES,
  type NotificationItem,
  type NotificationPrefsInput,
  type NotificationType,
} from '@kc/shared';
import { api } from '../../api/client';
import type { NotificationPage } from '../../api/notifications';
import { Alert, Button, Card, PageLoader } from '../../components/ui';
import { errorMessage } from '../../lib/errors';
import { cn } from '../../lib/cn';

export const NOTIFICATION_ICONS: Record<NotificationType, string> = {
  course_published: '📚',
  assignment_published: '🧩',
  result_published: '🏅',
  announcement: '📣',
  absence: '🕒',
  join_request: '🙋',
  join_decided: '🚪',
  submission_to_grade: '✍️',
  teacher_application: '📋',
  message: '💬',
  post_pending: '🏡',
  post_decided: '🏡',
  home_comment: '🗨️',
  badge_earned: '🏅',
  director_application: '🗂️',
  assignment_due_soon: '⏰',
  assignment_missed: '⚠️',
  classes_received: '🤝',
};

/** The sentence shown for a notification, in the reader's language. */
export function notificationText(t: TFunction, n: NotificationItem) {
  const p = n.params;
  // Names and titles are isolated so a Latin title reads correctly in an Arabic sentence.
  const iso = (v: unknown) => (typeof v === 'string' ? `\u2068${v}\u2069` : v);
  let key: string = n.type;
  if (
    (n.type === 'assignment_published' ||
      n.type === 'result_published' ||
      n.type === 'assignment_due_soon' ||
      n.type === 'assignment_missed') &&
    p.childName
  )
    key = `${n.type}_child`;
  if (n.type === 'announcement' && p.childName) key = 'announcement_child';
  if (n.type === 'absence') key = p.status === 'late' ? 'absence_late' : 'absence';
  if (n.type === 'join_decided') key = p.accepted ? 'join_accepted' : 'join_refused';
  if (n.type === 'post_decided') key = p.accepted ? 'post_accepted' : 'post_refused';
  if (n.type === 'badge_earned') {
    key = p.childName ? 'badge_earned_child' : 'badge_earned';
    return t(`notif.t.${key}`, { badge: t(`rew.b.${p.badge ?? ''}`), childName: iso(p.childName) });
  }
  const vars = Object.fromEntries(Object.entries(p).map(([k, v]) => [k, iso(v)]));
  return t(`notif.t.${key}`, { ...vars, date: iso(p.date ?? '') });
}

function useTimeLabel() {
  const { i18n } = useTranslation();
  const locale = i18n.language === 'ar' ? 'ar-TN' : i18n.language;
  return (iso: string) =>
    new Date(iso).toLocaleString(locale, {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
}

function Preferences() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const prefs = useQuery({
    queryKey: ['notifications', 'prefs'],
    queryFn: () =>
      api<{ email: NotificationPrefsInput; hasEmail: boolean }>('/notifications/preferences'),
  });
  const save = useMutation({
    mutationFn: (body: NotificationPrefsInput) =>
      api<{ email: NotificationPrefsInput; hasEmail: boolean }>('/notifications/preferences', {
        method: 'PUT',
        body,
      }),
    onSuccess: (r) => qc.setQueryData(['notifications', 'prefs'], r),
  });
  if (!prefs.data?.hasEmail) return null;
  return (
    <Card className="flex flex-col gap-3">
      <h2 className="text-xl font-extrabold">✉️ {t('notif.email_title')}</h2>
      <p className="text-slate-600">{t('notif.email_hint')}</p>
      <ul className="flex flex-col gap-1">
        {EMAIL_NOTIFICATION_TYPES.filter((type) => type in prefs.data.email).map((type) => (
          <li key={type}>
            <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-2 hover:bg-slate-50">
              <input
                type="checkbox"
                className="size-5 accent-brand-700"
                checked={!!prefs.data.email[type]}
                disabled={save.isPending}
                onChange={(e) => save.mutate({ [type]: e.target.checked })}
              />
              <span aria-hidden="true">{NOTIFICATION_ICONS[type]}</span>
              <span>{t(`notif.kinds.${type}`)}</span>
            </label>
          </li>
        ))}
      </ul>
      {save.error && <Alert>{errorMessage(t, save.error)}</Alert>}
    </Card>
  );
}

export default function Notifications() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const time = useTimeLabel();
  const list = useInfiniteQuery({
    queryKey: ['notifications', 'list'],
    queryFn: ({ pageParam }) =>
      api<NotificationPage>('/notifications', { query: { limit: 20, before: pageParam } }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.hasMore ? last.items.at(-1)?.id : undefined),
  });
  const read = useMutation({
    mutationFn: (body: { all: true } | { ids: string[] }) =>
      api<{ unread: number }>('/notifications/read', { method: 'POST', body }),
    onSuccess: (r) => {
      qc.setQueryData(['notifications', 'unread'], r.unread);
      void qc.invalidateQueries({ queryKey: ['notifications', 'list'] });
    },
  });

  if (list.isPending) return <PageLoader />;
  if (list.error) return <Alert>{errorMessage(t, list.error)}</Alert>;
  const items = list.data.pages.flatMap((p) => p.items);
  const unread = list.data.pages[0]?.unread ?? 0;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-extrabold">🔔 {t('notif.title')}</h1>
        {unread > 0 && (
          <Button
            variant="secondary"
            loading={read.isPending}
            onClick={() => read.mutate({ all: true })}
          >
            ✓ {t('notif.mark_all')}
          </Button>
        )}
      </div>

      <Card className="p-2 sm:p-3">
        {items.length === 0 ? (
          <p className="p-4 text-slate-600">{t('notif.empty')}</p>
        ) : (
          <ul className="flex flex-col">
            {items.map((n) => {
              const body = (
                <>
                  <span aria-hidden="true" className="text-2xl">
                    {NOTIFICATION_ICONS[n.type]}
                  </span>
                  <span className="flex flex-1 flex-col">
                    <span className={cn(!n.read && 'font-bold text-slate-900')}>
                      {notificationText(t, n)}
                    </span>
                    <span className="text-sm text-slate-500">{time(n.createdAt)}</span>
                  </span>
                  {!n.read && (
                    <span className="size-3 shrink-0 rounded-full bg-brand-600">
                      <span className="sr-only">{t('notif.unread')}</span>
                    </span>
                  )}
                </>
              );
              const cls = cn(
                'flex min-h-16 items-center gap-3 rounded-2xl px-3 py-2 text-start text-slate-700 transition hover:bg-slate-50',
                !n.read && 'bg-brand-50/60',
              );
              const markRead = () => {
                if (!n.read) read.mutate({ ids: [n.id] });
              };
              return (
                <li key={n.id}>
                  {n.link ? (
                    <Link to={n.link} onClick={markRead} className={cls}>
                      {body}
                    </Link>
                  ) : (
                    <button type="button" onClick={markRead} className={cn(cls, 'w-full')}>
                      {body}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {list.hasNextPage && (
          <div className="p-3">
            <Button
              variant="ghost"
              loading={list.isFetchingNextPage}
              onClick={() => void list.fetchNextPage()}
            >
              {t('notif.more')}
            </Button>
          </div>
        )}
      </Card>

      <Preferences />
    </div>
  );
}
