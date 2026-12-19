import { expect, test, type Page } from '@playwright/test';
import { fixedEvent, openApp, openCard, SNAPSHOT_KEY, TODAY } from './fixtures';

// Deleting and nudging one day of a repeating event goes through the core (`removeItem`,
// `nudgeItem`), which keeps that day as an exception of the series.

// These assert times as HH:MM, so they run on a 24-hour, Monday-first device.
test.use({ locale: 'en-GB' });

const standup = fixedEvent('s', 'Standup', '2026-12-07T14:00:00Z', '2026-12-07T15:00:00Z', {
  rrule: 'FREQ=DAILY',
  originTz: 'UTC',
});
const grid = (page: Page, day: string) => page.locator(`[data-day="${day}"]`).first();
const standupOn = (page: Page, day: string) => grid(page, day).getByRole('button', { name: /^Standup/ });
const stored = (page: Page) =>
  page.evaluate((k) => (JSON.parse(localStorage.getItem(k)!) as { items: Record<string, unknown>[] }).items, SNAPSHOT_KEY);

async function open(page: Page) {
  await openApp(page, { snapshot: { version: 1, items: [standup] }, preferences: { tbdDrawerOpen: false } });
  await expect(standupOn(page, TODAY)).toBeVisible();
}

test('deleting only one day of a repeating event leaves the others, and Undo brings it back', async ({ page }) => {
  await open(page);
  await standupOn(page, TODAY).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByTestId('scope-dialog').getByRole('button', { name: 'Only this one' }).click();

  await expect(standupOn(page, TODAY)).toHaveCount(0);
  await expect(standupOn(page, '2026-12-07')).toBeVisible();
  await expect(standupOn(page, '2026-12-09')).toBeVisible();
  await expect
    .poll(async () => (await stored(page)).filter((i) => i.recurrenceMasterId === 's'))
    .toEqual([expect.objectContaining({ isCancelled: true, rrule: null })]);

  await page.keyboard.press('ControlOrMeta+z');
  await expect(standupOn(page, TODAY)).toBeVisible();
});

test('a nudged day moves alone, and deleting it afterwards does not bring the old time back', async ({ page, isMobile }) => {
  test.skip(isMobile, 'the ±15 min buttons show on mouse hover');
  await open(page);
  const today = standupOn(page, TODAY);
  await today.hover();
  // Clicked in the page rather than with the mouse: moving the mouse onto the buttons ends the
  // card's hover and hides them (see ROADMAP.md, "±15 min buttons").
  await today.getByRole('button', { name: 'Nudge 15 minutes later' }).evaluate((el) => (el as HTMLElement).click());
  await expect(grid(page, TODAY).getByRole('button', { name: /^Standup 14:15 to 15:15/ })).toBeVisible();
  await expect(grid(page, '2026-12-09').getByRole('button', { name: /^Standup 14:00 to 15:00/ })).toBeVisible();

  await openCard(page, /^Standup 14:15/);
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByTestId('scope-dialog').getByRole('button', { name: 'Only this one' }).click();
  await expect(standupOn(page, TODAY)).toHaveCount(0);
  const exceptions = (await stored(page)).filter((i) => i.recurrenceMasterId === 's');
  expect(exceptions).toHaveLength(1);
  expect(exceptions[0]).toMatchObject({ isCancelled: true });
});
