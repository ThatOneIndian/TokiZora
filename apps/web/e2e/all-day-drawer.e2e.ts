import { expect, test } from '@playwright/test';
import { fixedEvent, openApp } from './fixtures';

const allDay = (id: string, title: string, extra: Record<string, unknown> = {}) => ({
  ...fixedEvent(id, title, '', ''),
  timeMode: { kind: 'allDay' as const, startDate: '2026-12-08', endDate: '2026-12-08' },
  ...extra,
});

const snapshot = {
  version: 1,
  items: ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo'].map((title) => allDay(title.toLowerCase(), title)),
};

test('Five all-day items show a few, then "+N more" which opens them in place and closes again', async ({ page }) => {
  await openApp(page, { snapshot, preferences: { viewMode: 'day', tbdDrawerOpen: false } });
  const limit = (page.viewportSize()?.width ?? 0) < 600 ? 2 : 3;
  const pills = page.getByRole('button', { name: /, all day$/ });
  await expect(pills).toHaveCount(limit);
  await expect(pills.first()).toContainText('Alpha');
  const more = page.getByRole('button', { name: `${5 - limit} more all-day items on Tuesday 8 December` });
  await expect(more).toHaveText(`+${5 - limit} more`);
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  const before = (await page.getByRole('button', { name: 'Create item on 2026-12-08 at 9:00 AM' }).boundingBox())!;

  await more.click();
  await expect(pills).toHaveCount(5);
  const less = page.getByRole('button', { name: 'Show fewer all-day items on Tuesday 8 December' });
  await expect(less).toHaveAttribute('aria-expanded', 'true');
  // The timeline starts lower, but the row stays within 40 percent of the window.
  const after = (await page.getByRole('button', { name: 'Create item on 2026-12-08 at 9:00 AM' }).boundingBox())!;
  expect(after.y).toBeGreaterThanOrEqual(before.y);

  // Remembered while the app is open: another view and back.
  await page.getByRole('tab', { name: 'Week view' }).click();
  await page.getByRole('tab', { name: 'Day view' }).click();
  await expect(pills).toHaveCount(5);

  await less.click();
  await expect(pills).toHaveCount(limit);
  await expect(more).toBeVisible();
});

test('A lone item over the limit is shown, never "+1 more"', async ({ page }) => {
  const limit = (page.viewportSize()?.width ?? 0) < 600 ? 2 : 3;
  const items = Array.from({ length: limit + 1 }, (_, i) => allDay(`d${i}`, `Day item ${i + 1}`));
  await openApp(page, { snapshot: { version: 1, items }, preferences: { viewMode: 'day', tbdDrawerOpen: false } });
  await expect(page.getByRole('button', { name: /, all day$/ })).toHaveCount(limit + 1);
  await expect(page.getByText(/\+\d more/)).toHaveCount(0);
});

test('An item with a conflict stays in view past the limit', async ({ page }) => {
  const limit = (page.viewportSize()?.width ?? 0) < 600 ? 2 : 3;
  const items = Array.from({ length: limit + 4 }, (_, i) => allDay(`d${i}`, `Day item ${i + 1}`, i === limit + 2 ? { syncState: 'conflict' } : {}));
  await openApp(page, { snapshot: { version: 1, items }, preferences: { viewMode: 'day', tbdDrawerOpen: false } });
  await expect(page.getByRole('button', { name: `Day item ${limit + 3}, all day` })).toBeVisible();
  await expect(page.getByRole('button', { name: /, all day$/ })).toHaveCount(limit + 1);
  await expect(page.getByRole('button', { name: '3 more all-day items on Tuesday 8 December' })).toBeVisible();
});

test('A very long row stops at about 40 percent of the height and scrolls', async ({ page }) => {
  const items = Array.from({ length: 24 }, (_, i) => allDay(`d${i}`, `Day item ${i + 1}`));
  await openApp(page, { snapshot: { version: 1, items }, preferences: { viewMode: 'day', tbdDrawerOpen: false } });
  await page.getByRole('button', { name: /more all-day items on Tuesday 8 December/ }).click();
  const row = await page.getByRole('button', { name: 'Show fewer all-day items on Tuesday 8 December' }).evaluate((button) => {
    let node: Element | null = button;
    while (node && getComputedStyle(node).overflowY !== 'auto') {
      node = node.parentElement;
    }
    return node ? { shown: node.clientHeight, whole: node.scrollHeight, window: window.innerHeight } : null;
  });
  expect(row).not.toBeNull();
  expect(row!.whole).toBeGreaterThan(row!.shown);
  expect(row!.shown).toBeLessThanOrEqual(row!.window * 0.4);
  await expect(page.getByRole('button', { name: 'Create item on 2026-12-08 at 9:00 AM' })).toBeInViewport();
});
