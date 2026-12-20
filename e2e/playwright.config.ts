import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests: the real API (with a fresh database and the demo
 * accounts) and the production build of the web app, driven by Chromium.
 *
 * Needs MongoDB on MONGODB_URL (default mongodb://127.0.0.1:27017).
 * Set PW_CHROMIUM to use an already installed Chromium binary.
 */
const mongo = process.env.MONGODB_URL ?? 'mongodb://127.0.0.1:27017';
// A new database for each run, so tests never depend on leftovers.
const db = process.env.E2E_DB ?? `kc_e2e_${Date.now()}`;
process.env.E2E_DB = db;
const apiPort = 4100;
const webPort = 4173;
export const baseURL = `http://localhost:${webPort}`;

const apiEnv = {
  NODE_ENV: 'development',
  PORT: String(apiPort),
  MONGODB_URI: `${mongo}/${db}`,
  REDIS_URL: '',
  CORS_ORIGINS: baseURL,
  APP_URL: baseURL,
  JWT_ACCESS_SECRET: 'e2e-only-secret-that-is-long-enough-1234567890',
  LOCAL_STORAGE_DIR: `/tmp/${db}`,
  LOG_LEVEL: 'warn',
  SEED_ADMIN_EMAIL: 'admin@e2e.tn',
  SEED_ADMIN_PASSWORD: 'Sfax-School-Admin-2026',
  SEED_DEMO: 'true',
};

export default defineConfig({
  testDir: './tests',
  // The journey tests build on each other, so files run one at a time.
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {},
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] }, testIgnore: /phone\.spec\.ts/ },
    {
      name: 'phone',
      use: { ...devices['Pixel 7'] },
      testMatch: /phone\.spec\.ts/,
    },
  ],
  webServer: [
    {
      name: 'api',
      command: 'npm run seed --workspace @kc/api && npm run start --workspace @kc/api',
      cwd: '..',
      url: `http://localhost:${apiPort}/health/live`,
      env: apiEnv,
      timeout: 120_000,
      reuseExistingServer: false,
    },
    {
      name: 'web',
      command: `npx vite preview --port ${webPort} --strictPort`,
      env: { API_PROXY: `http://localhost:${apiPort}` },
      cwd: '../apps/web',
      url: baseURL,
      timeout: 60_000,
      reuseExistingServer: false,
    },
  ],
});
