import { expect, test } from '@playwright/test';
import { fixedEvent, openApp, topbarAction } from './fixtures';

const DENTIST = fixedEvent('dentist', 'Dentist', '2026-12-09T10:00:00Z', '2026-12-09T11:00:00Z');
const GYM = fixedEvent('gym', 'Gym', '2026-12-10T10:00:00Z', '2026-12-10T11:00:00Z');

test('a deleted event waits in the trash over a reload and Restore brings it back', async ({ page }) => {
  await openApp(page, { snapshot: { version: 1, items: [DENTIST, GYM] }, preferences: { tbdDrawerOpen: false } });
  await page.getByText('Dentist', { exact: true }).first().click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByText('Moved to Trash')).toBeVisible();

  await page.reload();
  await topbarAction(page, 'Open settings');
  await page.getByTestId('trash-open').click();
  const row = page.getByTestId('trash-sheet').getByTestId(/^trash-row-/);
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('Dentist');
  await expect(row).toContainText('Event · 9 Dec · 30 days left');

  await page.getByRole('button', { name: 'Restore Dentist' }).click();
  await expect(page.getByText('Nothing in the trash.')).toBeVisible();
  await page.getByTestId('trash-sheet').getByRole('button', { name: 'Close' }).first().click();
  await expect(page.getByText('Dentist', { exact: true }).first()).toBeVisible();
});

test('Delete for good and Empty trash ask first', async ({ page }) => {
  await openApp(page, { snapshot: { version: 1, items: [DENTIST, GYM] }, preferences: { tbdDrawerOpen: false } });
  for (const title of ['Dentist', 'Gym']) {
    await page.getByText(title, { exact: true }).first().click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
  }
  await topbarAction(page, 'Open settings');
  await page.getByTestId('trash-open').click();
  const sheet = page.getByTestId('trash-sheet');
  await expect(sheet.getByTestId(/^trash-row-/)).toHaveCount(2);

  await sheet.getByRole('button', { name: 'Delete Dentist for good' }).click();
  await expect(sheet.getByText('This can’t be undone.')).toBeVisible();
  await sheet.getByRole('button', { name: 'Keep' }).click();
  await expect(sheet.getByTestId(/^trash-row-/)).toHaveCount(2);

  await sheet.getByRole('button', { name: 'Delete Dentist for good' }).click();
  await sheet.getByTestId('trash-confirm').click();
  await expect(sheet.getByTestId(/^trash-row-/)).toHaveCount(1);

  await sheet.getByTestId('trash-empty').click();
  await expect(sheet.getByText('This can’t be undone.')).toBeVisible();
  await sheet.getByTestId('trash-confirm').click();
  await expect(sheet.getByText('Nothing in the trash.')).toBeVisible();
});
