import { expect, test, type Page } from '@playwright/test';
import { openApp, topbarAction } from './fixtures';

test.use({ locale: 'en-GB' });

async function chooseCity(page: Page, search: string, id: string): Promise<void> {
  await topbarAction(page, 'Open settings');
  const section = page.getByTestId('settings-sky');
  await expect(section.getByTestId('sky-city')).toHaveText('Off');
  await expect(section).toContainText('Nothing is looked up online.');
  await section.getByTestId('sky-change').click();
  await section.getByTestId('sky-search').fill(search);
  await section.getByTestId(`sky-city-${id}`).click();
  await page.getByRole('button', { name: /^Close Settings/ }).click();
}

test('A chosen city draws the moon and the sun in the Day header, and Off takes them away', async ({ page }) => {
  await openApp(page, { preferences: { viewMode: 'day', tbdDrawerOpen: false } });
  await expect(page.getByRole('button', { name: /% lit/ })).toHaveCount(0);

  await chooseCity(page, 'tókyo', 'tokyo');
  const sky = page.getByRole('button', { name: /^[A-Za-z ]+, \d+% lit\. Sunrise \d+:\d\d, sunset \d+:\d\d\., more about the sky$/ });
  await expect(sky).toBeVisible();
  await expect(sky).toContainText('↑');
  await expect(sky).toContainText('↓');

  // It sits beside the date, not over it.
  const date = await page.getByRole('button', { name: 'Select 2026-12-08' }).locator('xpath=.//*[normalize-space(text())="8"]').first().boundingBox();
  const line = (await sky.boundingBox())!;
  expect(line.x).toBeGreaterThan(date!.x + date!.width);
  const view = page.viewportSize()!;
  expect(line.x + line.width).toBeLessThanOrEqual(view.width);

  await topbarAction(page, 'Open settings');
  await expect(page.getByTestId('sky-city')).toHaveText('Tokyo, Japan');
  await page.getByTestId('sky-change').click();
  await page.getByTestId('sky-off').click();
  await expect(page.getByTestId('sky-city')).toHaveText('Off');
  await page.getByRole('button', { name: /^Close Settings/ }).click();
  await expect(sky).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Quick Add' })).toBeVisible();
  await expect(sky).toHaveCount(0);
});

test('Month marks the principal phases once each, and says them aloud', async ({ page }) => {
  await openApp(page, { preferences: { viewMode: 'month', tbdDrawerOpen: false } });
  await chooseCity(page, 'osaka', 'osaka');
  await expect(page.getByRole('button', { name: 'Open day view for 2026-12-09, New moon' })).toBeVisible();
  // First quarter on the 17th, full on the 24th, last quarter on the 1st and the 31st (Osaka's days).
  await expect(page.getByRole('button', { name: 'Open day view for 2026-12-17, First quarter' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open day view for 2026-12-24, Full moon' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Open day view for 2026-12-\d\d, Last quarter$/ })).toHaveCount(2);
  await expect(page.getByRole('button', { name: /^Open day view for 2026-12-10/ })).toHaveAttribute('aria-label', 'Open day view for 2026-12-10');
});

test.describe('with AM and PM', () => {
  test.use({ locale: 'en-US' });
  test('the times still sit beside the date', async ({ page }) => {
    await openApp(page, { preferences: { viewMode: 'day', tbdDrawerOpen: false } });
    await chooseCity(page, 'tokyo', 'tokyo');
    const sky = page.getByRole('button', { name: /sunset \d+:\d\d\sPM\., more about the sky$/ });
    const date = await page.getByRole('button', { name: 'Select 2026-12-08' }).getByText('8', { exact: true }).boundingBox();
    const line = (await sky.boundingBox())!;
    expect(line.x).toBeGreaterThan(date!.x + date!.width);
  });
});
