import { expect, test, type Locator, type Page } from '@playwright/test';
import { fixedEvent, openApp, topbarAction } from './fixtures';

// 1 hour on the 8th, 4 hours on the 9th, 7 hours on the 10th: levels 1, 2 and 3.
const items = [
  fixedEvent('a', 'Dentist', '2026-12-08T18:00:00Z', '2026-12-08T19:00:00Z'),
  fixedEvent('b', 'Workshop', '2026-12-09T09:00:00Z', '2026-12-09T13:00:00Z'),
  fixedEvent('c', 'Offsite', '2026-12-10T08:00:00Z', '2026-12-10T15:00:00Z'),
];

const day = (page: Page, date: string, suffix = ''): Locator =>
  page.getByRole('button', { name: `Open day view for ${date}${suffix}`, exact: true });

/** The alpha of the cell behind a day number. */
const shade = (cell: Locator): Promise<number> =>
  cell.evaluate((el) => {
    const color = getComputedStyle(el.parentElement!.parentElement!).backgroundColor;
    return Number(/rgba\(.*,\s*([\d.]+)\)$/.exec(color)?.[1] ?? 0);
  });

test('Busier days are tinted and spoken, and the switch in Settings turns the tint off', async ({ page }) => {
  await openApp(page, { snapshot: { items }, preferences: { viewMode: 'month', tbdDrawerOpen: false } });
  await expect(day(page, '2026-12-09', ', busy')).toBeVisible();
  await expect(day(page, '2026-12-10', ', very busy')).toBeVisible();
  await expect(day(page, '2026-12-11')).toBeVisible();

  const [level1, level2, level3, open] = await Promise.all([
    shade(day(page, '2026-12-08')),
    shade(day(page, '2026-12-09', ', busy')),
    shade(day(page, '2026-12-10', ', very busy')),
    shade(day(page, '2026-12-11')),
  ]);
  expect(open).toBe(0);
  expect(level1).toBeGreaterThan(open);
  expect(level2).toBeGreaterThan(level1);
  expect(level3).toBeGreaterThan(level2);

  await topbarAction(page, 'Open settings');
  const toggle = page.getByTestId('switch-busyShading');
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await page.getByRole('button', { name: /^Close Settings/ }).click();
  expect(await shade(day(page, '2026-12-10', ', very busy'))).toBe(0);

  await page.reload();
  await expect(day(page, '2026-12-10', ', very busy')).toBeVisible();
  expect(await shade(day(page, '2026-12-10', ', very busy'))).toBe(0);
});
