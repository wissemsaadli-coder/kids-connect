import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  MESSAGE_MAX,
  type ConversationSummary,
  type MessageContact,
  type MessageItem,
} from '@kc/shared';
import { api } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import type { ConversationList } from '../../api/messages';
import { Alert, Badge, Button, Card, PageLoader } from '../../components/ui';
import { errorMessage } from '../../lib/errors';
import { cn } from '../../lib/cn';

const fullName = (p: { firstName: string; lastName: string }) => `${p.firstName} ${p.lastName}`;

function useTime() {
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

function NewConversation({ onOpen }: { onOpen: (id: string) => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { user } = useAuth();
  const contacts = useQuery({
    queryKey: ['messages', 'contacts'],
    queryFn: () => api<{ items: MessageContact[] }>('/messages/contacts'),
  });
  const start = useMutation({
    mutationFn: (c: MessageContact) =>
      api<{ conversation: ConversationSummary }>('/messages/conversations', {
        method: 'POST',
        body: { student: c.student.id, with: c.user.id },
      }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['messages', 'conversations'] });
      onOpen(r.conversation.id);
    },
  });
  if (contacts.isPending) return <PageLoader />;
  const items = contacts.data?.items ?? [];
  return (
    <div className="flex flex-col gap-3">
      <h2 className="text-lg font-extrabold">{t('msg.new')}</h2>
      {items.length === 0 ? (
        <p className="text-slate-600">
          {t(
            user?.role === 'teacher'
              ? 'msg.no_contacts_teacher'
              : user?.role === 'parent'
                ? 'msg.no_contacts_parent'
                : 'msg.no_contacts',
          )}
        </p>
      ) : (
        <ul className="flex flex-col gap-1">
          {items.map((c) => (
            <li key={`${c.user.id}:${c.student.id}`}>
              <button
                type="button"
                disabled={start.isPending}
                onClick={() => (c.conversation ? onOpen(c.conversation) : start.mutate(c))}
                className="flex min-h-14 w-full items-center gap-3 rounded-2xl px-3 text-start hover:bg-slate-50"
              >
                <span aria-hidden="true" className="text-2xl">
                  {c.user.role === 'teacher' ? '🧑‍🏫' : '👪'}
                </span>
                <span className="flex flex-col">
                  <span className="font-bold">{fullName(c.user)}</span>
                  <span className="text-sm text-slate-500">
                    {t('msg.about', { child: fullName(c.student) })} · {c.classes.join(', ')}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {start.error && <Alert>{errorMessage(t, start.error)}</Alert>}
    </div>
  );
}

function Thread({ id, onBack }: { id: string; onBack: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const time = useTime();
  const [text, setText] = useState('');
  const bottom = useRef<HTMLDivElement>(null);
  const thread = useInfiniteQuery({
    queryKey: ['messages', 'thread', id],
    queryFn: ({ pageParam }) =>
      api<{ conversation: ConversationSummary; items: MessageItem[]; hasMore: boolean }>(
        `/messages/conversations/${id}/messages`,
        { query: { before: pageParam } },
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.hasMore ? last.items.at(-1)?.id : undefined),
  });
  const conv = thread.data?.pages[0]?.conversation;
  const newest = thread.data?.pages[0]?.items[0]?.id;

  // Opening (or receiving while open) marks the conversation read.
  const loaded = !!conv;
  useEffect(() => {
    if (!loaded) return;
    void api(`/messages/conversations/${id}/read`, { method: 'POST' }).then(() => {
      void qc.invalidateQueries({ queryKey: ['messages', 'conversations'] });
      void qc.invalidateQueries({ queryKey: ['notifications'] });
    });
  }, [id, newest, loaded, qc]);
  useEffect(() => {
    bottom.current?.scrollIntoView?.({ block: 'end' });
  }, [newest]);

  const send = useMutation({
    mutationFn: () =>
      api(`/messages/conversations/${id}/messages`, { method: 'POST', body: { body: text } }),
    onSuccess: () => {
      setText('');
      void qc.invalidateQueries({ queryKey: ['messages'] });
    },
  });

  if (thread.isPending) return <PageLoader />;
  if (thread.error) return <Alert>{errorMessage(t, thread.error)}</Alert>;
  const messages = thread.data.pages.flatMap((p) => p.items).reverse();

  return (
    <div className="flex min-h-[60dvh] flex-col">
      <div className="flex items-center gap-3 border-b border-slate-100 pb-3">
        <Button variant="ghost" size="sm" className="lg:hidden" onClick={onBack}>
          {t('common.back')}
        </Button>
        {conv && (
          <div className="flex flex-col">
            <span className="text-lg font-extrabold">{fullName(conv.other)}</span>
            <span className="text-sm text-slate-500">
              {t('msg.about', { child: fullName(conv.student) })}
            </span>
          </div>
        )}
      </div>
      <div className="flex flex-1 flex-col gap-2 overflow-y-auto py-4" aria-live="polite">
        {thread.hasNextPage && (
          <Button
            variant="ghost"
            size="sm"
            className="self-center"
            loading={thread.isFetchingNextPage}
            onClick={() => void thread.fetchNextPage()}
          >
            {t('msg.older')}
          </Button>
        )}
        {messages.length === 0 && (
          <p className="text-center text-slate-500">{t('msg.empty_thread')}</p>
        )}
        {messages.map((m) => (
          <div
            key={m.id}
            className={cn(
              'max-w-[85%] rounded-3xl px-4 py-2',
              m.mine
                ? 'self-end bg-brand-700 text-white'
                : 'self-start bg-slate-100 text-slate-900',
            )}
          >
            <p className="whitespace-pre-line break-words">{m.body}</p>
            <p className={cn('text-xs', m.mine ? 'text-brand-100' : 'text-slate-500')}>
              {time(m.createdAt)}
            </p>
          </div>
        ))}
        <div ref={bottom} />
      </div>
      {conv?.canWrite === false ? (
        <Alert tone="info">{t('msg.closed')}</Alert>
      ) : (
        <form
          className="flex items-end gap-2 border-t border-slate-100 pt-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) send.mutate();
          }}
        >
          <label className="sr-only" htmlFor="msg-input">
            {t('msg.write')}
          </label>
          <textarea
            id="msg-input"
            rows={2}
            value={text}
            maxLength={MESSAGE_MAX}
            placeholder={t('msg.write')}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                if (text.trim()) send.mutate();
              }
            }}
            className="min-h-12 flex-1 rounded-2xl border-2 border-slate-200 bg-white p-3 text-base outline-none focus:border-brand-500"
          />
          <Button type="submit" disabled={!text.trim()} loading={send.isPending}>
            {t('msg.send')}
          </Button>
        </form>
      )}
      {send.error && <Alert>{errorMessage(t, send.error)}</Alert>}
    </div>
  );
}

export default function Messages() {
  const { t } = useTranslation();
  const time = useTime();
  const [params, setParams] = useSearchParams();
  const open = params.get('c') ?? '';
  const composing = params.has('new');
  const list = useQuery({
    queryKey: ['messages', 'conversations'],
    queryFn: () => api<ConversationList>('/messages/conversations'),
  });
  const go = (next: Record<string, string>) => setParams(next, { replace: !!open });

  if (list.isPending) return <PageLoader />;
  if (list.error) return <Alert>{errorMessage(t, list.error)}</Alert>;
  const items = list.data.items;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-extrabold">💬 {t('msg.title')}</h1>
        <Button variant="secondary" onClick={() => go({ new: '' })}>
          ✏️ {t('msg.new')}
        </Button>
      </div>
      <p className="text-slate-600">{t('msg.hint')}</p>
      <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
        <Card className={cn('p-2 sm:p-3', (open || composing) && 'hidden lg:block')}>
          {items.length === 0 ? (
            <p className="p-3 text-slate-600">{t('msg.none')}</p>
          ) : (
            <ul className="flex flex-col">
              {items.map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    onClick={() => go({ c: c.id })}
                    aria-current={c.id === open ? 'true' : undefined}
                    className={cn(
                      'flex min-h-16 w-full items-center gap-3 rounded-2xl px-3 py-2 text-start transition hover:bg-slate-50',
                      c.id === open && 'bg-brand-50',
                    )}
                  >
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="flex items-center justify-between gap-2">
                        <span className={cn('truncate', c.unread ? 'font-extrabold' : 'font-bold')}>
                          {fullName(c.other)}
                        </span>
                        {c.unread > 0 && <Badge tone="red">{c.unread}</Badge>}
                      </span>
                      <span className="truncate text-sm text-slate-500">
                        {t('msg.about', { child: c.student.firstName })}
                        {c.lastMessage && ` · ${time(c.lastMessage.at)}`}
                      </span>
                      {c.lastMessage && (
                        <span className="truncate text-sm text-slate-600">
                          {c.lastMessage.mine ? `${t('msg.you')}: ` : ''}
                          {c.lastMessage.body}
                        </span>
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card className={cn(!open && !composing && 'hidden lg:block')}>
          {composing ? (
            <NewConversation onOpen={(id) => go({ c: id })} />
          ) : open ? (
            <Thread key={open} id={open} onBack={() => setParams({})} />
          ) : (
            <p className="text-slate-500">{t('msg.pick')}</p>
          )}
        </Card>
      </div>
    </div>
  );
}
