import { expect, test } from '@playwright/test';
import { installDesktopHost, hostCalls } from './desktopHost';
import { NOW, openApp, topbarAction } from './fixtures';

// These assert times as HH:MM, so they run on a 24-hour, Monday-first device; en-US is covered in week-and-clock.e2e.ts.
test.use({ locale: 'en-GB' });

const REMINDER_KEY = 'tokizora.v1.backupReminder';
const COPIES = [
  { name: 'Tokizora 2026-12-08 0900.json', date: '2026-12-08', minute: 540 },
  { name: 'Tokizora 2026-12-07 0905.json', date: '2026-12-07', minute: 545 },
];

test('the Mac version of Backup lists daily copies and restores one after asking', async ({ page }) => {
  await installDesktopHost(page, {
    copies: COPIES,
    backup: { folder: '/Users/me/Library/Mobile Documents/com~apple~CloudDocs/Tokizora', lastCopyMs: NOW.getTime() - 3_600_000, lastError: null },
  });
  await openApp(page);
  await topbarAction(page, 'Open settings');
  const section = page.getByTestId('backup-section');
  await expect(section).toBeVisible();
  await expect(page.getByTestId('backup-folder')).toHaveText('Tokizora');
  await expect(page.getByTestId('backup-last-copy')).toHaveText('Last copy: 8 Dec 2026, 16:00');
  await expect(page.getByTestId('backup-choose-folder')).toBeVisible();
  await expect(page.getByTestId('backup-stop-folder')).toBeVisible();

  await page.getByTestId('backup-restore').click();
  await expect(page.getByRole('button', { name: '8 Dec 2026, 09:00' })).toBeVisible();
  await expect(page.getByRole('button', { name: '7 Dec 2026, 09:05' })).toBeVisible();
  await page.getByRole('button', { name: '7 Dec 2026, 09:05' }).click();
  const dialog = page.getByTestId('restore-dialog');
  await expect(dialog).toContainText('3 events, 1 calendar · 1 Dec 2026 to 20 Dec 2026');
  await dialog.getByRole('button', { name: 'Restore' }).click();
  await expect(page.getByText('Calendar restored')).toBeVisible();
  const calls = await hostCalls(page);
  expect(calls.find((c) => c.cmd === 'tokizora_backup_read')?.args).toEqual({ name: 'Tokizora 2026-12-07 0905.json' });
  expect(calls.find((c) => c.cmd === 'tokizora_restore_backup')?.args).toMatchObject({ text: 'copy:Tokizora 2026-12-07 0905.json' });
  // Never seeds the demo over a database that exists.
  expect(calls.some((c) => c.cmd === 'tokizora_reset_engine')).toBe(false);
});

test('a folder that failed shows what to do, in coral, and an old reminder state never shows a note', async ({ page }) => {
  await installDesktopHost(page, {
    backup: { folder: '/Volumes/Gone/Tokizora', lastCopyMs: null, lastError: 'Couldn’t save to “Tokizora”. Check that the folder is still there, or choose another. A copy is still kept on this Mac.' },
  });
  await openApp(page, { storage: { [REMINDER_KEY]: JSON.stringify({ firstUseMs: NOW.getTime() - 90 * 86_400_000 }) } });
  await expect(page.getByTestId('backup-reminder')).toHaveCount(0);
  await topbarAction(page, 'Open settings');
  const error = page.getByTestId('backup-error');
  await expect(error).toContainText('Check that the folder is still there');
  await expect(page.getByTestId('backup-last-copy')).toHaveCount(0);
  await page.getByTestId('backup-restore').click();
  await expect(page.getByText('No daily copies yet.')).toBeVisible();
  await expect(page.getByTestId('backup-choose-file')).toBeVisible();
});

test('nothing chosen reads Not set, and Bring back shows the kept calendar', async ({ page }) => {
  await installDesktopHost(page, { replaced: { text: 'kept', createdMs: NOW.getTime() } });
  await openApp(page);
  await topbarAction(page, 'Open settings');
  await expect(page.getByTestId('backup-folder')).toHaveText('Not set');
  await expect(page.getByTestId('backup-stop-folder')).toHaveCount(0);
  await expect(page.getByTestId('backup-before-restore')).toContainText('Before the last restore · 8 Dec 2026, 17:00');
});
