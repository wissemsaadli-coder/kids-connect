import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import i18n from '../i18n';
import { parseNumber } from '../pages/assignments/questions';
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

const person = (role: string) => ({
  id: role[0] + '1',
  role,
  status: 'active',
  firstName: 'Ali',
  lastName: 'B',
  language: 'en',
});

const summary = {
  id: 'a1',
  title: 'Fractions quiz',
  kind: 'quiz',
  subject: 'mathematics',
  grade: 4,
  classIds: ['c1'],
  studentIds: [],
  status: 'published',
  live: true,
  attempts: 1,
  maxScore: 10,
  questionCount: 2,
  totalPoints: 3,
  updatedAt: '2026-12-19T10:00:00Z',
  showAnswers: 'after_submit',
  lateAllowed: false,
  autoRelease: true,
  shuffleQuestions: false,
};

describe('numbers typed by children', () => {
  it('reads commas, dots and Arabic digits', () => {
    expect(parseNumber('3,5')).toBe(3.5);
    expect(parseNumber(' 12 ')).toBe(12);
    expect(parseNumber('٣٫٥')).toBe(3.5);
    expect(parseNumber('3,5,1')).toBeUndefined();
    expect(parseNumber('abc')).toBeUndefined();
  });
});

describe('students', () => {
  it('lists work to do, answers, saves and submits', async () => {
    let submitted: Record<string, unknown> | undefined;
    const attempt = {
      id: 's1',
      attempt: 1,
      status: 'in_progress',
      startedAt: '2026-12-19T10:00:00Z',
      late: false,
      autoSubmitted: false,
      answers: {},
      media: {},
      answersShown: false,
      questions: [
        {
          id: 'q1',
          type: 'single',
          prompt: '2 + 2 = ?',
          points: 1,
          options: [
            { id: 'a', text: 'three' },
            { id: 'b', text: 'four' },
          ],
        },
        { id: 'q2', type: 'numeric', prompt: '10 / 4 = ?', points: 2 },
      ],
    };
    const fetch = signedIn(person('student'), (url, init) => {
      if (url.includes('/attempts/s1/submit')) {
        submitted = bodyOf(init);
        return {
          status: 200,
          body: {
            attempt: {
              ...attempt,
              status: 'submitted',
              submittedAt: '2026-12-19T10:05:00Z',
              answers: submitted.answers,
              answersShown: true,
              questions: attempt.questions.map((q) => ({ ...q, score: q.points })),
              result: { score: 10, maxScore: 10, points: 3, maxPoints: 3, pending: 0 },
            },
          },
        };
      }
      if (url.includes('/attempts/s1/answers')) return { status: 200, body: { saved: true } };
      if (url.includes('/attempts/s1')) return { status: 200, body: { attempt } };
      if (url.includes('/assignments/a1'))
        return {
          status: 200,
          body: {
            assignment: { ...summary, access: 'student', attemptsList: [], canStart: true },
          },
        };
      if (url.endsWith('/assignments'))
        return {
          status: 200,
          body: {
            items: [
              { ...summary, mine: { attemptsUsed: 0, submitted: false, awaitingResult: false } },
            ],
          },
        };
      return { status: 404, body: { error: { code: 'NOT_FOUND', message: '' } } };
    });

    renderAt('/app/assignments');
    expect(await screen.findByRole('heading', { level: 1, name: /my work/i })).toBeInTheDocument();
    expect(screen.getByText('Fractions quiz')).toBeInTheDocument();
    expect(screen.getByText(/^to do$/i, { selector: 'span' })).toBeInTheDocument();

    cleanup();
    renderAt('/app/assignments/a1/attempts/s1');
    await screen.findByText('2 + 2 = ?');
    await userEvent.click(screen.getByRole('radio', { name: 'four' }));
    await userEvent.type(screen.getByRole('textbox', { name: /your answer/i }), '2,5');
    expect(screen.getByText(/2 \/ 2 answered/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /submit/i }));
    await userEvent.click(screen.getByRole('button', { name: /^yes$/i }));
    expect(await screen.findByText('\u206610 / 10\u2069')).toBeInTheDocument();
    expect(submitted?.answers).toEqual({
      q1: { type: 'single', choice: 'b' },
      q2: { type: 'numeric', value: 2.5 },
    });
    expect(fetch).toHaveBeenCalled();
  });
});

