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

const zero = { like: 0, love: 0, haha: 0, wow: 0, sad: 0, bravo: 0 };
const home = {
  id: 'h1',
  name: 'Our 3A wall',
  teacher: { id: 't1', firstName: 'Salma', lastName: 'T' },
  classes: [{ id: 'c1', name: '3A' }],
  commentApproval: false,
};
const post = {
  id: 'p1',
  author: { id: 's2', firstName: 'Omar', lastName: 'Z.', role: 'student' },
  text: 'Look at my lemon tree!',
  media: [],
  status: 'approved',
  pinned: false,
  reactions: { ...zero, bravo: 2 },
  commentCount: 0,
  createdAt: '2026-12-19T09:00:00.000Z',
  mine: false,
};

function user(role: string) {
  return {
    user: { id: 'u1', role, status: 'active', firstName: 'Aya', lastName: 'B', language: 'en' },
  };
}

function serve(
  role: string,
  detail: Record<string, unknown>,
  calls: { url: string; init?: RequestInit }[],
) {
  mockFetch((url, init) => {
    calls.push({ url, init });
    if (url.includes('/auth/refresh')) return { status: 200, body: { accessToken: 'tok' } };
    if (url.includes('/auth/me')) return { status: 200, body: user(role) };
    if (url.includes('/homes/h1/posts') && init?.method === 'POST')
      return { status: 201, body: { post: { ...post, id: 'p9', status: 'pending', mine: true } } };
    if (url.includes('/homes/h1/posts'))
      return { status: 200, body: { pinned: [], items: [post], hasMore: false } };
    if (url.includes('/homes/posts/p1/reaction'))
      return { status: 200, body: { myReaction: 'love' } };
    if (url.includes('/homes/h1')) return { status: 200, body: { home: { ...home, ...detail } } };
    if (url.includes('/notifications')) return { status: 200, body: { items: [], unread: 0 } };
    if (url.includes('/messages/conversations'))
      return { status: 200, body: { items: [], unread: 0 } };
    return { status: 404, body: { error: { code: 'NOT_FOUND', message: '' } } };
  });
}

describe('Homes', () => {
  it('lets a student react and send a post for approval', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    serve(
      'student',
      { canPost: true, canReact: true, canModerate: false, canManage: false, muted: false },
      calls,
    );
    renderAt('/app/homes/h1');
    expect(
      await screen.findByText('Look at my lemon tree!', {}, { timeout: 5000 }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Love: 0' }));
    await waitFor(() =>
      expect(
        calls.some((c) => c.url.includes('/homes/posts/p1/reaction') && c.init?.method === 'PUT'),
      ).toBe(true),
    );

    fireEvent.change(screen.getByLabelText(/write a post/i), {
      target: { value: 'My drawing of the sea' },
    });
    fireEvent.click(screen.getByRole('button', { name: /send to my teacher/i }));
    expect(
      await screen.findByText(/your post will appear once your teacher approves it/i),
    ).toBeInTheDocument();
    const sent = calls.find((c) => c.url.includes('/homes/h1/posts') && c.init?.method === 'POST');
    expect(JSON.parse(String(sent?.init?.body))).toEqual({
      text: 'My drawing of the sea',
      media: [],
    });
  }, 10000);

  it('shows parents the wall without any way to write or react', async () => {
    serve(
      'parent',
      {
        canPost: false,
        canReact: false,
        canModerate: false,
        canManage: false,
        muted: false,
        children: ['Aya'],
      },
      [],
    );
    renderAt('/app/homes/h1');
    expect(
      await screen.findByText('Look at my lemon tree!', {}, { timeout: 5000 }),
    ).toBeInTheDocument();
    expect(screen.getByText(/you can read this wall/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/write a post/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /bravo/i })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Bravo: 2')).toBeInTheDocument();
  }, 10000);
});
