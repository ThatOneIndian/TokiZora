import { expect, test } from '@playwright/test';
import { openApp } from './fixtures';

const ICS = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'PRODID:-//Example//Export//EN',
  'X-WR-CALNAME:Friends Export',
  'BEGIN:VEVENT',
  'UID:e2e-ramen@example.com',
  'DTSTAMP:20261201T000000Z',
  'DTSTART:20261208T120000Z',
  'DTEND:20261208T130000Z',
  'SUMMARY:Ramen with Aiko',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:e2e-onsen@example.com',
  'DTSTAMP:20261201T000000Z',
  'DTSTART;TZID=Asia/Tokyo:20261210T090000',
  'DTEND;TZID=Asia/Tokyo:20261210T100000',
  'SUMMARY:Onsen morning',
  'END:VEVENT',
  'END:VCALENDAR',
  '',
].join('\r\n');

test('importing an .ics file shows a summary, adds the events, and one-click Undo removes them', async ({ page }) => {
  await openApp(page, { snapshot: { version: 1, items: [] } });

  await page.getByTestId('ics-file-input').setInputFiles({
    name: 'friends.ics',
    mimeType: 'text/calendar',
    buffer: Buffer.from(ICS, 'utf8'),
  });

  const sheet = page.getByTestId('import-result-sheet');
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText('friends.ics');
  await expect(page.getByTestId('import-counts')).toContainText('2');
  await expect(page.getByRole('button', { name: /Ramen with Aiko/ }).first()).toBeAttached();

  await page.getByTestId('import-undo').click();
  await expect(page.getByRole('button', { name: /Ramen with Aiko/ })).toHaveCount(0);
});

test('re-importing the same file adds nothing new', async ({ page }) => {
  await openApp(page, { snapshot: { version: 1, items: [] } });
  const file = { name: 'friends.ics', mimeType: 'text/calendar', buffer: Buffer.from(ICS, 'utf8') };
  const input = page.getByTestId('ics-file-input');
  await input.setInputFiles(file);
  await expect(page.getByTestId('import-result-sheet')).toBeVisible();
  // Focus moves to the sheet's close button when it opens; Esc then closes it.
  await expect(page.getByRole('button', { name: 'Close Import summary' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('import-result-sheet')).toBeHidden();
  await input.setInputFiles(file);
  await expect(page.getByTestId('import-result-sheet')).toContainText(/Nothing new|unchanged/i);
  await expect(page.getByRole('button', { name: /Ramen with Aiko/ })).toHaveCount(1);
});
