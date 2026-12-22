import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests against the exported web build (`npm run build:web` -> dist/).
 * Uses the locally installed Google Chrome (channel 'chrome'), so no browser download.
 * Files are named *.e2e.ts so Vitest never picks them up.
 */
const PORT = Number(process.env.TOKIZORA_E2E_PORT ?? 8092);

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.e2e.ts',
  // Runs in a container of its own: playwright.pictures.config.ts.
  testIgnore: '**/visual.e2e.ts',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  timeout: 30_000,
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    channel: 'chrome',
    timezoneId: 'UTC',
    locale: 'en-US',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], channel: 'chrome', viewport: { width: 1280, height: 800 } } },
    { name: 'phone', use: { ...devices['Pixel 7'], channel: 'chrome' } },
  ],
  webServer: {
    command: `node e2e/serve.mjs`,
    env: { PORT: String(PORT) },
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});
