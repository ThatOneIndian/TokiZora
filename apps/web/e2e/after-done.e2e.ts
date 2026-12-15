import { expect, test } from '@playwright/test';
import { fixedEvent, openApp } from './fixtures';

const water = { ...fixedEvent('water', 'Water plants', '2026-12-08T18:00:00Z', '2026-12-08T18:30:00Z'), kind: 'task', repeatAfterDays: 19 };

test('ticking off a task that comes back says when the next one is, and Undo takes it away', async ({ page }) => {
  await openApp(page, { snapshot: { version: 1, items: [water] }, preferences: { tbdDrawerOpen: false } });
  await page.getByRole('checkbox').first().click();
  await expect(page.getByText('Done “Water plants”. Next: 27 Dec', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Undo last action' }).click();
  await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(0);
});

test('the form sets days after it is done without a scope question, and keeps them', async ({ page }) => {
  await openApp(page, {
    snapshot: { version: 1, items: [{ ...fixedEvent('t', 'Clean filter', '2026-12-08T18:00:00Z', '2026-12-08T18:30:00Z'), kind: 'task' }] },
    preferences: { tbdDrawerOpen: false },
  });
  await page.getByText('Clean filter', { exact: true }).first().click();
  await page.getByTestId('repeat-after-done').click();
  const days = page.getByTestId('repeat-after-days');
  await expect(days).toHaveValue('14');
  await days.fill('30');
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await expect(page.getByText('Change “Clean filter”')).toHaveCount(0);
  await page.getByText('Clean filter', { exact: true }).first().click();
  await expect(page.getByTestId('repeat-after-days')).toHaveValue('30');
  await page.getByRole('button', { name: 'Repeats: Every week', exact: true }).click();
  await expect(page.getByTestId('repeat-after-days')).toHaveCount(0);
});

test('a yearly birthday counted from a year shows its number', async ({ page }) => {
  await openApp(page, {
    snapshot: {
      version: 1,
      items: [{ ...fixedEvent('b', 'Mina Birthday', '2026-12-09T09:00:00Z', '2026-12-09T10:00:00Z'), rrule: 'FREQ=YEARLY' }],
    },
    preferences: { tbdDrawerOpen: false },
  });
  await page.getByText('Mina Birthday', { exact: true }).first().click();
  await expect(page.getByText('Birthdays and anniversaries show their number.')).toBeVisible();
  const year = page.getByTestId('counts-from-year');
  await year.fill('2030');
  await expect(page.getByText('Not after 2026.')).toBeVisible();
  await year.fill('1990');
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await page.getByRole('button', { name: 'All of them' }).click();
  await expect(page.getByText('Mina 36th Birthday').first()).toBeVisible();
});
