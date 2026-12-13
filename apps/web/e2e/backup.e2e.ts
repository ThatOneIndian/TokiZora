import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { NOW, openApp, topbarAction } from './fixtures';

// These assert times as HH:MM, so they run on a 24-hour, Monday-first device; en-US is covered in week-and-clock.e2e.ts.
test.use({ locale: 'en-GB' });

const REMINDER_KEY = 'tokizora.v1.backupReminder';
const DAY = 86_400_000;
const FIXTURE = readFile(resolve(process.cwd(), 'src/__tests__/fixtures/backup-full.json'));

async function openBackup(page: Page): Promise<void> {
  await topbarAction(page, 'Open settings');
  await expect(page.getByTestId('backup-section')).toBeVisible();
}

async function pickFile(page: Page, name: string, buffer: Buffer): Promise<void> {
  await page.getByTestId('backup-file-input').setInputFiles({ name, mimeType: 'application/json', buffer });
}

test('back up downloads a file, restore asks first, and Bring back undoes it', async ({ page }) => {
  await openApp(page);
  await openBackup(page);

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('backup-now').click()]);
  expect(download.suggestedFilename()).toBe('Tokizora 2026-12-08 1700.json');
  const own = await readFile((await download.path())!);
  await expect(page.getByText(/is in your downloads/)).toBeVisible();

  // Another app's file: asks first, and cancelling changes nothing.
  await pickFile(page, 'other.json', await FIXTURE);
  const dialog = page.getByTestId('restore-dialog');
  await expect(dialog).toContainText('Replace your calendar with this backup?');
  await expect(dialog).toContainText('2 events, 1 task, 2 calendars · 14 Dec 2026 to 10 Apr 2027. What you have now is kept first.');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByTestId('backup-before-restore')).toHaveCount(0);

  await pickFile(page, 'other.json', await FIXTURE);
  await page.getByTestId('restore-dialog').getByRole('button', { name: 'Restore' }).click();
  await expect(page.getByText('Calendar restored')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Undo last action' })).toHaveCount(0);
  await expect(page.getByTestId('backup-before-restore')).toContainText('Before the last restore · 8 Dec 2026, 17:00');

  // Bring back goes through the same question.
  await page.getByTestId('backup-bring-back').click();
  await expect(page.getByTestId('restore-dialog')).toContainText('What you have now is kept first.');
  await page.getByTestId('restore-dialog').getByRole('button', { name: 'Restore' }).click();
  await expect(page.getByTestId('backup-before-restore')).toContainText('Before the last restore');
  await page.getByRole('button', { name: /^Close Settings/ }).click();
  await expect(page.getByRole('button', { name: /Hoshizora Design Review/ }).first()).toBeAttached();

  // The file we downloaded restores to the same calendar.
  await openBackup(page);
  await pickFile(page, 'mine.json', own);
  await expect(page.getByTestId('restore-dialog')).toContainText('Made 8 Dec 2026');
});

test('a damaged file says why and changes nothing', async ({ page }) => {
  await openApp(page);
  await openBackup(page);
  await pickFile(page, 'broken.json', Buffer.from('BEGIN:VCALENDAR'));
  await expect(page.getByText("Couldn't read that file")).toBeVisible();
  await expect(page.getByText('This is not a Tokizora backup')).toBeVisible();
  await expect(page.getByTestId('restore-dialog')).toHaveCount(0);
  await page.getByRole('button', { name: /^Close Settings/ }).click();
  await expect(page.getByRole('button', { name: /Hoshizora Design Review/ }).first()).toBeAttached();
});

test('after 31 days a quiet note appears, Not now keeps it away, and a backup counts', async ({ page }) => {
  await openApp(page, { storage: { [REMINDER_KEY]: JSON.stringify({ firstUseMs: NOW.getTime() - 31 * DAY }) } });
  const note = page.getByTestId('backup-reminder');
  await expect(note).toBeVisible();
  await expect(note).toContainText('It has been a while since your last backup.');
  await expect(page.getByRole('status').filter({ hasText: 'since your last backup' })).toBeVisible();

  await note.getByRole('button', { name: 'Not now' }).click();
  await expect(note).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Quick Add' })).toBeVisible();
  await expect(page.getByTestId('backup-reminder')).toHaveCount(0);
  const saved = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)!), REMINDER_KEY);
  expect(saved.quietUntilMs).toBe(NOW.getTime() + 30 * DAY);
});

test('Back up now in the note downloads and the note goes away; a recent backup shows no note', async ({ page }) => {
  await openApp(page, { storage: { [REMINDER_KEY]: JSON.stringify({ firstUseMs: NOW.getTime() - 90 * DAY }) } });
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('backup-reminder').getByRole('button', { name: 'Back up now' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^Tokizora \d{4}-\d\d-\d\d \d{4}\.json$/);
  await expect(page.getByTestId('backup-reminder')).toHaveCount(0);
});

test('a calendar backed up recently or never opened long ago shows no note', async ({ page }) => {
  await openApp(page, { storage: { [REMINDER_KEY]: JSON.stringify({ firstUseMs: NOW.getTime() - 5 * DAY }) } });
  await expect(page.getByTestId('backup-reminder')).toHaveCount(0);
});
