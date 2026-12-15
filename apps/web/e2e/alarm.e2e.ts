import { expect, test } from '@playwright/test';
import { fixedEvent, openApp } from './fixtures';

const alarm = (extra: Record<string, unknown> = {}, start = '17:03') => ({
  version: 1,
  items: [fixedEvent('wake', 'Catch the train', `2026-12-08T${start}:00Z`, '2026-12-08T20:30:00Z', { location: 'Platform 2', ...extra })],
});

test('an alarm rings in a dialog, and Snooze quiets it', async ({ page }) => {
  await openApp(page, { snapshot: alarm({ isUrgent: true }), preferences: { tbdDrawerOpen: false } });
  const dialog = page.getByTestId('alarm-dialog');
  await expect(dialog.getByText('Catch the train')).toBeVisible();
  await expect(dialog.getByText('Platform 2')).toBeVisible();
  await dialog.getByRole('button', { name: 'Snooze 5 min' }).click();
  await expect(dialog).toHaveCount(0);
});

test('Esc dismisses it', async ({ page }) => {
  await openApp(page, { snapshot: alarm({ isUrgent: true }), preferences: { tbdDrawerOpen: false } });
  await expect(page.getByTestId('alarm-dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('alarm-dialog')).toHaveCount(0);
});

test('the form has Ring like an alarm and shows the alert choices with it', async ({ page }) => {
  await openApp(page, { snapshot: alarm({}, '19:00'), preferences: { tbdDrawerOpen: false } });
  await expect(page.getByTestId('alarm-dialog')).toHaveCount(0);
  await page.getByRole('button', { name: /^Catch the train/ }).first().click();
  await expect(page.getByText('Rings here while this page is open.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Alert: 15 min early' })).toHaveCount(0);
  await page.getByTestId('toggle-urgent').click();
  await expect(page.getByRole('button', { name: 'Alert: 15 min early' })).toBeVisible();
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await page.getByRole('button', { name: /^Catch the train/ }).first().click();
  await expect(page.getByTestId('toggle-urgent')).toHaveAttribute('aria-checked', 'true');
});
