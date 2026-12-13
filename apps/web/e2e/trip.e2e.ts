import { expect, test } from '@playwright/test';
import { fixedEvent, openApp, TODAY } from './fixtures';

// These assert times as HH:MM, so they run on a 24-hour, Monday-first device; en-US is covered in week-and-clock.e2e.ts.
test.use({ locale: 'en-GB' });

const trip = {
  ...fixedEvent('trip', 'Kyoto', '', ''),
  kind: 'context' as const,
  timeMode: { kind: 'allDay' as const, startDate: TODAY, endDate: '2026-12-11' },
};

test('A trip on the calendar opens as a plan by day, where things can be added', async ({ page }) => {
  await openApp(page, {
    snapshot: {
      version: 1,
      items: [trip, fixedEvent('museum', 'Museum', '2026-12-09T10:00:00Z', '2026-12-09T12:00:00Z')],
    },
    preferences: { tbdDrawerOpen: false },
  });
  await page.getByRole('button', { name: 'Context: Kyoto' }).first().click();
  const sheet = page.getByTestId('trip-sheet');
  await expect(sheet).toContainText('4 days · day 1 today · 3 days still open');
  await expect(sheet.getByTestId('trip-day-2026-12-09')).toContainText('10:00–12:00');
  await page.screenshot({ path: test.info().outputPath('trip.png') });

  await sheet.getByTestId('trip-add-2026-12-10').click();
  await page.getByPlaceholder(/title/i).first().fill('Tea ceremony');
  await page.getByRole('button', { name: 'Create Item', exact: true }).click();
  await expect(sheet.getByTestId('trip-day-2026-12-10')).toContainText('Tea ceremony');
  await expect(sheet).toContainText('2 days still open');

  await sheet.getByTestId('trip-edit').click();
  await expect(page.getByPlaceholder(/title/i).first()).toHaveValue('Kyoto');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
});
