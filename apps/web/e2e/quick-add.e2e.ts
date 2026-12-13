import { expect, test } from '@playwright/test';
import { openApp, TODAY } from './fixtures';

// These assert times as HH:MM, so they run on a 24-hour, Monday-first device; en-US is covered in week-and-clock.e2e.ts.
test.use({ locale: 'en-GB' });

test('Quick Add reads a repeating event in plain words and points out slips', async ({ page }) => {
  await openApp(page, { preferences: { tbdDrawerOpen: false } });
  await page.keyboard.press('ControlOrMeta+k');
  const input = page.getByPlaceholder('Dentist Thu 2pm 1h +25m drive floating');
  await input.fill('Meet 2/30 at 5 pm');
  await expect(page.getByTestId('quick-add-warning')).toHaveText('2/30 isn’t a real date, so it stays in the title.');

  await input.fill('Evening walk every day at 8 pm for 30 min');
  await expect(page.getByTestId('quick-add-warning')).toHaveCount(0);
  await expect(page.getByText('Every day', { exact: true })).toBeVisible();
  await expect(page.getByText(`Event · ${TODAY} 20:00–20:30 · repeats`)).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('quick-add.png') });
  await input.press('Enter');
  await expect(input).toBeHidden();
  await expect(page.getByText('Evening walk').first()).toBeVisible();
});
