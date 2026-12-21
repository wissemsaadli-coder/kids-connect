import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import i18n from '../i18n';
import { mockFetch, renderAt, type Handler } from './utils';

beforeEach(async () => {
  await i18n.changeLanguage('en');
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const reference = {
  governorates: [],
  grades: [{ value: 4, label: { ar: '4', fr: '4e', en: 'Grade 4' } }],
  subjects: [
    { code: 'mathematics', name: { ar: 'ر', fr: 'Maths', en: 'Maths' }, grades: [4], active: true },
    {
      code: 'old',
      name: { ar: 'ق', fr: 'Ancienne', en: 'Old subject' },
      grades: [4],
      active: false,
    },
  ],
};

interface Call {
  url: string;
  method: string;
  body?: unknown;
}

function as(role: string, extra: Handler, user: Record<string, unknown> = {}) {
  const calls: Call[] = [];
  mockFetch((url, init) => {
    const method = init?.method ?? 'GET';
    if (method !== 'GET')
      calls.push({
        url,
        method,
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      });
    if (url.includes('/auth/refresh')) return { status: 200, body: { accessToken: 'tok' } };
    if (url.endsWith('/auth/me') && method === 'GET')
      return {
        status: 200,
        body: {
          user: {
            id: 'me1',
            role,
            status: 'active',
            firstName: 'Hedi',
            lastName: 'T',
            language: 'en',
            twoFactorEnabled: true,
            ...user,
          },
        },
      };
    if (url.includes('/reference')) return { status: 200, body: reference };
    if (url.includes('/notifications')) return { status: 200, body: { items: [], unread: 0 } };
    return extra(url, init);
  });
  return calls;
}

const cls = {
  id: 'c1',
  name: '4A',
  grade: 4,
  subjects: ['mathematics'],
  schoolYear: '2026-2027',
  visibility: 'private',
  joinMode: 'request',
  archived: false,
  studentCount: 2,
  access: 'owner',
};

describe('handing a class over', () => {
  it('lets the teacher give a class to a colleague after a second confirmation', async () => {
    const calls = as('teacher', (url) => {
      if (url.endsWith('/classes/c1')) return { status: 200, body: { class: cls } };
      if (url.includes('/classes/c1/colleagues'))
        return { status: 200, body: { teachers: [{ id: 't2', name: 'Salma Amri' }] } };
      if (url.includes('/classes/c1/transfer')) return { status: 200, body: { moved: {} } };
      return { status: 200, body: { items: [], total: 0, page: 1, limit: 20 } };
    });
    const router = renderAt('/app/classes/c1');
    fireEvent.click(await screen.findByRole('tab', { name: /settings/i }));
    fireEvent.change(await screen.findByLabelText(/hand over to/i), { target: { value: 't2' } });
    fireEvent.click(screen.getByRole('button', { name: /^hand over$/i }));
    expect(screen.getByText(/give 4A to .*Salma Amri/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^yes$/i }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/app/classes'));
    expect(calls.find((c) => c.url.includes('/transfer'))?.body).toEqual({ teacherId: 't2' });
  });
});

describe('subjects', () => {
  it('lets an admin add a subject in three languages', async () => {
    const calls = as('admin', (url, init) => {
      if (url.includes('/admin/subjects') && init?.method === 'POST')
        return { status: 201, body: { subject: {} } };
      if (url.includes('/admin/subjects'))
        return {
          status: 200,
          body: { items: [{ ...reference.subjects[0], order: 0 }] },
        };
      return { status: 200, body: {} };
    });
    renderAt('/app/subjects');
    fireEvent.click(await screen.findByRole('button', { name: /add a subject/i }));
    fireEvent.change(screen.getByLabelText(/name in arabic/i), { target: { value: 'الإعلامية' } });
    fireEvent.change(screen.getByLabelText(/name in french/i), {
      target: { value: 'Informatique' },
    });
    fireEvent.change(screen.getByLabelText(/name in english/i), {
      target: { value: 'Computer science' },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Grade 4' }));
    const submit = screen.getAllByRole('button', { name: /add a subject/i }).at(-1)!;
    fireEvent.click(submit);
    await waitFor(() =>
      expect(calls.find((c) => c.url.includes('/admin/subjects'))?.body).toEqual({
        name: { ar: 'الإعلامية', fr: 'Informatique', en: 'Computer science' },
        grades: [4],
      }),
    );
  });

  it('keeps hidden subjects out of new class forms', async () => {
    as('teacher', () => ({ status: 200, body: { items: [], total: 0, page: 1, limit: 20 } }), {
      schoolId: 's1',
    });
    renderAt('/app/classes');
    fireEvent.click(await screen.findByRole('button', { name: /new class/i }));
    fireEvent.change(await screen.findByLabelText(/^grade$/i), { target: { value: '4' } });
    expect(await screen.findByText('Maths')).toBeInTheDocument();
    expect(screen.queryByText('Old subject')).not.toBeInTheDocument();
  });
});

describe('profiles', () => {
  it('lets a teacher save what they teach and their years of teaching', async () => {
    const calls = as(
      'teacher',
      (url) =>
        url.endsWith('/auth/me')
          ? { status: 200, body: { user: { id: 'me1', role: 'teacher', firstName: 'Hedi' } } }
          : { status: 200, body: {} },
      { lastName: 'Trabelsi', subjects: ['mathematics'], grades: [4] },
    );
    renderAt('/app/profile');
    fireEvent.change(await screen.findByLabelText(/years of teaching/i), {
      target: { value: '7' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^save changes$/i }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'PATCH')?.body).toMatchObject({
        subjects: ['mathematics'],
        grades: [4],
        yearsOfExperience: 7,
      }),
    );
  });

  it('lets a parent close their account with their password', async () => {
    const calls = as('parent', (url) =>
      url.includes('/auth/me/delete') ? { status: 204 } : { status: 200, body: {} },
    );
    const router = renderAt('/app/profile');
    fireEvent.click(await screen.findByRole('button', { name: /close my account/i }));
    fireEvent.change(screen.getByLabelText(/your password, to confirm/i), {
      target: { value: 'secret' },
    });
    fireEvent.click(screen.getByRole('button', { name: /close my account for good/i }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(calls.find((c) => c.url.includes('/me/delete'))?.body).toEqual({ password: 'secret' });
  });
});

describe('school profile', () => {
  it('lets the director update the regional directorate and contact', async () => {
    const school = {
      id: 's1',
      name: 'École Bab Bhar',
      type: 'public',
      governorate: 'tunis',
      delegation: 'Bab Bhar',
      active: true,
    };
    const calls = as('director', (url, init) => {
      if (url.includes('/school/stats'))
        return {
          status: 200,
          body: {
            school,
            totals: {
              teachers: 0,
              pendingTeachers: 0,
              classes: 0,
              students: 0,
              assignments: 0,
              courses: 0,
              marks: 0,
            },
            byGrade: [],
            bySubject: [],
            teachers: [],
          },
        };
      if (url.includes('/school') && init?.method === 'PATCH')
        return { status: 200, body: { school: { ...school, regionalDirectorate: 'Tunis 1' } } };
      if (url.includes('/school')) return { status: 200, body: { school } };
      return { status: 200, body: {} };
    });
    renderAt('/app/school');
    expect(await screen.findByText(/public school/i)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/regional education directorate/i), {
      target: { value: 'Tunis 1' },
    });
    fireEvent.change(screen.getByLabelText(/^phone$/i), { target: { value: '71000000' } });
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({
        regionalDirectorate: 'Tunis 1',
        phone: '71000000',
      }),
    );
    expect(await screen.findByText(/saved/i)).toBeInTheDocument();
  });
});
