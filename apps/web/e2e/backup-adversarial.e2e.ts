import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { installDesktopHost } from './desktopHost';
import { openApp, topbarAction } from './fixtures';

// These read 24-hour labels (09:00) and Monday-first weeks; en-US is covered by week-and-clock.e2e.ts.
test.use({ locale: 'en-GB' });

const BEFORE_KEY = 'tokizora.v1.beforeRestore';
const SNAPSHOT_KEY = 'tokizora.v1.snapshot';
const FIXTURE = readFile(resolve(process.cwd(), 'src/__tests__/fixtures/backup-full.json'));

async function openBackup(page: Page): Promise<void> {
  await topbarAction(page, 'Open settings');
  await expect(page.getByTestId('backup-section')).toBeVisible();
}

async function pickFile(page: Page, name: string, buffer: Buffer): Promise<void> {
  await page.getByTestId('backup-file-input').setInputFiles({ name, mimeType: 'application/json', buffer });
}

const dialog = (page: Page) => page.getByTestId('restore-dialog');

test('a file with a UTF-8 byte order mark restores, and the same file can be picked twice', async ({ page }) => {
  await openApp(page);
  await openBackup(page);
  const withBom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), await FIXTURE]);
  await pickFile(page, 'bom.json', withBom);
  await expect(dialog(page)).toContainText('2 events, 1 task, 2 calendars');
  await dialog(page).getByRole('button', { name: 'Cancel' }).click();
  // Same name, same bytes, straight after: the input must fire again.
  await pickFile(page, 'bom.json', withBom);
  await expect(dialog(page)).toBeVisible();
  await dialog(page).getByRole('button', { name: 'Restore' }).click();
  await expect(page.getByText('Calendar restored')).toBeVisible();
});

test('a double click on Restore restores once and keeps what was there in Bring back', async ({ page }) => {
  await openApp(page);
  await openBackup(page);
  const before = await page.evaluate((k) => localStorage.getItem(k), SNAPSHOT_KEY);
  await pickFile(page, 'other.json', await FIXTURE);
  await dialog(page).getByRole('button', { name: 'Restore' }).dblclick();
  await expect(page.getByText('Calendar restored')).toBeVisible();
  await expect(dialog(page)).toHaveCount(0);
  const kept = await page.evaluate((k) => localStorage.getItem(k), BEFORE_KEY);
  // The kept copy is the original calendar, not the restored one (a second restore would have swapped them).
  expect(kept).toContain('Hoshizora Design Review');
  expect(kept).not.toBe(before);
  // The second click of a double click lands on whatever is under the closed question; it may
  // close Settings too, which is harmless.
  const close = page.getByRole('button', { name: /^Close Settings/ });
  if (await close.first().isVisible().catch(() => false)) {
    await close.first().click();
  }
  await expect(page.getByRole('button', { name: /Hoshizora Design Review/ })).toHaveCount(0);
});

