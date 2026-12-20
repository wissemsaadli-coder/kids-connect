import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import i18n from '../i18n';
import { mockFetch, renderAt } from './utils';

beforeEach(async () => {
  await i18n.changeLanguage('en');
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const director = {
  id: 'd1',
  role: 'director',
  status: 'active',
  firstName: 'Hela',
  lastName: 'B',
  language: 'en',
  twoFactorEnabled: false,
};
const empty = { status: 200, body: { items: [], hasMore: false, unread: 0 } };

describe('two-step sign-in', () => {
  it('asks for the app code after the password, then signs in', async () => {
    const bodies: unknown[] = [];
    mockFetch((url, init) => {
      if (url.endsWith('/auth/login'))
        return { status: 200, body: { twoFactorRequired: true, ticket: 't'.repeat(40) } };
      if (url.includes('/auth/login/2fa')) {
        bodies.push(JSON.parse(String(init?.body)));
        return {
          status: 200,
          body: { accessToken: 'tok', user: { ...director, twoFactorEnabled: true } },
        };
      }
      if (url.includes('/notifications') || url.includes('/teachers')) return empty;
      return { status: 401, body: { error: { code: 'REFRESH_INVALID', message: '' } } };
    });
    const router = renderAt('/login');
    await userEvent.type(await screen.findByLabelText(/email or username/i), 'dir@example.tn');
    await userEvent.type(screen.getByLabelText(/^password$/i), 'Correct-Horse-42');
    await userEvent.click(screen.getByRole('button', { name: /^sign in$/i }));

    await screen.findByRole('heading', { name: /one more step/i });
    await userEvent.click(screen.getByRole('button', { name: /do not have my phone/i }));
    await userEvent.type(screen.getByLabelText(/recovery code/i), 'k7m2-9qpx');
    await userEvent.click(screen.getByRole('button', { name: /^sign in$/i }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/app'));
    expect(bodies).toEqual([{ ticket: 't'.repeat(40), code: 'k7m2-9qpx' }]);
  });

  it('sends a director without it to set it up, and shows recovery codes once', async () => {
    mockFetch((url) => {
      if (url.includes('/auth/refresh')) return { status: 200, body: { accessToken: 'tok' } };
      if (url.includes('/auth/me')) return { status: 200, body: { user: director } };
      if (url.endsWith('/auth/2fa'))
        return { status: 200, body: { twoFactor: { enabled: false, required: true } } };
      if (url.includes('/auth/2fa/setup'))
        return {
          status: 200,
          body: {
            secret: 'JBSWY3DPEHPK3PXP',
            uri: 'otpauth://totp/Kids%20Connect:dir?secret=JBSWY3DPEHPK3PXP',
          },
        };
      if (url.includes('/auth/2fa/enable'))
        return {
          status: 200,
          body: {
            accessToken: 'tok2',
            user: { ...director, twoFactorEnabled: true },
            recoveryCodes: ['aaaa-bbbb', 'cccc-dddd'],
          },
        };
      return { status: 403, body: { error: { code: 'TWO_FACTOR_REQUIRED', message: '' } } };
    });
    const router = renderAt('/app/teachers');
    await waitFor(() => expect(router.state.location.pathname).toBe('/app/security'));
    expect(await screen.findByText(/your role must use two-step sign-in/i)).toBeInTheDocument();
    // Only the security page is in the menu until it is on.
    expect(screen.queryByRole('link', { name: /teachers/i })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /^start$/i }));
    expect(await screen.findByText('JBSW Y3DP EHPK 3PXP')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/6-digit code/i), '123456');
    await userEvent.click(screen.getByRole('button', { name: /turn on/i }));

    expect(await screen.findByText('aaaa-bbbb')).toBeInTheDocument();
    const done = screen.getByRole('button', { name: /^done$/i });
    expect(done).toBeDisabled();
    await userEvent.click(screen.getByLabelText(/i have saved these codes/i));
    expect(done).toBeEnabled();
  });
});
