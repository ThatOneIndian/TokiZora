import { expect, test, type Browser, type Page } from '@playwright/test';
import { FakeCloud } from '../src/__tests__/fixtures/fakeCloud';
import { SYNC_PREVIEW_KEY } from '../src/cloud/offered';
import { CLOUD_PASSWORD, CLOUD_USER, installCloud } from './cloudHost';
import { NOW, fixedEvent, openApp, openCard, topbarAction } from './fixtures';

const DINNER = fixedEvent('dinner', 'Dinner', '2026-12-08T18:00:00Z', '2026-12-08T19:00:00Z');

async function openDevice(page: Page, cloud: FakeCloud, items: object[] = []): Promise<void> {
  await installCloud(page, cloud);
  await openApp(page, { snapshot: { version: 1, items }, storage: { [SYNC_PREVIEW_KEY]: '1' } });
}

async function openSettings(page: Page): Promise<void> {
  await topbarAction(page, 'Open settings');
  await expect(page.getByTestId('account-section')).toBeVisible();
}

const closeSettings = (page: Page): Promise<void> => page.getByRole('button', { name: /^Close Settings/ }).last().click();

async function signIn(page: Page): Promise<void> {
  await openSettings(page);
  await page.getByTestId('account-email').fill(CLOUD_USER.email);
  await page.getByTestId('account-password').fill(CLOUD_PASSWORD);
  await page.getByTestId('account-sign-in').click();
  await expect(page.getByTestId('account-email-shown')).toContainText(CLOUD_USER.email);
}

async function turnOn(page: Page): Promise<void> {
  await signIn(page);
  await page.getByTestId('toggle-sync').click();
  await expect(page.getByTestId('sync-line')).toContainText('Up to date');
}

async function secondDevice(browser: Browser, cloud: FakeCloud, items: object[] = []): Promise<Page> {
  const page = await (await browser.newContext({ timezoneId: 'UTC', locale: 'en-US' })).newPage();
  await openDevice(page, cloud, items);
  return page;
}

test('sync is not mentioned until it is offered', async ({ page }) => {
  await openApp(page);
  await topbarAction(page, 'Open settings');
  await expect(page.getByTestId('settings-sheet')).toBeVisible();
  await expect(page.getByTestId('account-section')).toHaveCount(0);
});

test('signing in sends nothing; turning sync on brings the calendar to a second device', async ({ page, browser }) => {
  const cloud = new FakeCloud();
  await openDevice(page, cloud, [DINNER]);
  await signIn(page);
  expect(cloud.calls).toEqual({ pull: 0, push: 0 });
  await page.getByTestId('toggle-sync').click();
  await expect(page.getByTestId('sync-line')).toContainText('Up to date');
  expect(cloud.records.get('item/dinner')?.body?.title).toBe('Dinner');

  const other = await secondDevice(browser, cloud, [fixedEvent('tea', 'Tea', '2026-12-08T15:00:00Z', '2026-12-08T16:00:00Z')]);
  await turnOn(other);
  await closeSettings(other);
  await expect(other.getByRole('button', { name: /Dinner/ }).first()).toBeVisible();
  await page.getByTestId('sync-now').click();
  await closeSettings(page);
  await expect(page.getByRole('button', { name: /Tea/ }).first()).toBeVisible();

  // Still on after a reload.
  await other.reload();
  await openSettings(other);
  await expect(other.getByTestId('toggle-sync')).toHaveAttribute('aria-checked', 'true');
  await other.context().close();
});

