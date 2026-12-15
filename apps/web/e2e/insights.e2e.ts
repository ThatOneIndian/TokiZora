import { expect, test } from '@playwright/test';
import { fixedEvent, openApp, sharedLayer, topbarAction } from './fixtures';

const snapshot = {
  version: 1,
  items: [
    fixedEvent('a', 'Review', '2026-12-07T10:00:00Z', '2026-12-07T12:00:00Z', { calendarId: 'work' }),
    fixedEvent('b', 'Lunch', '2026-12-08T12:00:00Z', '2026-12-08T13:00:00Z'),
    fixedEvent('old', 'Old', '2026-11-25T12:00:00Z', '2026-11-25T13:00:00Z'),
  ],
  layers: [sharedLayer('work', 'Work', 'owner')],
};

test('Insights stays out of the way until its switch is on, then shows the week and steps back', async ({ page }) => {
  await openApp(page, { snapshot, preferences: { tbdDrawerOpen: false } });
  await expect(page.getByRole('button', { name: 'Open insights' })).toHaveCount(0);
  await topbarAction(page, 'Open settings');
  await page.getByTestId('switch-insights').click();
  await page.getByRole('button', { name: 'Close Settings' }).click();

  await topbarAction(page, 'Open insights');
  const sheet = page.getByTestId('insights-sheet');
  await expect(sheet.getByText('6 to 12 December 2026')).toBeVisible();
  await expect(sheet.getByText('3 h', { exact: true })).toBeVisible();
  await expect(sheet.getByLabel('Monday 7 December, 2 h')).toBeVisible();
  await expect(sheet.getByText('Work', { exact: true })).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Later week' })).toBeDisabled();

  await sheet.getByRole('button', { name: 'Earlier week' }).click();
  await expect(sheet.getByText('29 November to 5 December 2026')).toBeVisible();
  await expect(sheet.getByText('Nothing planned in this time.')).toBeVisible();
  await sheet.getByRole('button', { name: 'Month' }).click();
  await expect(sheet.getByText('December 2026')).toBeVisible();
});
