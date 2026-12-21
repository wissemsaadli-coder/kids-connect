import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import i18n from '../i18n';
import { parseStudentsCsv } from '../lib/csv';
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
  lastName: 'Trabelsi',
  language: 'en',
};
const parent = {
  id: 'p1',
  role: 'parent',
  status: 'active',
  firstName: 'Amel',
  lastName: 'B',
  language: 'en',
};
const student = {
  id: 's1',
  role: 'student',
  status: 'active',
  firstName: 'Ali',
  lastName: 'Ben Salah',
  username: 'ali.bensalah1',
  language: 'en',
  grade: 4,
};

const klass = {
  id: 'c1',
  name: '4th grade A',
  grade: 4,
  subjects: ['mathematics'],
  schoolYear: '2026-2027',
  visibility: 'private',
  joinMode: 'code',
  joinCode: 'ABC234',
  archived: false,
  studentCount: 0,
  access: 'owner',
};

describe('CSV import parser', () => {
  it('reads semicolon files from Excel, skips the header and keeps quoted commas', () => {
    const text =
      '\uFEFFPrénom;Nom\r\nAli;Ben Salah\r\n\r\n"Amira, Lina";"Trabelsi"\r\nأميرة;الطرابلسي';
    expect(parseStudentsCsv(text)).toEqual([
      { firstName: 'Ali', lastName: 'Ben Salah' },
      { firstName: 'Amira, Lina', lastName: 'Trabelsi' },
      { firstName: 'أميرة', lastName: 'الطرابلسي' },
    ]);
  });

  it('reads comma files without a header', () => {
    expect(parseStudentsCsv('Sami,Gharbi\nYoussef,"O""Neil"')).toEqual([
      { firstName: 'Sami', lastName: 'Gharbi' },
      { firstName: 'Youssef', lastName: 'O"Neil' },
    ]);
    expect(parseStudentsCsv('  \n ')).toEqual([]);
  });
});

