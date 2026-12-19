import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import i18n from '../i18n';
import { renderAt } from './utils';

const parent = {
  id: 'p1',
  role: 'parent',
  status: 'active',
  firstName: 'Mona',
  lastName: 'B',
  language: 'en',
  email: 'mona@example.tn',
};

const items = [
  {
    id: 'n2',
    type: 'absence',
    params: { childName: 'Aya', status: 'late', date: '2026-12-18', className: '4A' },
    link: '/app/children/s1',
    read: false,
    createdAt: '2026-12-18T09:00:00.000Z',
  },
  {
    id: 'n1',
    type: 'result_published',
    params: { childName: 'Aya', title: 'Halves' },
    link: '/app/children/s1',
    read: true,
    createdAt: '2026-12-17T09:00:00.000Z',
  },
];

type Call = { url: string; init?: RequestInit };
/** Names and titles are wrapped in bidi isolates. */
const I = (s: string) => `\u2068${s}\u2069`;

function mockApi(calls: Call[], streamBody?: string) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({ url, init });
    const json = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      });
    if (url.includes('/auth/refresh')) return json(200, { accessToken: 'tok' });
    if (url.includes('/auth/me')) return json(200, { user: parent });
    if (url.includes('/notifications/stream')) {
      if (!streamBody) return json(503, {});
      return new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(new TextEncoder().encode(streamBody));
            // Left open, like a real stream.
          },
        }),
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
      );
    }
    if (url.includes('/notifications/preferences'))
      return json(200, {
        hasEmail: true,
        email: { result_published: true, absence: true, announcement: true },
      });
    if (url.includes('/notifications/read')) return json(200, { unread: 0 });
    if (url.includes('/notifications')) return json(200, { items, hasMore: false, unread: 1 });
    return json(404, { error: { code: 'NOT_FOUND', message: '' } });
  });
}

beforeEach(async () => {
  await i18n.changeLanguage('en');
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('notifications', () => {
  it('lists notifications in the reader language and marks them read', async () => {
    const calls: Call[] = [];
    mockApi(calls);
    renderAt('/app/notifications');
    expect(
      await screen.findByText(`${I('Aya')} was marked late on ${I('2026-12-18')} (${I('4A')}).`),
    ).toBeInTheDocument();
    expect(
      screen.getByText(`${I('Aya')}’s result for “${I('Halves')}” is ready.`),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /was marked late/ })).toHaveAttribute(
      'href',
      '/app/children/s1',
    );

    fireEvent.click(screen.getByRole('button', { name: /mark all as read/i }));
    await waitFor(() => {
      const read = calls.find((c) => c.url.includes('/notifications/read'));
      expect(read?.init?.body).toBe(JSON.stringify({ all: true }));
    });

    // Only the parent's switches are shown; each is saved on its own.
    expect(screen.queryByRole('checkbox', { name: /requests to join/i })).toBeNull();
    // E-mail switches are saved one by one.
    const box = await screen.findByRole('checkbox', { name: /absences and late arrivals/i });
    expect(box).toBeChecked();
    fireEvent.click(box);
    await waitFor(() => {
      const put = calls.find(
        (c) => c.url.includes('/notifications/preferences') && c.init?.method === 'PUT',
      );
      expect(put?.init?.body).toBe(JSON.stringify({ absence: false }));
    });
  });

  it('updates the bell from the live stream, with the token in a header', async () => {
    const calls: Call[] = [];
    const event = {
      type: 'notification',
      unread: 4,
      notification: { ...items[0], id: 'n3' },
    };
    mockApi(calls, `retry: 5000\n\nevent: notification\ndata: ${JSON.stringify(event)}\n\n`);
    renderAt('/app/profile');
    const bells = await screen.findAllByRole('link', { name: 'Notifications, 4 unread' });
    expect(bells.length).toBeGreaterThan(0);
    const stream = calls.find((c) => c.url.includes('/notifications/stream'))!;
    expect(stream.url).not.toContain('tok');
    expect((stream.init?.headers as Record<string, string>).Authorization).toBe('Bearer tok');
  });
});
