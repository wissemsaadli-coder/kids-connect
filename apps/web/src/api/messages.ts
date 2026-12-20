import { useQuery } from '@tanstack/react-query';
import type { ConversationSummary } from '@kc/shared';
import { api } from './client';

export interface ConversationList {
  items: ConversationSummary[];
  unread: number;
}

/** Unread messages for the menu badge (refreshed by the live stream). */
export function useMessageUnread(enabled: boolean) {
  return useQuery({
    queryKey: ['messages', 'conversations'],
    queryFn: () => api<ConversationList>('/messages/conversations'),
    enabled,
    staleTime: 60_000,
    select: (d) => d.unread,
  });
}
