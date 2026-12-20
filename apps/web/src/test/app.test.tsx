import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import i18n from '../i18n';
import { AuthProvider } from '../auth/AuthContext';
import { LanguageSwitcher } from '../components/LanguageSwitcher';
import { routes } from '../router';

type Handler = (url: string, init?: RequestInit) => { status: number; body?: unknown };

function mockFetch(handler: Handler) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const { status, body } = handler(url, init);
    return new Response(body === undefined ? null : JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  });
}

function renderAt(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(
    <QueryClientProvider client={qc}>
      <AuthProvider>
        <RouterProvider router={router} />
      </AuthProvider>
    </QueryClientProvider>,
  );
  return router;
}

const parent = {
  id: '1',
  role: 'parent',
  status: 'active',
  firstName: 'Amel',
  lastName: 'B',
  language: 'en',
};

beforeEach(async () => {
  await i18n.changeLanguage('en');
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('language', () => {
  it('switches to Arabic and sets right-to-left direction', async () => {
    render(<LanguageSwitcher />);
    await userEvent.click(screen.getByRole('button', { name: 'عربي' }));
    expect(document.documentElement.dir).toBe('rtl');
    expect(document.documentElement.lang).toBe('ar');
    await userEvent.click(screen.getByRole('button', { name: 'Français' }));
    expect(document.documentElement.dir).toBe('ltr');
  });
});

describe('routing and auth', () => {
  it('redirects anonymous users from /app to the login page', async () => {
    mockFetch(() => ({ status: 401, body: { error: { code: 'REFRESH_INVALID', message: '' } } }));
    const router = renderAt('/app');
    await screen.findByRole('heading', { name: /welcome back/i });
    expect(router.state.location.pathname).toBe('/login');
  });

  it('shows a translated error on wrong credentials', async () => {
    mockFetch((url) =>
      url.includes('/auth/login')
        ? { status: 401, body: { error: { code: 'INVALID_CREDENTIALS', message: 'x' } } }
        : { status: 401, body: { error: { code: 'REFRESH_INVALID', message: '' } } },
    );
    renderAt('/login');
    await userEvent.type(await screen.findByLabelText(/email or username/i), 'parent@example.tn');
    await userEvent.type(screen.getByLabelText(/^password$/i), 'wrong-password');
    await userEvent.click(screen.getByRole('button', { name: /^sign in$/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/wrong login or password/i);
  });

  it('signs in and lands on the role dashboard', async () => {
    mockFetch((url) => {
      if (url.includes('/auth/login'))
        return { status: 200, body: { accessToken: 'tok', user: parent } };
      if (url.includes('/notifications'))
        return { status: 200, body: { items: [], hasMore: false, unread: 0 } };
      if (url.includes('/messages/conversations'))
        return { status: 200, body: { items: [], unread: 0 } };
      return { status: 401, body: { error: { code: 'REFRESH_INVALID', message: '' } } };
    });
    const router = renderAt('/login');
    await userEvent.type(await screen.findByLabelText(/email or username/i), 'parent@example.tn');
    await userEvent.type(screen.getByLabelText(/^password$/i), 'Correct-Horse-42');
    await userEvent.click(screen.getByRole('button', { name: /^sign in$/i }));
    await screen.findByRole('heading', { name: /hello, \W?amel/i });
    expect(router.state.location.pathname).toBe('/app');
    expect(screen.getAllByText(/my children/i).length).toBeGreaterThan(0);
  });

  it('keeps non-admins out of admin pages', async () => {
    mockFetch((url) => {
      if (url.includes('/auth/refresh')) return { status: 200, body: { accessToken: 'tok' } };
      if (url.includes('/auth/me')) return { status: 200, body: { user: parent } };
      return { status: 403, body: { error: { code: 'FORBIDDEN', message: '' } } };
    });
    const router = renderAt('/app/settings');
    await waitFor(() => expect(router.state.location.pathname).toBe('/app'));
  });
});
