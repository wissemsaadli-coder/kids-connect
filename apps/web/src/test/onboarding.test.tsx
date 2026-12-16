import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import i18n from '../i18n';
import { mockFetch, renderAt, signedOut } from './utils';

const TOKEN = 'a'.repeat(43);

beforeEach(async () => {
  await i18n.changeLanguage('en');
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.location.hash = '';
});

const bodyOf = (init?: RequestInit) =>
  JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;

describe('e-mail verification', () => {
  it('asks unverified users to confirm their e-mail and can resend the link', async () => {
    const fetch = mockFetch((url) => {
      if (url.includes('/auth/login'))
        return { status: 403, body: { error: { code: 'EMAIL_NOT_VERIFIED', message: '' } } };
      if (url.includes('/auth/resend-verification')) return { status: 202, body: {} };
      return signedOut;
    });
    renderAt('/login');
    await userEvent.type(await screen.findByLabelText(/email or username/i), 'amel@example.tn');
    await userEvent.type(screen.getByLabelText(/^password$/i), 'Correct-Horse-42');
    await userEvent.click(screen.getByRole('button', { name: /^sign in$/i }));
    await screen.findByRole('heading', { name: /check your email/i });
    expect(screen.getByText('amel@example.tn')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /send the link again/i }));
    expect(await screen.findByRole('status')).toHaveTextContent(/new link/i);
    const call = fetch.mock.calls.find(([u]) => String(u).includes('resend-verification'));
    expect(bodyOf(call?.[1])).toEqual({ email: 'amel@example.tn' });
  });

  it('confirms the token from the link and removes it from the address bar', async () => {
    window.location.hash = `#token=${TOKEN}`;
    const fetch = mockFetch((url) =>
      url.includes('/auth/verify-email') ? { status: 200, body: { verified: true } } : signedOut,
    );
    renderAt('/verify-email');
    await screen.findByRole('heading', { name: /email confirmed/i });
    const call = fetch.mock.calls.find(([u]) => String(u).includes('verify-email'));
    expect(bodyOf(call?.[1])).toEqual({ token: TOKEN });
    expect(window.location.hash).toBe('');
    expect(fetch.mock.calls.filter(([u]) => String(u).includes('verify-email'))).toHaveLength(1);
  });

  it('explains an expired link', async () => {
    window.location.hash = `#token=${TOKEN}`;
    mockFetch((url) =>
      url.includes('/auth/verify-email')
        ? { status: 400, body: { error: { code: 'TOKEN_INVALID', message: '' } } }
        : signedOut,
    );
    renderAt('/verify-email');
    expect(await screen.findByRole('alert')).toHaveTextContent(/invalid, already used or expired/i);
  });
});

describe('password reset', () => {
  it('sends a reset link from the login page', async () => {
    mockFetch((url) =>
      url.includes('/auth/forgot-password') ? { status: 202, body: {} } : signedOut,
    );
    const router = renderAt('/login');
    await userEvent.click(await screen.findByRole('link', { name: /forgot your password/i }));
    // The page is lazy-loaded: wait for it before typing.
    await screen.findByRole('heading', { name: /forgot your password/i });
    expect(router.state.location.pathname).toBe('/forgot-password');
    await userEvent.type(screen.getByLabelText(/^email$/i), 'amel@example.tn');
    await userEvent.click(screen.getByRole('button', { name: /send the link/i }));
    expect(await screen.findByRole('status')).toHaveTextContent(/link is on its way/i);
  });

  it('needs matching passwords, then saves the new one', async () => {
    window.location.hash = `#token=${TOKEN}`;
    const fetch = mockFetch((url) =>
      url.includes('/auth/reset-password') ? { status: 200, body: { reset: true } } : signedOut,
    );
    renderAt('/reset-password');
    const [pw, confirm] = await screen.findAllByLabelText(/new password/i);
    await userEvent.type(pw!, 'Brand-New-Pass-5');
    await userEvent.type(confirm!, 'Brand-New-Pass-6');
    await userEvent.click(screen.getByRole('button', { name: /save my new password/i }));
    expect(await screen.findByText(/do not match/i)).toBeInTheDocument();

    await userEvent.clear(confirm!);
    await userEvent.type(confirm!, 'Brand-New-Pass-5');
    await userEvent.click(screen.getByRole('button', { name: /save my new password/i }));
    expect(await screen.findByRole('status')).toHaveTextContent(/password was changed/i);
    const call = fetch.mock.calls.find(([u]) => String(u).includes('reset-password'));
    expect(bodyOf(call?.[1])).toEqual({ token: TOKEN, password: 'Brand-New-Pass-5' });
  });

  it('shows a clear message when the link has no token', async () => {
    mockFetch(() => signedOut);
    renderAt('/reset-password');
    expect(await screen.findByRole('alert')).toHaveTextContent(/invalid/i);
  });
});

