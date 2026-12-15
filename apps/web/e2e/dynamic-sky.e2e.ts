import { expect, test, type Page } from '@playwright/test';
import { openApp, PREFERENCES_KEY, topbarAction } from './fixtures';

const scheme = (page: Page): Promise<string> => page.evaluate(() => document.documentElement.style.colorScheme);
const stored = (page: Page): Promise<string> => page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).theme, PREFERENCES_KEY);

async function chooseDynamic(page: Page): Promise<void> {
  await topbarAction(page, 'Open settings');
  await expect(page.getByTestId('theme-dynamic')).toBeVisible();
  await page.getByTestId('theme-dynamic').click();
  await expect(page.getByText('with the sky behind your day.')).toBeVisible();
  await page.getByRole('button', { name: /^Close Settings/ }).click();
}

test('Dynamic sky is Yozora at night with the sky behind the day, and the top bar button picks the other one', async ({ page }) => {
  // 17:00 UTC is two in the morning in Tokyo.
  await openApp(page, { preferences: { viewMode: 'day', viewTz: 'Asia/Tokyo', tbdDrawerOpen: false } });
  await chooseDynamic(page);
  expect(await stored(page)).toBe('dynamic');
  expect(await scheme(page)).toBe('dark');
  const column = page.locator('[data-day]').first();
  await expect(column).toHaveCSS('background-image', /linear-gradient/);

  await topbarAction(page, 'Toggle Yozora / Asazora theme');
  await expect.poll(() => stored(page)).toBe('asazora');
  expect(await scheme(page)).toBe('light');
  await expect(column).not.toHaveCSS('background-image', /linear-gradient/);
});

test('Dynamic sky is Asazora while the sun is up, and keeps its choice after a reload', async ({ page }) => {
  // 17:00 UTC is eleven in the morning in Chicago.
  await openApp(page, { preferences: { viewMode: 'week', viewTz: 'America/Chicago', tbdDrawerOpen: false, theme: 'dynamic' } });
  await expect.poll(() => scheme(page)).toBe('light');
  await expect(page.locator('[data-day]').first()).toHaveCSS('background-image', /linear-gradient/);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Quick Add' })).toBeVisible();
  expect(await stored(page)).toBe('dynamic');
  expect(await scheme(page)).toBe('light');
  await topbarAction(page, 'Toggle Yozora / Asazora theme');
  await expect.poll(() => stored(page)).toBe('yozora');
});
