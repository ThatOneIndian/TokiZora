import { expect, test } from '@playwright/test';
import { openApp } from './fixtures';

const task = (id: string, title: string, bucket?: { span: string; from: string }) => ({
  id, kind: 'task', title, timeMode: { kind: 'unscheduled' }, syncState: 'clean', ...(bucket ? { bucket } : {}),
});
const snapshot = {
  version: 1,
  items: [
    task('rent', 'Pay rent', { span: 'month', from: '2026-12-01' }),
    task('plan', 'Plan trip', { span: 'week', from: '2026-12-08' }),
    task('hotel', 'Book hotel', { span: 'week', from: '2026-12-21' }),
    task('photos', 'Sort photos'),
  ],
};

test('the drawer has this week, this month, later and someday, each folding', async ({ page }) => {
  await openApp(page, { snapshot, preferences: { tbdDrawerOpen: true } });
  await expect(page.getByRole('button', { name: 'This week, 1' })).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('button', { name: 'This month, 1' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Someday, 1' })).toBeVisible();
  // Later starts folded; its item shows once opened.
  await expect(page.getByRole('button', { name: 'Later, 1' })).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByText('Book hotel', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Later, 1' }).click();
  await expect(page.getByText('Book hotel', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'This week, 1' }).click();
  await expect(page.getByText('Plan trip', { exact: true })).toHaveCount(0);
});

test('Move to… puts an item in another place, and an empty place says so quietly', async ({ page }) => {
  await openApp(page, { snapshot, preferences: { tbdDrawerOpen: true } });
  await page.getByTestId('bucket-thisWeek').getByTestId('move-to-plan').click();
  await expect(page.getByRole('button', { name: 'Move Plan trip to this week' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Move Plan trip to someday' }).click();
  await expect(page.getByText('Nothing for this week.')).toBeVisible();
  await expect(page.getByTestId('bucket-someday').getByText('Plan trip', { exact: true })).toBeVisible();
});

test('the plus of a place starts a task that is already in it', async ({ page }) => {
  await openApp(page, { snapshot, preferences: { tbdDrawerOpen: true } });
  await page.getByTestId('add-to-thisMonth').click();
  await expect(page.getByRole('button', { name: 'For: This month' })).toHaveAttribute('aria-selected', 'true');
  await page.getByPlaceholder(/title/i).first().fill('Renew passport');
  await page.getByRole('button', { name: 'Create Item', exact: true }).click();
  await expect(page.getByTestId('bucket-thisMonth').getByText('Renew passport', { exact: true })).toBeVisible();
});

test('Quick Add names the week it will go to', async ({ page }) => {
  await openApp(page, { preferences: { tbdDrawerOpen: false } });
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByPlaceholder('Dentist Thu 2pm 1h +25m drive floating').fill('Call mum this week');
  await expect(page.getByText('THIS WEEK', { exact: true })).toBeVisible();
  await expect(page.getByText('UNSCHEDULED', { exact: true })).toHaveCount(0);
});
