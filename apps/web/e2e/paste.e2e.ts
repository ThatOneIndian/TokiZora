import { expect, test } from '@playwright/test';
import { fixedEvent, openApp, topbarAction } from './fixtures';

const museum = {
  version: 1,
  items: [fixedEvent('museum', 'Museum', '2026-12-08T10:00:00Z', '2026-12-08T12:00:00Z')],
};

test('Duplicate to… puts a copy on another day at its own time, opens nothing, and Undo removes it', async ({ page }) => {
  await openApp(page, { snapshot: museum, preferences: { tbdDrawerOpen: false } });
  await page.getByRole('button', { name: /^Museum/ }).click();
  await page.getByTestId('inspector-duplicate-to').click();
  await page.getByTestId('duplicate-to-date').fill('2026-12-10');
  await page.getByTestId('duplicate-to-confirm').click();
  await expect(page.getByText('Duplicated to 10 Dec', { exact: true })).toBeVisible();
  await expect(page.getByTestId('duplicate-to-dialog')).toHaveCount(0);
  await expect(page.getByText('New Calendar Item')).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo last action' }).click();
  await expect(page.getByText('Duplicated to 10 Dec', { exact: true })).toHaveCount(0);
});

test('Cmd/Ctrl C on a card and V on a slot copy it there, at the slot time', async ({ page }) => {
  await openApp(page, { snapshot: museum, preferences: { tbdDrawerOpen: false } });
  await page.getByRole('button', { name: /^Museum/ }).focus();
  await page.keyboard.press('ControlOrMeta+c');
  await expect(page.getByText('Copied', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /^Create item on 2026-12-11 at / }).nth(15).focus();
  await page.keyboard.press('ControlOrMeta+v');
  await expect(page.getByText('Duplicated to 11 Dec', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Museum/ })).toHaveCount(2);
});

test('the template editor has Ring like an alarm for timed templates', async ({ page }) => {
  const gym = { id: 'a', name: 'Gym', title: 'Gym session', kind: 'event', time: 'fixed', durationMin: 90 };
  await openApp(page, { snapshot: { version: 1, items: [], templates: [gym] } });
  await topbarAction(page, 'Open settings');
  await page.getByTestId('template-row-a').click();
  await page.getByTestId('template-edit-urgent').click();
  await page.getByTestId('template-save').click();
  await page.getByTestId('template-row-a').click();
  await expect(page.getByTestId('template-edit-urgent')).toHaveAttribute('aria-checked', 'true');
});