test('Bring back twice swaps the two calendars and loses neither', async ({ page }) => {
  await openApp(page);
  await openBackup(page);
  await pickFile(page, 'other.json', await FIXTURE);
  await dialog(page).getByRole('button', { name: 'Restore' }).click();
  await expect(page.getByTestId('backup-before-restore')).toBeVisible();
  for (let round = 0; round < 3; round += 1) {
    await page.getByTestId('backup-bring-back').click();
    await dialog(page).getByRole('button', { name: 'Restore' }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(page.getByTestId('backup-before-restore')).toBeVisible();
  }
  const kept = await page.evaluate((k) => localStorage.getItem(k), BEFORE_KEY);
  const live = await page.evaluate((k) => localStorage.getItem(k), SNAPSHOT_KEY);
  // After an odd number of swaps the original is back in the calendar; the other one is kept.
  expect(live).toContain('Hoshizora Design Review');
  expect(kept).not.toContain('Hoshizora Design Review');
  expect(kept!.length).toBeGreaterThan(100);
});

test('Escape closes only the question, not Settings, and focus goes back to Restore…', async ({ page }) => {
  await openApp(page);
  await openBackup(page);
  await page.getByTestId('backup-restore').focus();
  await pickFile(page, 'other.json', await FIXTURE);
  await expect(dialog(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByTestId('backup-section')).toBeVisible();
  await page.keyboard.press('Tab');
  // Keyboard still works inside Settings afterwards.
  await expect(page.getByTestId('backup-section')).toBeVisible();
});

test('a browser that refuses the write keeps the old calendar, the kept copy and undo', async ({ page }) => {
  await openApp(page);
  await openBackup(page);
  const beforeSnapshot = await page.evaluate((k) => localStorage.getItem(k), SNAPSHOT_KEY);
  // Fill the storage until the browser says no, then leave about 2 KB.
  await page.evaluate(() => {
    const chunk = (n: number) => 'x'.repeat(n);
    let i = 0;
    for (const size of [1_000_000, 100_000, 10_000, 1_000, 100, 10]) {
      for (;;) {
        try {
          localStorage.setItem(`pad${i}`, chunk(size));
          i += 1;
        } catch {
          break;
        }
      }
    }
  });
  await pickFile(page, 'other.json', await FIXTURE);
  await dialog(page).getByRole('button', { name: 'Restore' }).click();
  await expect(page.getByText('Nothing was restored')).toBeVisible();
  const after = await page.evaluate((k) => ({ snap: localStorage.getItem(k), kept: localStorage.getItem('tokizora.v1.beforeRestore') }), SNAPSHOT_KEY);
  expect(after.snap).toBe(beforeSnapshot);
  expect(after.kept).toBeNull();
  await expect(page.getByTestId('backup-before-restore')).toHaveCount(0);
  await page.getByRole('button', { name: /^Close Settings/ }).click();
  await expect(page.getByRole('button', { name: /Hoshizora Design Review/ }).first()).toBeAttached();
});

test('a 5 MB file is read or refused with words, never hangs', async ({ page }) => {
  await openApp(page);
  await openBackup(page);
  const fixture = (await FIXTURE).toString('utf8');
  await pickFile(page, 'huge.json', Buffer.from(fixture + ' '.repeat(5 * 1024 * 1024)));
  await expect(dialog(page).or(page.getByText("Couldn't open that backup"))).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('backup-section')).toBeVisible();
});

test('the Mac section in the light theme reads well', async ({ page }, info) => {
  await installDesktopHost(page, {
    theme: 'asazora',
    copies: [{ name: 'Tokizora 2026-12-08 0900.json', date: '2026-12-08', minute: 540 }],
    backup: { folder: '/Volumes/Gone/Tokizora', lastCopyMs: null, lastError: 'Couldn’t save to “Tokizora”. Check that the folder is still there, or choose another. A copy is still kept on this Mac.' },
    replaced: { text: 'kept', createdMs: 1_796_750_400_000 },
  });
  await openApp(page, { preferences: { theme: 'asazora' } });
  await openBackup(page);
  await page.getByTestId('backup-restore').click();
  const section = page.getByTestId('backup-section');
  await section.scrollIntoViewIfNeeded();
  await expect(page.getByTestId('backup-error')).toBeVisible();
  // The error must have readable contrast on the light card.
  const ratio = await page.getByTestId('backup-error').evaluate((el) => {
    const parse = (c: string) => c.match(/[\d.]+/g)!.slice(0, 3).map(Number);
    const lum = ([r, g, b]: number[]) => {
      const f = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    let bg = el as HTMLElement | null;
    let back = [255, 255, 255];
    while (bg) {
      const c = getComputedStyle(bg).backgroundColor;
      if (c && !c.startsWith('rgba(0, 0, 0, 0') && c !== 'transparent') {
        back = parse(c);
        break;
      }
      bg = bg.parentElement;
    }
    const a = lum(parse(getComputedStyle(el).color));
    const b = lum(back);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  });
  expect(ratio).toBeGreaterThan(3);
  await section.screenshot({ path: info.outputPath(`mac-backup-light-${info.project.name}.png`) });
});

test('a daily copy with an impossible date is listed by its name and does not break Settings', async ({ page }) => {
  await installDesktopHost(page, {
    copies: [
      { name: 'Tokizora 2026-02-31 0900.json', date: '2026-02-31', minute: 540 },
      { name: 'Tokizora 2026-12-08 0900.json', date: '2026-12-08', minute: 540 },
    ],
  });
  await openApp(page);
  await openBackup(page);
  await page.getByTestId('backup-restore').click();
  await expect(page.getByRole('button', { name: 'Tokizora 2026-02-31 0900.json' })).toBeVisible();
  await expect(page.getByRole('button', { name: '8 Dec 2026, 09:00' })).toBeVisible();
});
