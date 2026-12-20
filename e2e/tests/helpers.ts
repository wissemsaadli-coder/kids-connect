import { expect, type Page } from '@playwright/test';

export const DEMO_PASSWORD = 'KidsConnect#2026';

/** Opens the site in a language (Arabic is the default for new visitors). */
export async function useLanguage(page: Page, lang: 'ar' | 'fr' | 'en') {
  await page.addInitScript((l) => localStorage.setItem('kc.lang', l), lang);
}

export async function login(page: Page, identifier: string, password = DEMO_PASSWORD) {
  await page.goto('/login');
  await page.getByLabel(/email or username|البريد|e-mail ou/i).fill(identifier);
  await page.getByLabel(/^password$|^كلمة|^mot de passe$/i).fill(password);
  await page.getByRole('button', { name: /^sign in$|^se connecter$|^دخول$/i }).click();
  await expect(page).toHaveURL(/\/app/);
}

/** Switches the signed-in user's language with the switcher in the menu. */
export async function switchLanguage(page: Page, name: 'English' | 'Français' | 'عربي') {
  const button = page.getByRole('button', { name, exact: true });
  if (!(await button.first().isVisible()))
    await page
      .getByRole('button', { name: /menu|القائمة/i })
      .first()
      .click();
  await button.first().click();
  await expect(page.locator('html')).toHaveAttribute(
    'lang',
    name === 'English' ? 'en' : name === 'Français' ? 'fr' : 'ar',
  );
}

export async function logout(page: Page) {
  await page.context().clearCookies();
  await page.evaluate(() => sessionStorage.clear());
}
