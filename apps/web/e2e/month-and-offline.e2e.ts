import { expect, test } from '@playwright/test';
import { fixedEvent, openApp } from './fixtures';

const items = [
  fixedEvent('a', 'Dentist', '2026-12-08T18:00:00Z', '2026-12-08T19:00:00Z'),
  fixedEvent('b', 'New Year walk', '2027-01-20T18:00:00Z', '2027-01-20T19:00:00Z'),
];

test('Month shows whole weeks of one month, moves by month and opens a day', async ({ page }) => {
  await openApp(page, { snapshot: { items }, preferences: { viewMode: 'rolling4w', tbdDrawerOpen: false } });
  await expect(page.getByRole('tab', { name: 'Month view' })).toHaveAttribute('aria-selected', 'true');
  const days = page.getByRole('button', { name: /^Open day view for/ });
  await expect(days).toHaveCount(35);
  await expect(page.getByText('Dentist')).toBeVisible();

  await page.getByRole('button', { name: 'Next period' }).click();
  await expect(page.getByText(/^Jan(uary)? 2027$/)).toBeVisible();
  await expect(page.getByText('New Year walk')).toBeVisible();

  await page.getByRole('button', { name: 'Open day view for 2027-01-20' }).click();
  await expect(page.getByRole('tab', { name: 'Day view' })).toHaveAttribute('aria-selected', 'true');
});

test('the top bar fits a small phone in two rows', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone');
  await page.setViewportSize({ width: 360, height: 740 });
  await openApp(page, { preferences: { secondaryTimeZones: ['Asia/Tokyo'], tbdDrawerOpen: false } });
  const bar = page.getByTestId('topbar');
  expect((await bar.boundingBox())!.height).toBeLessThan(100);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await page.getByRole('button', { name: 'Select primary and companion timezones' }).click();
  const menu = page.getByText('CALENDAR TIMEZONES');
  await expect(menu).toBeInViewport({ ratio: 1 });
  await page.getByRole('button', { name: 'Set Tokyo (JST) as primary calendar timezone' }).click();
  await expect(menu).toBeHidden();
});

test('opens without a connection after the first visit', async ({ page, context }) => {
  await openApp(page, { snapshot: { items } });
  await page.evaluate(() => navigator.serviceWorker.ready);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText('Dentist').first()).toBeVisible();
  const fonts = await page.evaluate(async () => {
    await document.fonts.ready;
    return document.fonts.check('16px Outfit') && document.fonts.check('16px "Cormorant Garamond"');
  });
  expect(fonts).toBe(true);
});
