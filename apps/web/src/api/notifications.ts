import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { NotificationItem } from '@kc/shared';
import { api, readEventStream } from './client';

export interface NotificationPage {
  items: NotificationItem[];
  hasMore: boolean;
  unread: number;
}

/** Unread count for the bell. Kept fresh by the live stream. */
export function useUnreadCount(enabled: boolean) {
  return useQuery({
    queryKey: ['notifications', 'unread'],
    queryFn: async () =>
      (await api<NotificationPage>('/notifications', { query: { limit: 1 } })).unread,
    enabled,
    staleTime: 5 * 60_000,
  });
}

/** Where the notification leads, per type, when it brings fresh data. */
const REFRESH: Partial<Record<NotificationItem['type'], string[]>> = {
  assignment_published: ['assignments'],
  result_published: ['assignments', 'gradebook'],
  course_published: ['courses'],
  announcement: ['announcements'],
  absence: ['children'],
  join_request: ['classes'],
  join_decided: ['classes'],
  submission_to_grade: ['assignments'],
  teacher_application: ['teachers'],
  message: ['messages'],
  post_pending: ['homes'],
  post_decided: ['homes'],
  home_comment: ['homes'],
  badge_earned: ['rewards'],
};

/**
 * Keeps one live connection while signed in. Reconnects after a pause when
 * the stream ends (the server closes it when the access token expires).
 */
export function useNotificationStream(enabled: boolean) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    const ctrl = new AbortController();
    let delay = 2_000;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onEvent = (event: string, raw: string) => {
      if (event === 'message') {
        void qc.invalidateQueries({ queryKey: ['messages'] });
        return;
      }
      if (event !== 'notification') return;
      try {
        const data = JSON.parse(raw) as { unread: number; notification?: NotificationItem };
        delay = 2_000;
        // The stream is the latest word: drop a slower fetch still on its way.
        void qc
          .cancelQueries({ queryKey: ['notifications', 'unread'] })
          .then(() => qc.setQueryData(['notifications', 'unread'], data.unread));
        if (data.notification) {
          void qc.invalidateQueries({ queryKey: ['notifications', 'list'] });
          for (const key of REFRESH[data.notification.type] ?? [])
            void qc.invalidateQueries({ queryKey: [key] });
        }
      } catch {
        // Ignore a malformed event.
      }
    };
    const connect = () => {
      readEventStream('/notifications/stream', onEvent, ctrl.signal)
        .catch(() => undefined)
        .finally(() => {
          if (ctrl.signal.aborted) return;
          timer = setTimeout(connect, delay);
          delay = Math.min(delay * 2, 60_000);
        });
    };
    connect();
    return () => {
      ctrl.abort();
      if (timer) clearTimeout(timer);
    };
  }, [enabled, qc]);
}
