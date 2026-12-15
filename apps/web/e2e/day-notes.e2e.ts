import { expect, test } from '@playwright/test';
import { openApp, TODAY } from './fixtures';

test('A day note shows as a strip, is edited in place and added from the header', async ({ page }) => {
  await openApp(page, {
    snapshot: { version: 1, items: [], dayNotes: [{ id: 'n1', date: TODAY, text: 'Car battery replaced' }] },
    preferences: { viewMode: 'week', tbdDrawerOpen: false },
  });
  const strip = page.getByTestId('day-notes');
  await expect(strip.getByRole('button', { name: 'Note, Car battery replaced. Edit' })).toBeVisible();

  await strip.getByTestId('day-note').click();
  await page.getByTestId('note-input').fill('Car battery replaced at the garage');
  await page.keyboard.press('Enter');
  await expect(strip.getByTestId('day-note')).toContainText('at the garage');

  await strip.getByTestId('day-note').click();
  await page.getByTestId('note-input').fill('lost on escape');
  await page.keyboard.press('Escape');
  await expect(strip.getByTestId('day-note')).toContainText('at the garage');

  await page.getByRole('button', { name: 'Add a note for Wednesday 9 December' }).click();
  await page.getByTestId('note-input').fill('Started new meds');
  await page.keyboard.press('Enter');
  await expect(strip).toContainText('Started new meds');

  await strip.getByTestId('day-note').first().click();
  await page.getByTestId('note-input').fill('');
  await page.keyboard.press('Enter');
  await expect(strip).not.toContainText('garage');
});

test('Without notes the strip takes no room, and Month only speaks of a note', async ({ page }) => {
  await openApp(page, { snapshot: { version: 1, items: [] }, preferences: { viewMode: 'week', tbdDrawerOpen: false } });
  await expect(page.getByTestId('day-notes')).toHaveCount(0);
  await page.getByRole('button', { name: 'Add a note for Tuesday 8 December' }).click();
  await expect(page.getByTestId('note-input')).toBeFocused();
  await page.getByTestId('note-input').fill('Caught a cold');
  await page.keyboard.press('Enter');
  await page.getByRole('tab', { name: 'Month view' }).click();
  await expect(page.getByRole('button', { name: /Open day view for 2026-12-08.*1 note/ })).toBeVisible();
});
