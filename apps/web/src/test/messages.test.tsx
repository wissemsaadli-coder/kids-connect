import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import i18n from '../i18n';
import { mockFetch, renderAt } from './utils';

beforeEach(async () => {
  await i18n.changeLanguage('en');
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const conversation = {
  id: 'c1',
  student: { id: 's1', firstName: 'Aya', lastName: 'Ben' },
  other: { id: 't1', firstName: 'Salma', lastName: 'T', role: 'teacher' },
  lastMessage: { body: 'See you tomorrow', at: '2026-12-19T09:00:00.000Z', mine: false },
  unread: 2,
  canWrite: true,
};

describe('messages', () => {
  it('shows conversations with unread counts and sends a message', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    mockFetch((url, init) => {
      calls.push({ url, init });
      if (url.includes('/auth/refresh')) return { status: 200, body: { accessToken: 'tok' } };
      if (url.includes('/auth/me'))
        return {
          status: 200,
          body: {
            user: {
              id: 'p1',
              role: 'parent',
              status: 'active',
              firstName: 'Mona',
              lastName: 'B',
              language: 'en',
            },
          },
        };
      if (url.includes('/messages/conversations/c1/messages') && init?.method === 'POST')
        return {
          status: 201,
          body: {
            message: {
              id: 'm3',
              body: 'Thanks',
              mine: true,
              createdAt: '2026-12-19T10:00:00.000Z',
            },
          },
        };
      if (url.includes('/messages/conversations/c1/messages'))
        return {
          status: 200,
          body: {
            conversation,
            hasMore: false,
            items: [
              {
                id: 'm2',
                body: 'See you tomorrow',
                mine: false,
                createdAt: '2026-12-19T09:00:00.000Z',
              },
              { id: 'm1', body: 'Hello', mine: true, createdAt: '2026-12-19T08:00:00.000Z' },
            ],
          },
        };
      if (url.includes('/messages/conversations/c1/read')) return { status: 204 };
      if (url.includes('/messages/conversations'))
        return { status: 200, body: { items: [conversation], unread: 2 } };
      if (url.includes('/notifications')) return { status: 200, body: { items: [], unread: 0 } };
      return { status: 404, body: { error: { code: 'NOT_FOUND', message: '' } } };
    });
    renderAt('/app/messages?c=c1');
    expect(await screen.findByText('Hello', {}, { timeout: 5000 })).toBeInTheDocument();
    // Oldest first in the thread.
    const bubbles = screen.getAllByText(/^(Hello|See you tomorrow)$/).map((e) => e.textContent);
    expect(bubbles.slice(-2)).toEqual(['Hello', 'See you tomorrow']);
    await waitFor(() =>
      expect(calls.some((c) => c.url.includes('/conversations/c1/read'))).toBe(true),
    );

    fireEvent.change(screen.getByPlaceholderText('Write a message…'), {
      target: { value: 'Thanks' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => {
      const post = calls.find(
        (c) => c.url.includes('/conversations/c1/messages') && c.init?.method === 'POST',
      );
      expect(post?.init?.body).toBe(JSON.stringify({ body: 'Thanks' }));
    });
  });
});
