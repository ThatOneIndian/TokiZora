import { expect, test, type Page } from '@playwright/test';
import { hostCalls, installDesktopHost } from './desktopHost';
import { fixedEvent, openApp, PREFERENCES_KEY, SNAPSHOT_KEY, TODAY } from './fixtures';

const SEEN_KEY = 'tokizora.v1.setupSeen';
const sheet = (page: Page) => page.getByTestId('setup-sheet');
const savedTheme = (page: Page) =>
  page.evaluate((k) => (JSON.parse(localStorage.getItem(k) ?? '{}') as { theme?: string }).theme, PREFERENCES_KEY);
const header = (page: Page) => page.getByText(/^(MON|TUE|WED|THU|FRI|SAT|SUN)$/).allTextContents();

test('a brand-new calendar offers setup once; Skip keeps everything as it was and it never returns', async ({ page }) => {
  await openApp(page, { setup: true, preferences: { tbdDrawerOpen: false, theme: 'asazora' } });
  await expect(sheet(page)).toBeVisible();
  await expect(page.getByTestId('setup-theme-asazora')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('Make it yours')).toBeVisible();
  await expect(page.getByText('You can change all of this later in Settings.')).toBeVisible();
  // The reminder and the other sheets wait: nothing else is on screen.
  await expect(page.getByTestId('backup-reminder')).toHaveCount(0);

  // A theme is shown at once; Skip puts the old one back.
  await page.getByTestId('setup-theme-yozora').click();
  await expect.poll(() => savedTheme(page)).toBe('yozora');
  await page.getByTestId('setup-skip').click();
  await expect(sheet(page)).toBeHidden();
  await expect.poll(() => savedTheme(page)).toBe('asazora');
  expect(await page.evaluate((k) => localStorage.getItem(k), SEEN_KEY)).toBe('1');
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
  // A new calendar starts empty: no sample events.
  const saved = await page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? '{}') as { items?: unknown[] }, SNAPSHOT_KEY);
  expect(saved.items ?? []).toEqual([]);

  await page.reload();
  await expect(page.getByRole('button', { name: 'Quick Add' })).toBeVisible();
  await expect(sheet(page)).toHaveCount(0);
});

test('Escape counts as Skip', async ({ page }) => {
  await openApp(page, { setup: true, preferences: { tbdDrawerOpen: false } });
  await expect(sheet(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet(page)).toBeHidden();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Quick Add' })).toBeVisible();
  await expect(sheet(page)).toHaveCount(0);
});

test('Done keeps the choices as the starting point: they survive a reload and Undo has nothing to take back', async ({ page }) => {
  await openApp(page, { setup: true, preferences: { tbdDrawerOpen: false, theme: 'yozora' } });
  await page.getByTestId('setup-theme-asazora').click();
  await page.getByTestId('setup-week-monday').click();
  await page.getByTestId('setup-holidays-jp').click();
  await page.getByTestId('setup-holidays-us').click();
  await page.getByTestId('setup-holidays-us').click();
  await page.getByTestId('setup-done').click();
  await expect(sheet(page)).toBeHidden();

  expect((await header(page))[0]).toBe('MON');
  expect(await savedTheme(page)).toBe('asazora');
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
  // No toast says "changed" about what was just picked.
  await expect(page.getByText(/Change sync/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Undo ⌘Z/ })).toHaveCount(0);

  await page.reload();
  await expect(page.getByRole('button', { name: 'Quick Add' })).toBeVisible();
  await expect(sheet(page)).toHaveCount(0);
  expect((await header(page))[0]).toBe('MON');
  expect(await savedTheme(page)).toBe('asazora');
  await page.keyboard.press('ControlOrMeta+z');
  expect((await header(page))[0]).toBe('MON');
  await page.getByRole('button', { name: 'Open calendars and layers' }).or(page.getByTestId('topbar-more')).first().click();
  if (!(await page.getByTestId('calendars-sheet').isVisible().catch(() => false))) {
    await page.getByTestId('topbar-more-menu').getByRole('button', { name: /calendars/i }).first().click();
  }
  await expect(page.getByTestId('holidays-jp')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('holidays-us')).toHaveAttribute('aria-checked', 'false');
});

