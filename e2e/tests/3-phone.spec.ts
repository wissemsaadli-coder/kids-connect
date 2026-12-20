import { expect, test, type Page } from '@playwright/test';
import { login, switchLanguage, useLanguage } from './helpers';

/**
 * Phone layout: nothing wider than the screen, and the menu works, in
 * Arabic (right to left) and English.
 */
const PAGES = [
  '/app',
  '/app/courses',
  '/app/assignments',
  '/app/homes',
  '/app/rewards',
  '/app/profile',
];

async function noSideScroll(page: Page, label: string) {
  await page.locator('h1').first().waitFor();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, `${label} is wider than the screen`).toBeLessThanOrEqual(1);
}

test('a student can use every main page on a phone', async ({ page }) => {
  await useLanguage(page, 'ar');
  await login(page, 'student.demo');
  for (const path of PAGES) {
    await page.goto(path);
    await noSideScroll(page, `ar ${path}`);
  }
  await switchLanguage(page, 'English');
  await page.goto('/app');
  await page.getByRole('button', { name: /menu/i }).first().click();
  await page.getByRole('link', { name: 'Badges' }).click();
  await expect(page).toHaveURL(/\/app\/rewards/);
  await noSideScroll(page, 'en /app/rewards');
});

test('public pages fit on a phone', async ({ page }) => {
  await useLanguage(page, 'fr');
  for (const path of ['/', '/login', '/register/parent', '/register/teacher']) {
    await page.goto(path);
    await noSideScroll(page, `fr ${path}`);
  }
});
