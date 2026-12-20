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

describe('mail server settings', () => {
  it('never shows the saved password and keeps it unless changed', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    mockFetch((url, init) => {
      calls.push({ url, init });
      if (url.includes('/auth/refresh')) return { status: 200, body: { accessToken: 'tok' } };
      if (url.includes('/auth/me'))
        return {
          status: 200,
          body: {
            user: {
              id: 'a1',
              role: 'admin',
              twoFactorEnabled: true,
              status: 'active',
              firstName: 'A',
              lastName: 'D',
              language: 'en',
            },
          },
        };
      if (url.includes('/admin/settings'))
        return { status: 200, body: { settings: { maintenanceMode: false } } };
      if (url.includes('/admin/mail'))
        return {
          status: 200,
          body: {
            mail: {
              enabled: true,
              host: 'smtp.gmail.com',
              port: 465,
              security: 'tls',
              username: 'school@gmail.com',
              hasPassword: true,
              fromName: 'Kids Connect',
              fromAddress: 'school@gmail.com',
              source: 'admin',
            },
          },
        };
      if (url.includes('/notifications')) return { status: 200, body: { items: [], unread: 0 } };
      return { status: 404, body: { error: { code: 'NOT_FOUND', message: '' } } };
    });
    renderAt('/app/settings');
    // Generous timeout: the settings page is loaded lazily, which is slow under a busy test run.
    expect(
      await screen.findByText('Using these settings', {}, { timeout: 5000 }),
    ).toBeInTheDocument();
    const pw = screen.getByLabelText('Password');
    expect(pw).toHaveValue('');
    expect(screen.getByText(/a password is saved/i)).toBeInTheDocument();

    const saveButtons = screen.getAllByRole('button', { name: 'Save' });
    fireEvent.click(saveButtons.at(-1)!);
    await waitFor(
      () => {
        const put = calls.find((c) => c.url.includes('/admin/mail') && c.init?.method === 'PUT');
        expect(put).toBeDefined();
        const body = JSON.parse(String(put!.init!.body)) as Record<string, unknown>;
        expect(body).not.toHaveProperty('password');
        expect(body).toMatchObject({ host: 'smtp.gmail.com', port: 465, security: 'tls' });
      },
      { timeout: 5000 },
    );
  });
});
