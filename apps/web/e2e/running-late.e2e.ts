import { expect, test } from '@playwright/test';
import { fixedEvent, openApp } from './fixtures';

const snapshot = {
  version: 1,
  items: [
    { ...fixedEvent('water', 'Water plants', '2026-12-08T18:00:00Z', '2026-12-08T18:30:00Z'), kind: 'task' },
    { ...fixedEvent('tidy', 'Tidy desk', '2026-12-08T18:30:00Z', '2026-12-08T19:00:00Z'), kind: 'task' },
    fixedEvent('dentist', 'Dentist', '2026-12-08T19:15:00Z', '2026-12-08T20:00:00Z'),
  ],
};

test('+15 moves the task, stops before the dentist, and says so with Undo', async ({ page }) => {
  await openApp(page, { snapshot, preferences: { tbdDrawerOpen: false } });
  await page.getByRole('button', { name: '30 minutes late: move what can move' }).click();
  await expect(page.getByText('Moved Water plants 30 min later', { exact: true })).toBeVisible();
  await expect(page.getByText('Stopped before Dentist at 7:15 PM.')).toBeVisible();
  await page.getByRole('button', { name: 'Undo last action' }).click();
  await expect(page.getByRole('button', { name: /^Water plants.*6:00 PM/ })).toBeVisible();
});

test('Move everything brings the old choices, with a way back', async ({ page }) => {
  await openApp(page, { snapshot, preferences: { tbdDrawerOpen: false } });
  await expect(page.getByRole('button', { name: /Shift remaining today/ })).toHaveCount(0);
  await page.getByTestId('late-everything').click();
  await expect(page.getByRole('button', { name: 'Shift remaining today by plus 60 minutes' })).toBeVisible();
  await page.getByRole('button', { name: 'Back to moving what can move' }).click();
  await expect(page.getByRole('button', { name: '15 minutes late: move what can move' })).toBeVisible();
});

test('the form lets an event move when I am late, and Running late then moves it', async ({ page }) => {
  await openApp(page, { snapshot, preferences: { tbdDrawerOpen: false } });
  await page.getByText('Dentist', { exact: true }).first().click();
  await expect(page.getByText('Running late may push it back.')).toBeVisible();
  await expect(page.getByTestId('toggle-flexible')).toHaveAttribute('aria-checked', 'false');
  await page.getByTestId('toggle-flexible').click();
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await page.getByRole('button', { name: '15 minutes late: move what can move' }).click();
  await expect(page.getByText('Moved 3 plans 15 min later', { exact: true })).toBeVisible();
});
