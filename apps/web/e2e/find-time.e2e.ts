import { expect, test } from '@playwright/test';
import { fixedEvent, openApp, TODAY, topbarAction } from './fixtures';

// These assert times as HH:MM, so they run on a 24-hour, Monday-first device; en-US is covered in week-and-clock.e2e.ts.
test.use({ locale: 'en-GB' });

const NEXT = '2026-12-09';
const busy = [
  fixedEvent('a', 'Workshop', `${NEXT}T09:00:00Z`, `${NEXT}T15:00:00Z`),
  fixedEvent('b', 'Review', `${TODAY}T09:00:00Z`, `${TODAY}T18:00:00Z`),
];

test('Find a time offers gaps, in two zones if asked, and opens the form with that time', async ({ page }) => {
  await openApp(page, { snapshot: { version: 1, items: busy }, preferences: { tbdDrawerOpen: false } });
  await topbarAction(page, 'Find a time');
  const sheet = page.getByTestId('find-time-sheet');
  const times = sheet.getByTestId('find-time');
  await expect(sheet.getByTestId(`find-day-${NEXT}`)).toContainText('15:00–16:00');
  await expect(sheet.getByTestId(`find-day-${TODAY}`)).toHaveCount(0);

  await sheet.getByTestId('find-length-30').click();
  await sheet.getByTestId('find-travel-15').click();
  await expect(sheet.getByTestId(`find-day-${NEXT}`)).toContainText('15:15–15:45');

  await sheet.getByTestId('find-zone-America/New_York').click();
  await expect(times.first()).toContainText('ET');
  await expect(times.first()).toContainText('15:15–15:45');
  await expect(times.first()).toContainText('10:15–10:45 ET');
  await times.first().click();
  await expect(sheet).toBeHidden();
  await expect(page.getByPlaceholder('09:00')).toHaveValue('15:15');
  await expect(page.getByPlaceholder('10:00')).toHaveValue('15:45');
  await page.getByPlaceholder(/title/i).first().fill('Call with Mei');
  await page.getByRole('button', { name: 'Create Item', exact: true }).click();
  await expect(page.getByRole('button', { name: /^Call with Mei/ }).first()).toBeAttached();
});

test('Find a time says so when nothing is open', async ({ page }) => {
  const items = [fixedEvent('a', 'Offsite', `${TODAY}T00:00:00Z`, '2027-03-01T00:00:00Z')];
  await openApp(page, { snapshot: { version: 1, items }, preferences: { tbdDrawerOpen: false } });
  await topbarAction(page, 'Find a time');
  await expect(page.getByText('Nothing open in the next 7 days.')).toBeVisible();
  await page.getByTestId('find-further').click();
  await expect(page.getByText('Nothing open in the next 14 days.')).toBeVisible();
});
