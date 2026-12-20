import { createHmac } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';

export const DEMO_PASSWORD = 'KidsConnect#2026';

/** Opens the site in a language (Arabic is the default for new visitors). */
export async function useLanguage(page: Page, lang: 'ar' | 'fr' | 'en') {
  await page.addInitScript((l) => localStorage.setItem('kc.lang', l), lang);
}

/*
 * Two-step sign-in: admins and directors set it up at their first sign-in.
 * The test keeps each secret (and the last code step used, since a code works
 * once) in test-results, which Playwright empties before every run.
 */
const SECRETS = join(dirname(fileURLToPath(import.meta.url)), '../test-results/two-factor.json');
type Secrets = Record<string, { secret: string; step: number }>;
const readSecrets = (): Secrets =>
  existsSync(SECRETS) ? (JSON.parse(readFileSync(SECRETS, 'utf8')) as Secrets) : {};
function saveSecret(id: string, secret: string, step: number) {
  mkdirSync(dirname(SECRETS), { recursive: true });
  writeFileSync(SECRETS, JSON.stringify({ ...readSecrets(), [id]: { secret, step } }));
}

function base32(text: string) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of text.replace(/\s/g, '')) {
    value = (value << 5) | alphabet.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function totp(secret: string, step: number) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', base32(secret)).update(counter).digest();
  const offset = mac[mac.length - 1]! & 15;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

/** A code for a step not used yet (waits for the next 30 s step if needed). */
async function freshCode(page: Page, secret: string, lastStep: number) {
  let step = Math.floor(Date.now() / 30_000);
  while (step <= lastStep) {
    await page.waitForTimeout(1000);
    step = Math.floor(Date.now() / 30_000);
  }
  return { code: totp(secret, step), step };
}

const codeInput = (page: Page) => page.locator('input[autocomplete="one-time-code"]');

async function setUpTwoFactor(page: Page, id: string) {
  await page.getByRole('button', { name: /^start$|^commencer$|^ابدأ$/i }).click();
  const secret = (await page.getByTestId('two-factor-secret').innerText()).replace(/\s/g, '');
  const { code, step } = await freshCode(page, secret, -1);
  await codeInput(page).fill(code);
  await page.locator('form button[type="submit"]').click();
  await page.getByRole('checkbox').check();
  saveSecret(id, secret, step);
  await page.getByRole('button', { name: /^done$|^terminé$|^تمّ$/i }).click();
}

export async function login(page: Page, identifier: string, password = DEMO_PASSWORD) {
  await page.goto('/login');
  await page.getByLabel(/email or username|البريد|e-mail ou/i).fill(identifier);
  await page.getByLabel(/^password$|^كلمة|^mot de passe$/i).fill(password);
  await page.getByRole('button', { name: /^sign in$|^se connecter$|^دخول$/i }).click();
  await Promise.race([page.waitForURL(/\/app/), codeInput(page).waitFor()]);
  if (await codeInput(page).isVisible()) {
    const saved = readSecrets()[identifier];
    if (!saved) throw new Error(`No two-step secret saved for ${identifier}`);
    const { code, step } = await freshCode(page, saved.secret, saved.step);
    await codeInput(page).fill(code);
    await page.locator('form button[type="submit"]').click();
    saveSecret(identifier, saved.secret, step);
  }
  await expect(page).toHaveURL(/\/app/);
  // Admins and directors are sent to set up two-step sign-in first.
  await page.locator('main h1').first().waitFor();
  if (page.url().includes('/app/security')) await setUpTwoFactor(page, identifier);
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