describe('teachers', () => {
  it('builds a question and saves it, then grades a long answer', async () => {
    let saved: Record<string, unknown> | undefined;
    let graded: Record<string, unknown> | undefined;
    const detail = {
      ...summary,
      status: 'draft',
      live: false,
      questionCount: 0,
      access: 'owner',
      questions: [],
      media: {},
      classes: [{ id: 'c1', name: '4A', archived: false }],
      students: [],
      locked: false,
      submissionCount: 0,
    };
    signedIn(person('teacher'), (url, init) => {
      if (url.includes('/questions') && init?.method === 'PUT') {
        saved = bodyOf(init);
        return { status: 200, body: { assignment: { ...detail, questions: saved.questions } } };
      }
      if (url.includes('/attempts/s9/grade')) {
        graded = bodyOf(init);
        return {
          status: 200,
          body: { attempt: { ...teacherAttempt, publishedAt: '2026-12-19T11:00:00Z' } },
        };
      }
      if (url.includes('/attempts/s9')) return { status: 200, body: { attempt: teacherAttempt } };
      if (url.includes('/assignments/a1')) return { status: 200, body: { assignment: detail } };
      return { status: 404, body: { error: { code: 'NOT_FOUND', message: '' } } };
    });

    renderAt('/app/assignments/a1/questions');
    await screen.findByRole('heading', { level: 1, name: /edit questions/i });
    await userEvent.click(screen.getByRole('button', { name: /add a question/i }));
    await userEvent.click(screen.getByRole('button', { name: /true or false/i }));
    const save = screen.getByRole('button', { name: /^💾 save$/i });
    expect(save).toBeEnabled();
    await userEvent.type(screen.getByRole('textbox', { name: /^question$/i }), 'The sun is a star');
    await userEvent.click(save);
    await waitFor(() => expect(saved).toBeDefined());
    expect((saved!.questions as Record<string, unknown>[])[0]).toMatchObject({
      type: 'truefalse',
      prompt: 'The sun is a star',
      correct: true,
      points: 1,
    });

    cleanup();
    renderAt('/app/assignments/a1/attempts/s9');
    await screen.findByText('Explain why.');
    expect(screen.getByText('Because.')).toBeInTheDocument();
    // A long answer must be graded before the result can be published.
    const publish = screen.getByRole('button', { name: /save and publish/i });
    expect(publish).toBeDisabled();
    await userEvent.type(screen.getByRole('textbox', { name: /^points/i }), '3');
    await userEvent.type(screen.getByRole('textbox', { name: /comment/i }), 'Good');
    expect(publish).toBeEnabled();
    await userEvent.click(publish);
    await waitFor(() => expect(graded).toBeDefined());
    expect(graded).toEqual({ scores: { q1: 3 }, feedback: 'Good', publish: true });
  });
});

const teacherAttempt = {
  id: 's9',
  attempt: 1,
  status: 'submitted',
  student: { id: 'st', firstName: 'Aya', lastName: 'S' },
  startedAt: '2026-12-19T10:00:00Z',
  submittedAt: '2026-12-19T10:05:00Z',
  late: false,
  autoSubmitted: false,
  answers: { q1: { type: 'long', text: 'Because.' } },
  scores: { q1: { auto: null, max: 4 } },
  questions: [{ id: 'q1', type: 'long', prompt: 'Explain why.', points: 4 }],
  media: {},
  points: 0,
  maxPoints: 4,
  score: 0,
  maxScore: 10,
  pending: 1,
};
