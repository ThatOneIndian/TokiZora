import { expect, test } from '@playwright/test';
import { fixedEvent, openApp } from './fixtures';

test('Duplicate opens a copy as a new item and leaves the first one alone', async ({ page }) => {
  await openApp(page, {
    snapshot: { version: 1, items: [fixedEvent('museum', 'Museum', '2026-12-08T10:00:00Z', '2026-12-08T12:00:00Z')] },
    preferences: { tbdDrawerOpen: false },
  });
  const cards = page.getByText('Museum', { exact: true });
  await cards.first().click();
  await page.getByTestId('inspector-duplicate').click();
  await expect(page.getByText('New Calendar Item')).toBeVisible();
  const title = page.getByPlaceholder(/title/i).first();
  await expect(title).toHaveValue('Museum');
  await title.fill('Museum, second visit');
  await page.getByRole('button', { name: 'Create Item', exact: true }).click();
  await expect(page.getByText('Museum, second visit', { exact: true }).first()).toBeVisible();
  await expect(cards.first()).toBeVisible();
});
