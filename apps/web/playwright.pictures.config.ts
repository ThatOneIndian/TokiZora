import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

/**
 * Compares the main screens with the pictures in e2e/__screens__. Fonts and browsers draw text a
 * little differently on every machine, so this only runs inside Playwright's own container, with the
 * browser that comes with it: `npm run test:pictures` (see docs/BUILDING.md).
 */
export default defineConfig({
  ...base,
  testMatch: '**/visual.e2e.ts',
  testIgnore: [],
  retries: 0,
  snapshotPathTemplate: '{testDir}/__screens__/{projectName}/{arg}{ext}',
  use: { ...base.use, channel: undefined, trace: 'off' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], channel: undefined, viewport: { width: 1280, height: 800 } } },
    { name: 'phone', use: { ...devices['Pixel 7'], channel: undefined } },
  ],
});
