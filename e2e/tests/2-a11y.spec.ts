import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { login, logout, switchLanguage, useLanguage } from './helpers';

/**
 * Accessibility audit with axe-core (WCAG 2.1 A and AA rules) on the main
 * screens of every role, in Arabic (right to left) and French. Serious and
 * critical problems fail the test; the rest are attached to the report.
 */
async function audit(page: Page, name: string) {
  // The live notification stream keeps the network busy, so wait for the page itself.
  await page.locator('h1').first().waitFor();
  await page.waitForFunction(() => !document.querySelector('[aria-busy="true"], .animate-spin'));
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  await test.info().attach(`axe-${name}`, {
    body: JSON.stringify(result.violations, null, 2),
    contentType: 'application/json',
  });
  const blocking = result.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map(
      (v) =>
        `${v.id} (${v.impact}): ${v.help} — ${v.nodes
          .map((n) => n.target.join(' '))
          .slice(0, 3)
          .join(', ')}`,
    );
  expect(blocking, `${name}: accessibility problems`).toEqual([]);
}

const PUBLIC = ['/', '/login', '/register/parent', '/register/teacher', '/register/director'];

for (const lang of ['ar', 'fr'] as const) {
  test(`public pages (${lang})`, async ({ page }) => {
    await useLanguage(page, lang);
    for (const path of PUBLIC) {
      await page.goto(path);
      await audit(page, `${lang}${path}`);
    }
  });
}

const ROLES: { id: string; pages: string[] }[] = [
  {
    id: 'teacher@demo.tn',
    pages: [
      '/app',
      '/app/classes',
      '/app/courses',
      '/app/assignments',
      '/app/homes',
      '/app/rewards',
      '/app/messages',
      '/app/announcements',
      '/app/profile',
    ],
  },
  {
    id: 'student.demo',
    pages: [
      '/app',
      '/app/courses',
      '/app/assignments',
      '/app/homes',
      '/app/rewards',
      '/app/discover',
      '/app/progress/me',
    ],
  },
  {
    id: 'parent@demo.tn',
    pages: ['/app', '/app/children', '/app/homes', '/app/rewards', '/app/messages'],
  },
  {
    id: 'director@demo.tn',
    pages: [
      '/app',
      '/app/school',
      '/app/teachers',
      '/app/announcements',
      '/app/homes',
      '/app/security',
    ],
  },
  {
    id: 'admin@e2e.tn',
    pages: [
      '/app',
      '/app/schools',
      '/app/settings',
      '/app/users',
      '/app/teachers',
      '/app/directors',
      '/app/audit',
      '/app/subjects',
      '/app/content',
      '/app/security',
    ],
  },
];

for (const role of ROLES) {
  test(`signed-in pages: ${role.id}`, async ({ page }) => {
    await useLanguage(page, 'ar');
    await login(page, role.id, role.id === 'admin@e2e.tn' ? 'Sfax-School-Admin-2026' : undefined);
    for (const [i, path] of role.pages.entries()) {
      // Alternate languages so both directions are covered for every role.
      if (i === Math.ceil(role.pages.length / 2)) await switchLanguage(page, 'Français');
      await page.goto(path);
      await audit(page, `${role.id}${path}`);
    }
    // A Home wall with posts, reactions and comments (made by the journey tests).
    if (role.id !== 'admin@e2e.tn' && role.id !== 'director@demo.tn') {
      await page.goto('/app/homes');
      const wall = page.locator('a[href^="/app/homes/"]').first();
      if (await wall.count()) {
        await wall.click();
        await audit(page, `${role.id} home wall`);
      }
    }
    // A child's progress page and their teacher's profile, seen by a parent.
    if (role.id === 'parent@demo.tn') {
      await page.goto('/app/children');
      await page.locator('a[href^="/app/children/"]').first().click();
      await page.locator('a[href^="/app/teacher/"]').first().click();
      await audit(page, 'parent teacher profile');
      await page.goto('/app/children');
      await page.locator('a[href^="/app/children/"]').first().click();
      await page.locator('a[href^="/app/progress/"]').first().click();
      await audit(page, 'parent child progress');
    }
  });
}

test('two-step sign-in: code step at the next sign-in', async ({ page }) => {
  // The director turned it on in the test above; signing in again asks for a code.
  await useLanguage(page, 'fr');
  await page.goto('/login');
  await page.getByLabel(/e-mail ou/i).fill('director@demo.tn');
  await page.getByLabel(/^mot de passe$/i).fill('KidsConnect#2026');
  await page.getByRole('button', { name: /^se connecter$/i }).click();
  await page.locator('input[autocomplete="one-time-code"]').waitFor();
  await audit(page, 'two-step code (fr)');
  await logout(page);
  await login(page, 'director@demo.tn');
  await expect(page).toHaveURL(/\/app$/);
});