test('an item changed on two devices waits for a choice', async ({ page }) => {
  const cloud = new FakeCloud();
  await openDevice(page, cloud, [DINNER]);
  await turnOn(page);
  await closeSettings(page);

  cloud.offline = true;
  await openCard(page, /Dinner/);
  await page.getByPlaceholder(/title/i).first().fill('Dinner at Ueno');
  await page.getByRole('button', { name: 'Save Changes' }).click();
  const there = cloud.records.get('item/dinner');
  cloud.revision += 1;
  cloud.records.set('item/dinner', { ...there!, revision: cloud.revision, body: { ...there!.body, title: 'Dinner at home' } });
  cloud.offline = false;
  await page.clock.setFixedTime(new Date(NOW.getTime() + 10_000));
  await openSettings(page);
  await page.getByTestId('sync-now').click();

  const conflict = page.getByTestId('conflict-dinner');
  await expect(conflict).toContainText('Here: Dinner at Ueno');
  await expect(conflict).toContainText('Other device: Dinner at home');
  await closeSettings(page);
  await expect(page.getByTestId('cloud-strip')).toContainText('1 item was changed on two devices');
  await page.getByTestId('cloud-strip-review').click();
  await conflict.getByRole('button', { name: /^Keep this device/ }).click();
  await expect(conflict).toBeHidden();
  await page.clock.setFixedTime(new Date(NOW.getTime() + 20_000));
  await page.getByTestId('sync-now').click();
  await expect.poll(() => cloud.records.get('item/dinner')?.body?.title).toBe('Dinner at Ueno');
});

test('a wrong password, a new account and no connection are explained', async ({ page }) => {
  const cloud = new FakeCloud();
  await openDevice(page, cloud);
  await openSettings(page);
  await expect(page.getByTestId('account-passkey')).toBeHidden();
  await page.getByTestId('account-email').fill('new@example.com');
  await expect(page.getByTestId('account-sign-in')).toBeDisabled();
  await page.getByTestId('account-password').fill('wrong password 1');
  await page.getByTestId('account-sign-in').click();
  await expect(page.getByTestId('account-error')).toContainText('don’t match');
  await page.getByTestId('account-sign-up').click();
  await expect(page.getByTestId('account-note')).toContainText('Open the link we sent to new@example.com');
  cloud.offline = true;
  await page.getByTestId('account-sign-in').click();
  await expect(page.getByTestId('account-error')).toContainText('Check your connection');
});

test('signing out keeps the calendar, or removes it from this device', async ({ page }) => {
  const cloud = new FakeCloud();
  await openDevice(page, cloud, [DINNER]);
  await turnOn(page);
  await page.getByTestId('account-sign-out').click();
  await page.getByRole('button', { name: 'Sign out, keep the calendar here' }).click();
  await expect(page.getByTestId('account-sign-in')).toBeVisible();
  await closeSettings(page);
  await expect(page.getByRole('button', { name: /Dinner/ }).first()).toBeVisible();

  await turnOn(page);
  await page.getByTestId('account-sign-out').click();
  await page.getByRole('button', { name: 'Sign out and remove it from this device' }).click();
  await expect(page.getByTestId('account-sign-in')).toBeVisible();
  await closeSettings(page);
  await expect(page.getByRole('button', { name: /Dinner/ })).toHaveCount(0);
  expect(cloud.records.get('item/dinner')?.body?.title).toBe('Dinner');
});

test('deleting the account empties the server and leaves the calendar here', async ({ page }) => {
  const cloud = new FakeCloud();
  await openDevice(page, cloud, [DINNER]);
  await turnOn(page);
  await page.getByTestId('account-delete').click();
  await page.getByTestId('account-dialog').getByRole('button', { name: 'Delete account' }).click();
  await expect(page.getByTestId('account-sign-in')).toBeVisible();
  expect(cloud.records.size).toBe(0);
  await closeSettings(page);
  await expect(page.getByRole('button', { name: /Dinner/ }).first()).toBeVisible();
});

test('the offer to turn on sync shows once', async ({ page }) => {
  await openDevice(page, new FakeCloud());
  await signIn(page);
  await closeSettings(page);
  await page.getByTestId('cloud-strip-not-now').click();
  await expect(page.getByTestId('cloud-strip')).toBeHidden();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Quick Add' })).toBeVisible();
  await expect(page.getByTestId('cloud-strip')).toBeHidden();
});
