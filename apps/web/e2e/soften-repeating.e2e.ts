import { expect, test, type Locator } from '@playwright/test';
import { fixedEvent, openApp, topbarAction } from './fixtures';

const snapshot = {
  version: 1,
  items: [
    fixedEvent('weekly', 'Weekly review', '2026-12-01T09:00:00Z', '2026-12-01T10:00:00Z', { rrule: 'FREQ=WEEKLY;BYDAY=TU' }),
    fixedEvent('once', 'Dentist', '2026-12-08T12:00:00Z', '2026-12-08T13:00:00Z'),
  ],
};

const fill = (card: Locator): Promise<number> =>
  card.evaluate((el) => Number(getComputedStyle(el).backgroundColor.match(/[\d.]+/g)![3] ?? 1));

test('Soften repeating events lightens a series and leaves one-off plans alone', async ({ page }) => {
  await openApp(page, { snapshot, preferences: { viewMode: 'day', tbdDrawerOpen: false } });
  const weekly = page.getByRole('button', { name: /^Weekly review / });
  const once = page.getByRole('button', { name: /^Dentist / });
  const [weeklyBefore, onceBefore] = [await fill(weekly), await fill(once)];
  expect(weeklyBefore).toBeCloseTo(onceBefore);

  await topbarAction(page, 'Open settings');
  await expect(page.getByText('One-off plans stand out more.')).toBeVisible();
  await page.getByTestId('switch-softenRepeating').click();
  await page.getByRole('button', { name: /^Close Settings/ }).click();

  expect(await fill(weekly)).toBeCloseTo(weeklyBefore * 0.6, 2);
  expect(await fill(once)).toBeCloseTo(onceBefore);
  await expect(weekly).toHaveCSS('border-top-style', 'solid');
  await expect(weekly.getByTestId('event-card-title')).toHaveCSS('opacity', '1');
});

test('Month pills of a series are softened too', async ({ page }) => {
  await openApp(page, { snapshot, preferences: { viewMode: 'month', tbdDrawerOpen: false, switches: { softenRepeating: true } } });
  const weekly = page.getByRole('button', { name: /Weekly review/ }).first();
  const once = page.getByRole('button', { name: /Dentist/ }).first();
  expect(await fill(weekly)).toBeCloseTo((await fill(once)) * 0.6, 2);
});