describe('teacher classes', () => {
  it('creates a class with a grade and subjects', async () => {
    const fetch = signedIn(teacher, (url, init) => {
      if (url.endsWith('/classes') && init?.method === 'POST')
        return { status: 201, body: { class: klass } };
      if (url.includes('/classes/c1/students')) return { status: 200, body: { items: [] } };
      if (url.includes('/classes/c1')) return { status: 200, body: { class: klass } };
      if (url.includes('/classes')) return { status: 200, body: { items: [], total: 0 } };
      return { status: 404, body: { error: { code: 'NOT_FOUND', message: '' } } };
    });
    const router = renderAt('/app/classes');
    await screen.findByText(/create your first class/i);
    await userEvent.click(screen.getAllByRole('button', { name: /new class/i })[0]!);
    await userEvent.type(await screen.findByLabelText(/class name/i), '4th grade A');
    await userEvent.selectOptions(screen.getByLabelText(/^grade$/i), '4');
    await userEvent.click(await screen.findByRole('button', { name: /maths/i }));
    await userEvent.click(screen.getByRole('button', { name: /create the class/i }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/app/classes/c1'));
    const call = fetch.mock.calls.find(
      ([u, i]) => String(u).endsWith('/classes') && i?.method === 'POST',
    );
    expect(bodyOf(call?.[1])).toMatchObject({
      name: '4th grade A',
      grade: 4,
      subjects: ['mathematics'],
    });
    expect(await screen.findByText('ABC234')).toBeInTheDocument();
  });

  it('previews an imported list and shows printable welcome cards', async () => {
    const fetch = signedIn(teacher, (url, init) => {
      if (url.endsWith('/classes/c1/students') && init?.method === 'POST')
        return {
          status: 201,
          body: {
            students: [
              {
                id: 's1',
                firstName: 'Ali',
                lastName: 'Ben Salah',
                username: 'ali.bensalah1',
                password: 'soleil4821',
                parentKey: 'KC-ABCD-2345',
              },
            ],
          },
        };
      if (url.includes('/classes/c1/students')) return { status: 200, body: { items: [] } };
      if (url.includes('/classes/c1')) return { status: 200, body: { class: klass } };
      return { status: 200, body: { items: [], total: 0 } };
    });
    renderAt('/app/classes/c1');
    await userEvent.click(await screen.findByRole('button', { name: /import a list/i }));
    const area = await screen.findByLabelText(/or paste the list here/i);
    await userEvent.type(area, 'Ali;Ben Salah{enter}X;');
    expect(screen.getByText(/1 student ready/i)).toHaveTextContent(/1 line is not valid/i);
    await userEvent.click(screen.getByRole('button', { name: /create 1 account/i }));

    expect(await screen.findByText('soleil4821')).toBeInTheDocument();
    expect(screen.getByText('KC-ABCD-2345')).toBeInTheDocument();
    expect(screen.getByText(/passwords are shown only once/i)).toBeInTheDocument();
    const call = fetch.mock.calls.find(
      ([u, i]) => String(u).endsWith('/classes/c1/students') && i?.method === 'POST',
    );
    expect(bodyOf(call?.[1])).toEqual({ students: [{ firstName: 'Ali', lastName: 'Ben Salah' }] });
  });
});

describe('parents', () => {
  it('links a child with the parent key and explains a wrong key', async () => {
    let linked = false;
    const fetch = signedIn(parent, (url, init) => {
      if (url.endsWith('/children/link')) {
        const { key } = bodyOf(init);
        if (key !== 'KC-ABCD-2345')
          return { status: 400, body: { error: { code: 'KEY_INVALID', message: '' } } };
        linked = true;
        return { status: 200, body: { child: student } };
      }
      if (url.endsWith('/children'))
        return {
          status: 200,
          body: { items: linked ? [{ ...student, classCount: 2 }] : [] },
        };
      return { status: 404, body: { error: { code: 'NOT_FOUND', message: '' } } };
    });
    renderAt('/app/children');
    await screen.findByText(/no child linked yet/i);
    await userEvent.click(screen.getByRole('button', { name: /i have a parent key/i }));
    const input = await screen.findByLabelText(/parent key/i);
    await userEvent.type(input, 'kc-abcd-2399');
    await userEvent.click(screen.getByRole('button', { name: /link my child/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/not valid/i);

    await userEvent.clear(input);
    await userEvent.type(input, 'KC-ABCD-2345');
    await userEvent.click(screen.getByRole('button', { name: /link my child/i }));
    expect(await screen.findByText(/2 classes/i)).toBeInTheDocument();
    expect(fetch.mock.calls.filter(([u]) => String(u).endsWith('/children/link'))).toHaveLength(2);
  });
});

describe('students', () => {
  it('joins a class with a code', async () => {
    let joined = false;
    const fetch = signedIn(student, (url, init) => {
      if (url.endsWith('/classes/join')) {
        joined = true;
        return { status: 200, body: { class: { ...klass, access: 'member' } } };
      }
      if (url.includes('/classes') && init?.method !== 'POST') {
        const items = joined ? [{ ...klass, access: 'member', joinCode: undefined }] : [];
        return { status: 200, body: { items, total: items.length } };
      }
      return { status: 404, body: { error: { code: 'NOT_FOUND', message: '' } } };
    });
    renderAt('/app/classes');
    const input = await screen.findByLabelText(/class code/i);
    const join = screen.getByRole('button', { name: /^join$/i });
    expect(join).toBeDisabled();
    await userEvent.type(input, 'abc-234');
    await userEvent.click(join);
    expect(await screen.findByText(/you joined \W?4th grade a/i)).toBeInTheDocument();
    const call = fetch.mock.calls.find(([u]) => String(u).endsWith('/classes/join'));
    expect(bodyOf(call?.[1])).toEqual({ code: 'ABC-234' });
  });
});
