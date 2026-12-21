import { expect, test, type Browser, type Page } from '@playwright/test';
import { login, switchLanguage, useLanguage } from './helpers';

/**
 * One school day, end to end, through the real screens: a teacher creates a
 * class and a student account, opens a Home; the student posts; the teacher
 * approves; a parent links the child with the key and follows along.
 */
test.describe.configure({ mode: 'serial' });

let student = { username: '', password: '', parentKey: '' };
const className = `4e A ${Date.now() % 10000}`;

async function asUser(browser: Browser, id: string, password?: string) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await useLanguage(page, 'en');
  await login(page, id, password);
  await switchLanguage(page, 'English');
  return page;
}

async function openHome(page: Page) {
  await page.getByRole('link', { name: /homes/i }).first().click();
  await page.getByRole('link', { name: new RegExp(`${className} wall`) }).click();
}

test('a teacher creates a class and a student account', async ({ browser }) => {
  const page = await asUser(browser, 'teacher@demo.tn');
  await page.goto('/app/classes');
  await page.getByRole('button', { name: /new class/i }).click();
  await page.getByLabel('Class name').fill(className);
  await page.getByRole('button', { name: 'Mathematics' }).click();
  await page.getByRole('button', { name: 'Create the class' }).click();
  await expect(page.getByRole('heading', { name: className })).toBeVisible();

  await page.getByRole('button', { name: /add a student/i }).click();
  await page.getByLabel('First name').fill('Yasmine');
  await page.getByLabel('Last name').fill('Trabelsi');
  await page.getByRole('button', { name: 'Create the account' }).click();
  const card = page.getByRole('listitem').filter({ hasText: 'Yasmine' }).first();
  await expect(card).toBeVisible();
  const values = await card.locator('dd').allInnerTexts();
  student = {
    username: values[0]!.trim(),
    password: values[1]!.trim(),
    parentKey: (await card.locator('p.font-mono').innerText()).trim(),
  };
  expect(student.username).not.toBe('');
  expect(student.parentKey).toMatch(/^KC-/);

  // The teacher opens a Home for the class.
  await page.goto('/app/homes');
  await page.getByRole('button', { name: /new home/i }).click();
  await page.getByLabel('Name').fill(`${className} wall`);
  await page.getByText(className, { exact: true }).click();
  await page.getByRole('button', { name: 'Create the Home' }).click();
  await expect(page.getByRole('heading', { name: new RegExp(`${className} wall`) })).toBeVisible();
});

test('the student posts on the Home and the teacher approves it', async ({ browser }) => {
  const kid = await asUser(browser, student.username, student.password);
  await openHome(kid);
  await kid.getByLabel(/write a post/i).fill('I can count to one hundred!');
  await kid.getByRole('button', { name: /send to my teacher/i }).click();
  await expect(kid.getByText(/once your teacher approves it/i)).toBeVisible();
  // Not on the wall yet.
  await expect(kid.getByText('Nothing here yet.')).toBeVisible();

  const teacher = await asUser(browser, 'teacher@demo.tn');
  await openHome(teacher);
  await teacher.getByRole('tab', { name: /to approve/i }).click();
  await expect(teacher.getByText('I can count to one hundred!')).toBeVisible();
  await teacher.getByRole('button', { name: /approve/i }).click();
  await teacher.getByRole('tab', { name: /wall/i }).click();
  await expect(teacher.getByText('I can count to one hundred!')).toBeVisible();
  await teacher.getByRole('button', { name: 'Bravo: 0' }).click();
  await expect(teacher.getByRole('button', { name: 'Bravo: 1' })).toBeVisible();

  // The student sees the post live and earns the "first post" badge.
  await kid.reload();
  await expect(kid.getByText('I can count to one hundred!')).toBeVisible();
  await kid.goto('/app/rewards');
  await expect(kid.getByText('✨ 3 points')).toBeVisible();
  await expect(kid.getByText(/Badges: 1 of 12/)).toBeVisible();
});

test('a parent links the child with the key and can only read', async ({ browser }) => {
  const parent = await asUser(browser, 'parent@demo.tn');
  await parent.goto('/app/children');
  await parent.getByRole('button', { name: /i have a parent key/i }).click();
  await parent.getByLabel('Parent key').fill(student.parentKey);
  await parent.getByRole('button', { name: 'Link my child' }).click();
  await expect(parent.getByText('Yasmine').first()).toBeVisible();

  await openHome(parent);
  await expect(parent.getByText('I can count to one hundred!')).toBeVisible();
  await expect(parent.getByLabel(/write a post/i)).toHaveCount(0);
  await expect(parent.getByRole('button', { name: /bravo/i })).toHaveCount(0);
  // Classmates' last names are shortened for other families.
  await expect(parent.getByText('Yasmine T.')).toBeVisible();
});

test('the teacher writes to the parent and the parent replies', async ({ browser }) => {
  const teacher = await asUser(browser, 'teacher@demo.tn');
  await teacher.goto('/app/messages');
  await teacher.getByRole('button', { name: /new message/i }).click();
  await teacher
    .getByRole('button', { name: /about Yasmine/i })
    .first()
    .click();
  await teacher.getByLabel(/write a message/i).fill('Yasmine did very well today.');
  await teacher.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(teacher.getByText('Yasmine did very well today.')).toBeVisible();

  const parent = await asUser(browser, 'parent@demo.tn');
  await parent.goto('/app/messages');
  await parent
    .getByRole('button', { name: /about Yasmine/i })
    .first()
    .click();
  await expect(parent.getByText('Yasmine did very well today.')).toBeVisible();
  await parent.getByLabel(/write a message/i).fill('Thank you, teacher!');
  await parent.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(parent.getByText('Thank you, teacher!')).toBeVisible();
});
