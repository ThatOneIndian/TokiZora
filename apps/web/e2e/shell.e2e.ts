import { expect, test } from '@playwright/test';
import { openApp } from './fixtures';

test('first run loads the Hoshizora shell with the demo calendar and no console errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await openApp(page);
  await expect(page).toHaveTitle(/Tokizora · 時空/);
  await expect(page.getByRole('button', { name: /Hoshizora Design Review/ }).first()).toBeVisible();
  await expect(page.getByText('時空').first()).toBeVisible();
  expect(errors.filter((e) => !/fonts\.(googleapis|gstatic)/.test(e))).toEqual([]);
});
