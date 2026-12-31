import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DEMO_ACCOUNTS, DEMO_PASSWORD } from '@kc/shared';
import i18n from '../i18n';
import { mockFetch, renderAt, signedOut } from './utils';

vi.mock('../lib/demo', () => ({ DEMO: true }));

const student = {
  id: 's1',
  role: 'student',
  status: 'active',
  firstName: 'Yassine',
  lastName: 'Ben Salah',
  language: 'ar',
};

beforeEach(() => i18n.changeLanguage('en'));
afterEach(() => vi.restoreAllMocks());

describe('demo sign-in page', () => {
  it('lists the accounts while the server sleeps, then signs in with one press', async () => {
    let awake = false;
    const order: string[] = [];
    let sent: unknown;
    mockFetch((url, init) => {
      if (url.includes('/health/live'))
        return awake ? { status: 200, body: { status: 'ok' } } : { status: 503 };
      if (url.includes('/auth/refresh')) {
        order.push('refresh');
        return signedOut;
      }
      if (url.includes('/auth/login')) {
        order.push('login');
        sent = JSON.parse(String(init?.body));
        return { status: 200, body: { accessToken: 't', user: student } };
      }
      return { status: 200, body: { items: [] } };
    });
    const router = renderAt('/login');
    for (const a of DEMO_ACCOUNTS)
      expect(
        await screen.findByRole('button', { name: (n) => n.startsWith(i18n.t(`demo.${a.key}`)) }),
      ).toBeEnabled();
    expect(await screen.findByText(/waking up/i, {}, { timeout: 3_000 })).toBeInTheDocument();
    // Sign-up needs real data, so the demo does not offer it.
    expect(screen.queryByRole('link', { name: /parent/i })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /student\.demo/ }));
    expect(order).toEqual([]);
    awake = true;
    await waitFor(() => expect(router.state.location.pathname).toBe('/app'), { timeout: 5_000 });
    // The refresh answer clears the cookie, so it must come before the sign-in.
    expect(order).toEqual(['refresh', 'login']);
    expect(sent).toEqual({ identifier: 'student.demo', password: DEMO_PASSWORD });
    // The visitor's language is kept, whatever the shared account says.
    expect(i18n.language).toBe('en');
  }, 15_000);
});