test('Done with every default stores nothing at all', async ({ page }) => {
  await openApp(page, { setup: true, preferences: { tbdDrawerOpen: false } });
  const before = await page.evaluate((k) => localStorage.getItem(k), SNAPSHOT_KEY);
  await page.getByTestId('setup-done').click();
  await expect(sheet(page)).toBeHidden();
  expect(await page.evaluate((k) => localStorage.getItem(k), SNAPSHOT_KEY)).toBe(before);
});

test('saved data, or a calendar that had to be recovered, never shows setup', async ({ page, browser }) => {
  await openApp(page, {
    setup: true,
    snapshot: { version: 1, items: [fixedEvent('a', 'Workshop', `${TODAY}T14:30:00Z`, `${TODAY}T15:30:00Z`)] },
  });
  await expect(page.getByRole('button', { name: /^Workshop/ })).toBeVisible();
  await expect(sheet(page)).toHaveCount(0);

  const damaged = await browser.newPage();
  await openApp(damaged, { setup: true, snapshot: '{ this is not a calendar' });
  await expect(damaged.getByRole('button', { name: 'Quick Add' })).toBeVisible();
  await expect(damaged.getByTestId('setup-sheet')).toHaveCount(0);
  await damaged.close();
});

test('a narrow phone scrolls the choices and keeps Done and Skip within reach', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 560 });
  await openApp(page, { setup: true, preferences: { tbdDrawerOpen: false } });
  await expect(sheet(page)).toBeVisible();
  const done = page.getByTestId('setup-done');
  const box = await done.boundingBox();
  expect(box && box.y + box.height <= 560 && box.x >= 0 && box.x + box.width <= 375).toBe(true);
  await page.getByTestId('setup-holidays-us').scrollIntoViewIfNeeded();
  await page.getByTestId('setup-holidays-us').click();
  await done.click();
  await expect(sheet(page)).toBeHidden();
});

test.describe('in the Mac app', () => {
  test('a new database offers alerts, asks the system only on Done, and a refusal leaves them off quietly', async ({ page }) => {
    await installDesktopHost(page, { newDatabase: true, alertsRefused: true });
    await openApp(page, { setup: true });
    await expect(sheet(page)).toBeVisible();
    await page.getByTestId('setup-alerts').click();
    expect((await hostCalls(page)).some((c) => c.cmd === 'tokizora_update_desktop_settings')).toBe(false);
    await page.getByTestId('setup-done').click();
    await expect(sheet(page)).toBeHidden();
    await expect.poll(async () => (await hostCalls(page)).filter((c) => c.cmd === 'tokizora_update_desktop_settings').length).toBe(1);
    // Nothing alarming on screen, and the calendar still works.
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Quick Add' })).toBeVisible();
  });

  test('Skip never asks the system, and choices are one command then a reload from the snapshot', async ({ page }) => {
    await installDesktopHost(page, { newDatabase: true });
    await openApp(page, { setup: true });
    await page.getByTestId('setup-alerts').click();
    await page.getByTestId('setup-week-saturday').click();
    await page.getByTestId('setup-skip').click();
    await expect(sheet(page)).toBeHidden();
    const calls = (await hostCalls(page)).map((c) => c.cmd);
    expect(calls).not.toContain('tokizora_update_desktop_settings');
    expect(calls).not.toContain('tokizora_apply_command');

    const second = await page.context().newPage();
    await installDesktopHost(second, { newDatabase: true });
    await openApp(second, { setup: true });
    await second.getByTestId('setup-week-saturday').click();
    await second.getByTestId('setup-holidays-jp').click();
    await second.getByTestId('setup-done').click();
    await expect(second.getByTestId('setup-sheet')).toBeHidden();
    const done = (await hostCalls(second)).map((c) => c.cmd);
    expect(done.filter((c) => c === 'tokizora_apply_command')).toHaveLength(1);
    expect(done.indexOf('tokizora_load_snapshot')).toBeGreaterThan(done.indexOf('tokizora_apply_command'));
  });

  test('an existing database never shows setup, even without the seen mark', async ({ page }) => {
    await installDesktopHost(page, { newDatabase: false });
    await openApp(page, { setup: true });
    await expect(page.getByRole('button', { name: 'Quick Add' })).toBeVisible();
    await expect(sheet(page)).toHaveCount(0);
  });
});