describe('teacher application', () => {
  const teacher = {
    id: 't1',
    role: 'teacher',
    status: 'pending',
    firstName: 'Sami',
    lastName: 'T',
    language: 'en',
    applicationStatus: 'changes_requested',
    changesReason: 'The payslip is cut off',
  };
  const summary = {
    user: teacher,
    school: { id: 's1', name: 'Ecole Bab Bhar', type: 'public' },
    documents: [
      {
        id: 'd1',
        type: 'cin_front',
        mimeType: 'image/png',
        size: 2048,
        originalName: 'front.png',
        uploadedAt: '',
      },
    ],
    missing: [['cin_back'], ['work_certificate'], ['appointment_or_contract', 'payslip']],
    editable: true,
  };

  function signedInTeacher() {
    return mockFetch((url, init) => {
      if (url.includes('/auth/refresh')) return { status: 200, body: { accessToken: 'tok' } };
      if (url.includes('/auth/me')) return { status: 200, body: { user: teacher } };
      if (url.endsWith('/teacher-application/documents') && init?.method === 'POST')
        return { status: 201, body: { document: {} } };
      if (url.endsWith('/teacher-application')) return { status: 200, body: summary };
      return { status: 403, body: { error: { code: 'ACCOUNT_PENDING', message: '' } } };
    });
  }

  it('sends pending teachers to their application with a limited menu', async () => {
    signedInTeacher();
    const router = renderAt('/app/teachers');
    await screen.findByRole('heading', { name: /my teacher application/i });
    expect(router.state.location.pathname).toBe('/app/application');
    expect(screen.getByText('The payslip is cut off')).toBeInTheDocument();
    expect(screen.getByText(/3 required documents are still missing/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /send my application/i })).toBeDisabled();

    const nav = screen.getAllByRole('navigation', { name: /menu/i })[0]!;
    const labels = within(nav)
      .getAllByRole('link')
      .map((a) => a.textContent);
    expect(labels).toEqual([
      expect.stringMatching(/my application/i),
      expect.stringMatching(/my profile/i),
    ]);
  });

  it('uploads a document as multipart form data', async () => {
    const fetch = signedInTeacher();
    renderAt('/app/application');
    const input = await screen.findByLabelText(/national id card \(back\)/i);
    const file = new File(['%PDF-1.4'], 'back.pdf', { type: 'application/pdf' });
    await userEvent.upload(input, file);
    await waitFor(() =>
      expect(
        fetch.mock.calls.some(
          ([u, init]) => String(u).endsWith('/documents') && init?.body instanceof FormData,
        ),
      ).toBe(true),
    );
    const call = fetch.mock.calls.find(([u]) => String(u).endsWith('/documents'))!;
    const form = call[1]!.body as FormData;
    expect(form.get('type')).toBe('cin_back');
    expect((form.get('file') as File).name).toBe('back.pdf');
    expect(new Headers(call[1]!.headers).get('Content-Type')).toBeNull();
  });

  it('refuses files that are too large before uploading', async () => {
    const fetch = signedInTeacher();
    renderAt('/app/application');
    const input = await screen.findByLabelText(/work certificate/i);
    const big = new File([new Uint8Array(11 * 1024 * 1024)], 'big.pdf', {
      type: 'application/pdf',
    });
    await userEvent.upload(input, big);
    expect(await screen.findByText(/this is too large/i)).toBeInTheDocument();
    expect(fetch.mock.calls.some(([u]) => String(u).endsWith('/documents'))).toBe(false);
  });
});
