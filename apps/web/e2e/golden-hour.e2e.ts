import { expect, test, type Page } from '@playwright/test';
import { openApp, topbarAction } from './fixtures';

test.use({ locale: 'en-GB' });

async function settings(page: Page, act: () => Promise<void>): Promise<void> {
  await topbarAction(page, 'Open settings');
  await act();
  await page.getByRole('button', { name: /^Close Settings/ }).click();
}

test('The sky line opens a card with the moon, the sun and the light of the day', async ({ page }) => {
  await openApp(page, { preferences: { viewMode: 'day', viewTz: 'Asia/Tokyo', tbdDrawerOpen: false } });
  await settings(page, async () => {
    await page.getByTestId('sky-change').click();
    await page.getByTestId('sky-search').fill('tokyo');
    await page.getByTestId('sky-city-tokyo').click();
  });
  await page.getByRole('button', { name: /, more about the sky$/ }).click();
  const card = page.getByTestId('sky-card');
  await expect(card).toContainText('Sunrise');
  await expect(card).toContainText('Sunset');
  await expect(card).toContainText('% lit');
  await expect(card.getByText('Golden hour').first()).toBeVisible();
  await expect(card.getByText('Astronomical twilight').first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(card).toHaveCount(0);
});

test('Golden and blue hour are drawn at the edge of the hour gutter once switched on', async ({ page }) => {
  await openApp(page, { preferences: { viewMode: 'day', viewTz: 'Asia/Tokyo', tbdDrawerOpen: false } });
  await topbarAction(page, 'Open settings');
  await expect(page.getByTestId('switch-goldenHours')).toHaveCount(0);
  await page.getByTestId('sky-change').click();
  await page.getByTestId('sky-search').fill('tokyo');
  await page.getByTestId('sky-city-tokyo').click();
  await page.getByTestId('switch-goldenHours').click();
  await page.getByRole('button', { name: /^Close Settings/ }).click();
  const marks = page.locator('[data-sky-band]');
  await expect(marks).toHaveCount(6);
  await expect(page.locator('[data-sky-band="golden"]').first()).toHaveAttribute('title', /^Golden hour, \d\d:\d\d to \d\d:\d\d$/);
  await expect(page.locator('[data-sky-band="blue"]')).toHaveCount(2);
  const box = (await page.locator('[data-sky-band="golden"]').first().boundingBox())!;
  expect(box.width).toBe(3);
});
