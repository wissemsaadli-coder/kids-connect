import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import i18n from '../i18n';
import { mockFetch, renderAt, signedOut, type Handler } from './utils';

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
  ],
};

function as(role: string, extra: Handler, user: Record<string, unknown> = {}) {
  return mockFetch((url, init) => {
    if (url.includes('/auth/refresh')) return { status: 200, body: { accessToken: 'tok' } };
    if (url.includes('/auth/me'))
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
}
const notFound = { status: 404, body: { error: { code: 'NOT_FOUND', message: '' } } };

describe('director dashboard', () => {
  it("shows the school's numbers, averages on 20 and the teacher table", async () => {
    as('director', (url) =>
      url.includes('/school/stats')
        ? {
            status: 200,
            body: {
              school: { id: 's1', name: 'École Bab Bhar', type: 'public', active: true },
              totals: {
                teachers: 3,
                pendingTeachers: 1,
                classes: 4,
                students: 87,
                assignments: 12,
                courses: 5,
                average: 72.5,
                completion: 80,
                marks: 40,
              },
              byGrade: [{ grade: 4, average: 72.5, completion: 80, marks: 40 }],
              bySubject: [{ subject: 'mathematics', average: 60, completion: 75, marks: 20 }],
              teachers: [
                {
                  id: 't1',
                  firstName: 'Salma',
                  lastName: 'Amri',
                  status: 'suspended',
                  subjects: ['mathematics'],
                  classes: 2,
                  students: 50,
                  courses: 3,
                  assignments: 7,
                  average: 60,
                  completion: 75,
                  marks: 20,
                },
              ],
            },
          }
        : notFound,
    );
    renderAt('/app/school');
    expect(await screen.findByText('École Bab Bhar')).toBeInTheDocument();
    expect(screen.getByText('87')).toBeInTheDocument();
    // 72.5 out of 100 is 14.5 out of 20.
    expect(screen.getAllByText('14.5 / 20').length).toBeGreaterThan(0);
    const byGrade = screen.getByRole('table', { name: 'Average by grade' });
    expect(within(byGrade).getByRole('row', { name: /Grade 4/ })).toBeInTheDocument();
    const teachers = screen.getByRole('table', { name: 'Teachers' });
    const row = within(teachers).getByRole('row', { name: /Salma Amri/ });
    expect(within(row).getByText('Left')).toBeInTheDocument();
    expect(within(row).getByRole('link', { name: 'Salma Amri' })).toHaveAttribute(
      'href',
      '/app/teacher/t1',
    );
  });
});

describe('admin people', () => {
  it('erases an account after a confirmation', async () => {
    const calls: string[] = [];
    as('admin', (url, init) => {
      if (init?.method === 'DELETE') {
        calls.push(url);
        return { status: 204 };
      }
      if (url.includes('/admin/users'))
        return {
          status: 200,
          body: {
            items: [
              {
                id: 'p1',
                role: 'parent',
                status: 'active',
                firstName: 'Amel',
                lastName: 'B',
                language: 'fr',
                email: 'amel@example.tn',
              },
            ],
            page: 1,
            limit: 20,
            total: 1,
          },
        };
      return notFound;
    });
    renderAt('/app/users');
    fireEvent.click(await screen.findByRole('button', { name: /Delete/ }));
    expect(screen.getByText('Erase this person’s data for good?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Yes' }));
    await waitFor(() => expect(calls.some((u) => u.endsWith('/admin/users/p1'))).toBe(true));
  });
});

describe('pupil progress', () => {
  it("shows a pupil's own averages, work and attendance", async () => {
    as(
      'student',
      (url) =>
        url.includes('/progress/me1')
          ? {
              status: 200,
              body: {
                student: { id: 'me1', firstName: 'Aya', lastName: 'Ben' },
                classes: [{ id: 'c1', name: '4A' }],
                scale: 20,
                average: 16,
                bySubject: { mathematics: 16 },
                trend: [{ month: '2026-11', average: 16, marks: 2 }],
                work: { done: 3, toDo: 1, missed: 1, total: 5 },
                recentMarks: [],
                courses: [],
                attendance: { present: 10, late: 1, absent: 0, recent: [] },
              },
            }
          : notFound,
      { firstName: 'Aya' },
    );
    renderAt('/app/progress/me');
    expect(await screen.findByRole('heading', { name: /My progress/ })).toBeInTheDocument();
    const bySubject = screen.getByRole('table', { name: 'Average by subject' });
    expect(within(bySubject).getByRole('row', { name: /Maths/ })).toHaveTextContent('16 / 20');
    expect(screen.getByText('Missed')).toBeInTheDocument();
  });
});

describe('teacher profile', () => {
  it('shows the photo, the presentation and the numbers', async () => {
    as('parent', (url) =>
      url.includes('/profiles/teachers/t1')
        ? {
            status: 200,
            body: {
              teacher: {
                id: 't1',
                firstName: 'Salma',
                lastName: 'Amri',
                avatarUrl: '/api/v1/media/x.1.y',
                bio: 'I love reading.',
                subjects: ['mathematics'],
                grades: [4],
                since: '2026-09-01T00:00:00Z',
              },
              stats: { classes: 2, courses: 3, assignments: 7 },
            },
          }
        : notFound,
    );
    renderAt('/app/teacher/t1');
    expect(await screen.findByRole('heading', { name: 'Salma Amri' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Photo of Salma Amri' })).toBeInTheDocument();
    expect(screen.getByText('I love reading.')).toBeInTheDocument();
    // Pupil counts are for staff only.
    expect(screen.queryByText('Pupils')).not.toBeInTheDocument();
  });
});

describe('school director sign-up', () => {
  it('asks for the school but not grades or subjects', async () => {
    mockFetch((url) => {
      if (url.includes('/auth/refresh')) return signedOut;
      if (url.includes('/reference')) return { status: 200, body: reference };
      if (url.includes('/schools'))
        return {
          status: 200,
          body: {
            items: [
              { id: 's1', name: 'École Bab Bhar', delegation: 'Bab Bhar', governorate: 'TUN' },
            ],
            page: 1,
            limit: 20,
            total: 1,
          },
        };
      return notFound;
    });
    renderAt('/register/director');
    expect(
      await screen.findByRole('heading', { name: 'School director account request' }),
    ).toBeInTheDocument();
    expect(await screen.findByText('École Bab Bhar')).toBeInTheDocument();
    expect(screen.queryByText('Grades I teach')).not.toBeInTheDocument();
    expect(screen.queryByText('Subjects I teach')).not.toBeInTheDocument();
  });
});
