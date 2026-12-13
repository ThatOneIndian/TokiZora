import { readFile } from 'node:fs/promises';
import { expect, test, type Download } from '@playwright/test';
import { fixedEvent, openApp, openCard, TODAY, topbarAction } from './fixtures';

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

const saved = async (download: Download) => readFile(await download.path(), 'utf8');

test('all calendars, one calendar or one event save as .ics files, and a file reads back in', async ({ page }) => {
  const items = [
    fixedEvent('a', 'Workshop', `${TODAY}T14:00:00Z`, `${TODAY}T15:00:00Z`, { buffers: { prepMin: 10, travelMin: 0, recoveryMin: 0 } }),
    fixedEvent('s', 'Standup', `${TODAY}T10:00:00Z`, `${TODAY}T10:30:00Z`, { rrule: 'FREQ=DAILY', originTz: 'UTC' }),
  ];
  await openApp(page, { snapshot: { version: 1, items }, preferences: { tbdDrawerOpen: false } });

  await openCard(page, /^Standup/);
  let download = page.waitForEvent('download');
  await page.getByTestId('inspector-export').click();
  let file = await download;
  expect(file.suggestedFilename()).toBe('Standup.ics');
  const one = await saved(file);
  expect(one).toContain('RRULE:FREQ=DAILY');
  expect(one).not.toContain('Workshop');
  await expect(page.getByText('Saved 1 item').first()).toBeVisible();
  // Saving a file is not a change, so there is nothing to undo.
  await expect(page.getByRole('button', { name: 'Undo last action' })).toHaveCount(0);
  await page.getByTestId('inspector-cancel').click();

  await topbarAction(page, 'Open calendars and layers');
  download = page.waitForEvent('download');
  await page.getByTestId('calendars-export').click();
  file = await download;
  expect(file.suggestedFilename()).toBe(`Tokizora-${TODAY}.ics`);
  const all = await saved(file);
  expect(all.match(/BEGIN:VEVENT/g)).toHaveLength(2);
  await page.keyboard.press('Escape');

  await page.getByTestId('ics-file-input').setInputFiles({ name: 'backup.ics', mimeType: 'text/calendar', buffer: Buffer.from(all) });
  await expect(page.getByTestId('import-counts')).toContainText('2');
});
