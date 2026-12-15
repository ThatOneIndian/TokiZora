import { expect, test } from '@playwright/test';
import { fixedEvent, openApp, sharedLayer } from './fixtures';

const trip = { ...fixedEvent('trip', 'Kyoto', '', ''), kind: 'context' as const, timeMode: { kind: 'allDay' as const, startDate: '2026-12-10', endDate: '2026-12-16' } };
const snapshot = {
  version: 1,
  items: [
    trip,
    fixedEvent('w', 'Review', '2026-12-08T10:00:00Z', '2026-12-08T12:00:00Z', { calendarId: 'work' }),
    { ...fixedEvent('b', 'Mira’s birthday', '', ''), timeMode: { kind: 'allDay', startDate: '2026-12-14', endDate: '2026-12-14' }, countdown: true },
  ],
  layers: [sharedLayer('work', 'Work', 'owner')],
  dayNotes: [{ id: 'n', date: '2026-12-08', text: 'Rain' }],
};

test('The year view shows twelve months, opens a day and a month, and moves by year', async ({ page }) => {
  await openApp(page, { snapshot, preferences: { viewMode: 'year', tbdDrawerOpen: false } });
  const grid = page.getByTestId('year-grid');
  await expect(grid.locator('[data-testid^="year-month-"]')).toHaveCount(12);
  await expect(page.getByRole('tab', { name: 'Year view' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('2026', { exact: true })).toBeVisible();
  await expect(grid.getByRole('button', { name: 'Tuesday 8 December, 1 note' })).toBeVisible();
  await expect(grid.getByTestId('year-month-2026-12').getByRole('button', { name: 'Kyoto, trip, 3 days this week' })).toBeVisible();
  await expect(grid.getByTestId('year-month-2026-12').getByRole('button', { name: /^Monday 14 December, Mira’s birthday/ })).toBeVisible();

  await grid.getByRole('button', { name: 'Open December 2026' }).click();
  await expect(page.getByRole('tab', { name: 'Month view' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('tab', { name: 'Year view' }).click();
  await page.getByRole('button', { name: 'Next period' }).click();
  await expect(page.getByText('2027', { exact: true })).toBeVisible();
  await expect(grid.getByTestId('year-month-2027-01')).toBeVisible();
  await page.getByRole('button', { name: 'Previous period' }).click();
  await grid.getByRole('button', { name: 'Tuesday 8 December, 1 note' }).click();
  await expect(page.getByRole('tab', { name: 'Day view' })).toHaveAttribute('aria-selected', 'true');
});

test('The calendar filter narrows the year, and one tab stop covers a month', async ({ page }) => {
  await openApp(page, { snapshot, preferences: { viewMode: 'year', tbdDrawerOpen: false } });
  const december = page.getByTestId('year-month-2026-12');
  await expect(december.getByRole('button', { name: 'Kyoto, trip, 3 days this week' })).toBeVisible();
  await page.getByRole('button', { name: 'Work', exact: true }).click();
  await expect(december.getByRole('button', { name: /Kyoto/ })).toHaveCount(0);
  await page.getByTestId('year-filter-all').click();
  await expect(december.getByRole('button', { name: /Kyoto/ }).first()).toBeVisible();

  const stops = await december.locator('[data-date][tabindex="0"]').count();
  expect(stops).toBe(1);
  await december.locator('[data-date="2026-12-08"]').focus();
  await page.keyboard.press('ArrowRight');
  await expect(december.locator('[data-date="2026-12-09"]')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(december.locator('[data-date="2026-12-16"]')).toBeFocused();
});
