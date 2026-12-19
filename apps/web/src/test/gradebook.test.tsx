import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, within } from '@testing-library/react';
import { strFromU8, unzipSync } from 'fflate';
import i18n from '../i18n';
import { buildXlsx } from '../lib/xlsx';
import { mockFetch, renderAt } from './utils';

beforeEach(async () => {
  await i18n.changeLanguage('en');
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Excel export', () => {
  it('writes a valid sheet, escapes text and never writes formulas', () => {
    const bytes = buildXlsx(
      [
        ['Élève', 'Quiz <1>'],
        ['=HYPERLINK("http://x")', 9.5],
      ],
      { sheetName: 'القسم 4/A', rtl: true },
    );
    const files = unzipSync(bytes);
    expect(Object.keys(files)).toContain('xl/worksheets/sheet1.xml');
    const sheet = strFromU8(files['xl/worksheets/sheet1.xml']!);
    expect(sheet).toContain('rightToLeft="1"');
    expect(sheet).toContain('Quiz &lt;1&gt;');
    expect(sheet).toContain('<v>9.5</v>');
    expect(sheet).not.toContain('<f>');
    expect(sheet).toContain('t="inlineStr"');
    expect(strFromU8(files['xl/workbook.xml']!)).toContain('name="القسم 4 A"');
  });
});

describe('gradebook page', () => {
  it('shows marks, subject averages and the class average', async () => {
    mockFetch((url) => {
      if (url.includes('/auth/refresh')) return { status: 200, body: { accessToken: 'tok' } };
      if (url.includes('/auth/me'))
        return {
          status: 200,
          body: {
            user: {
              id: 't1',
              role: 'teacher',
              status: 'active',
              firstName: 'S',
              lastName: 'T',
              language: 'en',
            },
          },
        };
      if (url.includes('/reference'))
        return {
          status: 200,
          body: {
            governorates: [],
            grades: [{ value: 4, label: { ar: '4', fr: '4e', en: 'Grade 4' } }],
            subjects: [
              { code: 'mathematics', name: { ar: 'ر', fr: 'Maths', en: 'Maths' }, grades: [4] },
            ],
          },
        };
      if (url.includes('/classes'))
        return {
          status: 200,
          body: {
            items: [{ id: 'c1', name: '4A', access: 'owner' }],
            page: 1,
            limit: 100,
            total: 1,
          },
        };
      if (url.includes('/gradebook/class/c1'))
        return {
          status: 200,
          body: {
            class: { id: 'c1', name: '4A', grade: 4 },
            scale: 20,
            subjects: ['mathematics'],
            assignments: [
              {
                id: 'a1',
                title: 'Fractions',
                kind: 'quiz',
                subject: 'mathematics',
                maxScore: 10,
                live: true,
                average: 7.5,
              },
            ],
            rows: [
              {
                student: { id: 's1', firstName: 'Aya', lastName: 'Ben' },
                cells: { a1: { score: 10, max: 10, published: true, late: false } },
                average: 20,
                bySubject: { mathematics: 20 },
              },
              {
                student: { id: 's2', firstName: 'Omar', lastName: 'Zid' },
                cells: { a1: null },
                bySubject: {},
              },
            ],
            classAverage: 20,
          },
        };
      return { status: 404, body: { error: { code: 'NOT_FOUND', message: '' } } };
    });
    renderAt('/app/gradebook');
    const table = await screen.findByRole('table');
    const aya = within(table).getByRole('row', { name: /Ben Aya/ });
    expect(within(aya).getAllByText('20')).toHaveLength(2);
    const omar = within(table).getByRole('row', { name: /Zid Omar/ });
    expect(within(omar).getByTitle('Not submitted')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /excel/i })).toBeEnabled();
  });
});
