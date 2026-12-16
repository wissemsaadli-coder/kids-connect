import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { LANGUAGES } from '@kc/shared';
import { LocalStorage } from '../src/lib/storage.js';
import { escapeHtml, renderEmail, type EmailKind } from '../src/mail/templates.js';

const KINDS: EmailKind[] = [
  'verify_email',
  'reset_password',
  'account_exists',
  'teacher_submitted',
  'teacher_approved',
  'teacher_rejected',
  'teacher_changes_requested',
];

describe('e-mail templates', () => {
  it('renders every e-mail in every language', () => {
    for (const lang of LANGUAGES) {
      for (const kind of KINDS) {
        const mail = renderEmail(kind, lang, {
          name: 'Amel',
          link: 'https://kids.example.tn/x#token=abc',
          reason: 'Reason text',
          teacherName: 'Sami T',
        });
        expect(mail.subject.length).toBeGreaterThan(3);
        expect(mail.text).toContain('Amel');
        expect(mail.html).toContain(lang === 'ar' ? 'dir="rtl"' : 'dir="ltr"');
      }
    }
  });

  it('escapes names and reasons in HTML', () => {
    const mail = renderEmail('teacher_rejected', 'en', {
      name: '<img src=x onerror=alert(1)>',
      reason: '"quoted" & <b>bold</b>',
    });
    expect(mail.html).not.toContain('<img src=x');
    expect(mail.html).toContain('&lt;img');
    expect(mail.html).toContain('&amp;');
    expect(escapeHtml(`<'">&`)).toBe('&lt;&#39;&quot;&gt;&amp;');
  });
});

describe('local private storage', () => {
  let dir: string;
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it('stores files privately and refuses keys it did not make', async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'kc-store-'));
    const store = new LocalStorage(dir);
    const key = await store.put(Buffer.from('hello'), 'application/pdf', 'teacher-docs');
    expect(key).toMatch(/^teacher-docs\/[0-9a-f-]{36}$/);
    expect((await store.get(key)).toString()).toBe('hello');
    expect((await stat(path.join(dir, key))).mode & 0o777).toBe(0o600);
    await store.remove(key);
    await expect(store.get(key)).rejects.toThrow();
    await expect(store.get('../../etc/passwd')).rejects.toThrow('Invalid storage key');
    await expect(store.put(Buffer.from('x'), 'x', '../up')).rejects.toThrow('Invalid storage key');
  });
});
