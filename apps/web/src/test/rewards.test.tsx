import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import i18n from '../i18n';
import { mockFetch, renderAt } from './utils';

beforeEach(async () => {
  await i18n.changeLanguage('en');
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('badges and points', () => {
  it('shows a student their level, earned badges and what is left to do', async () => {
    mockFetch((url) => {
      if (url.includes('/auth/refresh')) return { status: 200, body: { accessToken: 'tok' } };
      if (url.includes('/auth/me'))
        return {
          status: 200,
          body: {
            user: {
              id: 's1',
              role: 'student',
              status: 'active',
              firstName: 'Aya',
              lastName: 'B',
              language: 'en',
            },
          },
        };
      if (url.includes('/rewards/me'))
        return {
          status: 200,
          body: {
            rewards: {
              student: { id: 's1', firstName: 'Aya', lastName: 'B' },
              points: 135,
              level: 2,
              levelStart: 100,
              nextLevelAt: 200,
              stats: {
                lessons: 12,
                submissions: 3,
                goodGrades: 2,
                perfectGrades: 0,
                coursesDone: 1,
                posts: 0,
              },
              badges: [
                { code: 'first_lesson', earnedAt: '2026-12-01T10:00:00.000Z' },
                { code: 'reader_10', earnedAt: '2026-12-10T10:00:00.000Z' },
              ],
            },
          },
        };
      if (url.includes('/notifications')) return { status: 200, body: { items: [], unread: 0 } };
      return { status: 404, body: { error: { code: 'NOT_FOUND', message: '' } } };
    });
    renderAt('/app/rewards');
    expect(await screen.findByText('Level 2', {}, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByText(/135 points/)).toBeInTheDocument();
    expect(screen.getByText('65 more points to reach level 3')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '35');
    expect(screen.getByText(/Badges: 2 of 12/)).toBeInTheDocument();
    expect(screen.getByText('Keen reader')).toBeInTheDocument();
    // A badge not yet earned shows the progress towards it.
    expect(screen.getByText('2 / 5')).toBeInTheDocument();
  }, 10000);
});
