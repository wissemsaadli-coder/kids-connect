import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import i18n from '../i18n';
import { mockFetch, renderAt, type Handler } from './utils';

beforeEach(async () => {
  await i18n.changeLanguage('en');
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const bodyOf = (init?: RequestInit) =>
  JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;

const reference = {
  governorates: [],
  grades: [{ value: 4, label: { ar: 'السنة الرابعة', fr: '4e année', en: 'Grade 4' } }],
  subjects: [
    {
      code: 'mathematics',
      name: { ar: 'رياضيات', fr: 'Mathématiques', en: 'Maths' },
      grades: [4],
      active: true,
    },
  ],
};

function signedIn(user: Record<string, unknown>, handler: Handler) {
  return mockFetch((url, init) => {
    if (url.includes('/auth/refresh')) return { status: 200, body: { accessToken: 'tok' } };
    if (url.includes('/auth/me')) return { status: 200, body: { user } };
    if (url.includes('/reference')) return { status: 200, body: reference };
    return handler(url, init);
  });
}

const teacher = {
  id: 't1',
  role: 'teacher',
  status: 'active',
  firstName: 'Sami',
  lastName: 'T',
  language: 'en',
};
const student = {
  id: 's1',
  role: 'student',
  status: 'active',
  firstName: 'Ali',
  lastName: 'B',
  language: 'en',
};

const course = {
  id: 'k1',
  title: 'Fractions',
  subject: 'mathematics',
  grade: 4,
  classIds: ['c1'],
  status: 'draft',
  live: false,
  lessonCount: 1,
  chapterCount: 1,
  updatedAt: '2026-12-17T10:00:00Z',
  access: 'owner',
  classes: [{ id: 'c1', name: '4A', archived: false }],
  assignments: [],
  chapters: [
    { id: 'ch1', title: 'Halves', lessons: [{ id: 'l1', title: 'One half', blockCount: 0 }] },
  ],
};

describe('students', () => {
  it('lists courses with progress and marks a lesson done', async () => {
    let done = false;
    const fetch = signedIn(student, (url, init) => {
      if (url.includes('/lessons/l1/done'))
        return {
          status: 200,
          body: { done: init?.method === 'POST', progress: { done: 1, total: 2 } },
        };
      if (url.includes('/lessons/l1'))
        return {
          status: 200,
          body: {
            lesson: {
              id: 'l1',
              title: 'One half',
              blocks: [
                { type: 'heading', text: 'Cut in two' },
                { type: 'text', text: '<b>not html</b>' },
                { type: 'youtube', videoId: 'dQw4w9WgXcQ' },
              ],
              updatedAt: '',
              done,
              next: { id: 'l2', title: 'Quarter' },
              position: 1,
              total: 2,
            },
            course: { id: 'k1', title: 'Fractions', subject: 'mathematics', access: 'student' },
          },
        };
      if (url.endsWith('/courses'))
        return {
          status: 200,
          body: {
            items: [
              {
                ...course,
                access: undefined,
                status: 'published',
                live: true,
                progress: { done: 0, total: 2 },
              },
            ],
          },
        };
      return { status: 404, body: { error: { code: 'NOT_FOUND', message: '' } } };
    });
    renderAt('/app/courses');
    expect(
      await screen.findByRole('heading', { level: 1, name: /my courses/i }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('progressbar')[0]).toHaveAttribute('aria-valuenow', '0');

    cleanup();
    renderAt('/app/courses/k1/lessons/l1');
    await screen.findByRole('heading', { name: 'One half' });
    // Lesson text is never interpreted as HTML.
    expect(screen.getByText('<b>not html</b>')).toBeInTheDocument();
    const frame = screen.getByTitle(/youtube video/i);
    expect(frame.getAttribute('src')).toMatch(
      /^https:\/\/www\.youtube-nocookie\.com\/embed\/dQw4w9WgXcQ/,
    );
    expect(frame.getAttribute('sandbox')).toContain('allow-scripts');
    done = true;
    await userEvent.click(screen.getByRole('button', { name: /i finished this lesson/i }));
    expect(await screen.findByText(/lesson done/i)).toBeInTheDocument();
    expect(
      fetch.mock.calls.some(
        ([u, i]) => String(u).endsWith('/lessons/l1/done') && i?.method === 'POST',
      ),
    ).toBe(true);
    expect(screen.getByRole('link', { name: /next.*quarter/i })).toHaveAttribute(
      'href',
      '/app/courses/k1/lessons/l2',
    );
  });
});

describe('teachers', () => {
  it('adds a chapter and reorders lessons', async () => {
    const two = {
      ...course,
      lessonCount: 2,
      chapters: [
        {
          id: 'ch1',
          title: 'Halves',
          lessons: [
            { id: 'l1', title: 'One half', blockCount: 0 },
            { id: 'l2', title: 'Two halves', blockCount: 3 },
          ],
        },
      ],
    };
    const fetch = signedIn(teacher, (url) => {
      if (url.endsWith('/courses/k1/chapters'))
        return {
          status: 201,
          body: {
            chapterId: 'ch2',
            course: {
              ...two,
              chapters: [...two.chapters, { id: 'ch2', title: 'Quarters', lessons: [] }],
            },
          },
        };
      if (url.endsWith('/courses/k1/outline')) return { status: 200, body: { course: two } };
      if (url.endsWith('/courses/k1')) return { status: 200, body: { course: two } };
      return { status: 200, body: { items: [] } };
    });
    renderAt('/app/courses/k1');
    await screen.findByRole('heading', { name: 'Fractions' });
    expect(screen.getAllByText('Draft').length).toBeGreaterThan(0);

    await userEvent.type(screen.getByLabelText(/new chapter title/i), 'Quarters');
    await userEvent.click(screen.getByRole('button', { name: /add a chapter/i }));
    expect(await screen.findByRole('heading', { name: 'Quarters' })).toBeInTheDocument();

    const row = screen.getByRole('link', { name: /two halves/i }).closest('li')!;
    await userEvent.click(within(row).getByRole('button', { name: /move up/i }));
    await waitFor(() =>
      expect(fetch.mock.calls.some(([u]) => String(u).endsWith('/outline'))).toBe(true),
    );
    const call = fetch.mock.calls.find(([u]) => String(u).endsWith('/outline'));
    expect(bodyOf(call?.[1])).toEqual({
      chapters: [
        { id: 'ch1', lessons: ['l2', 'l1'] },
        { id: 'ch2', lessons: [] },
      ],
    });
  });

  it('edits a lesson and only saves valid blocks', async () => {
    const fetch = signedIn(teacher, (url, init) => {
      if (url.endsWith('/lessons/l1') && init?.method === 'PUT')
        return { status: 200, body: { lesson: { id: 'l1', title: 'One half' } } };
      if (url.endsWith('/lessons/l1'))
        return {
          status: 200,
          body: {
            lesson: {
              id: 'l1',
              title: 'One half',
              blocks: [],
              updatedAt: '',
              position: 1,
              total: 1,
            },
            course: { id: 'k1', title: 'Fractions', subject: 'mathematics', access: 'owner' },
          },
        };
      return { status: 404, body: { error: { code: 'NOT_FOUND', message: '' } } };
    });
    renderAt('/app/courses/k1/lessons/l1/edit');
    await screen.findByRole('heading', { name: /edit the lesson/i });
    await userEvent.click(screen.getByRole('button', { name: /^📝 text$/i }));
    await userEvent.type(screen.getByLabelText(/^text$/i), 'A half is one of two equal parts.');
    await userEvent.click(screen.getByRole('button', { name: /youtube video/i }));
    const yt = screen.getByLabelText(/youtube link/i);
    await userEvent.type(yt, 'https://example.com/video');
    expect(screen.getByText(/not a youtube link/i)).toBeInTheDocument();
    const save = screen.getByRole('button', { name: /save/i });
    expect(save).toBeDisabled();
    await userEvent.clear(yt);
    await userEvent.type(yt, 'https://youtu.be/dQw4w9WgXcQ');
    expect(save).toBeEnabled();
    await userEvent.click(save);
    expect(await screen.findByText('Saved')).toBeInTheDocument();
    const call = fetch.mock.calls.find(([, i]) => i?.method === 'PUT');
    expect(bodyOf(call?.[1])).toEqual({
      title: 'One half',
      blocks: [
        { type: 'text', text: 'A half is one of two equal parts.' },
        { type: 'youtube', videoId: 'https://youtu.be/dQw4w9WgXcQ' },
      ],
    });
  });
});
