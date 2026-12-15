import { expect, test } from '@playwright/test';
import { fixedEvent, openApp } from './fixtures';

test('the Tentative switch marks the card with a dashed edge and a question mark, and survives a reload', async ({ page }) => {
  await openApp(page, {
    snapshot: { version: 1, items: [fixedEvent('dinner', 'Dinner with Sam', '2026-12-08T18:00:00Z', '2026-12-08T19:30:00Z')] },
    preferences: { tbdDrawerOpen: false },
  });
  const card = page.getByRole('button', { name: /^Dinner with Sam/ });
  await expect(page.getByTestId('tentative-mark')).toHaveCount(0);
  await card.click();
  await expect(page.getByText('Holds the time, but may still change.')).toBeVisible();
  await page.getByTestId('toggle-tentative').click();
  await page.getByRole('button', { name: 'Save Changes' }).click();

  await expect(page.getByRole('button', { name: /Dinner with Sam.*, tentative$/ })).toBeVisible();
  await expect(page.getByTestId('tentative-mark')).toHaveText('?');
  expect(await page.getByRole('button', { name: /, tentative$/ }).evaluate((el) => getComputedStyle(el).borderTopStyle)).toBe('dashed');

  await page.reload();
  await expect(page.getByRole('button', { name: /Dinner with Sam.*, tentative$/ })).toBeVisible();
});

test('Quick Add keeps the word tentative and the preview says so', async ({ page }) => {
  await openApp(page, { preferences: { tbdDrawerOpen: false } });
  await page.keyboard.press('ControlOrMeta+k');
  const input = page.getByPlaceholder('Dentist Thu 2pm 1h +25m drive floating');
  await input.fill('tentative Dinner tomorrow 7pm');
  await expect(page.getByText('TENTATIVE', { exact: true })).toBeVisible();
  await input.press('Enter');
  await expect(page.getByRole('button', { name: /^Dinner .*, tentative$/ })).toBeVisible();
});

test('an unscheduled task has no Tentative switch', async ({ page }) => {
  await openApp(page, {
    snapshot: { version: 1, items: [{ id: 't', kind: 'task', title: 'Sort photos', timeMode: { kind: 'unscheduled' }, syncState: 'clean' }] },
  });
  await page.getByText('Sort photos').first().click();
  await expect(page.getByTestId('inspector-cancel')).toBeVisible();
  await expect(page.getByTestId('toggle-tentative')).toHaveCount(0);
});
