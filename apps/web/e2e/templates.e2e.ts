import { expect, test } from '@playwright/test';
import { installDesktopHost } from './desktopHost';
import { fixedEvent, openApp, topbarAction } from './fixtures';

const GYM = fixedEvent('gym', 'Gym', '2026-12-08T18:00:00Z', '2026-12-08T19:30:00Z', { buffers: { prepMin: 0, travelMin: 10, recoveryMin: 0 } });

async function saveTemplate(page: import('@playwright/test').Page, name?: string): Promise<void> {
  await page.getByTestId('inspector-save-template').click();
  const field = page.getByTestId('template-name');
  if (name !== undefined) {
    await field.fill(name);
  }
  await field.press('Enter');
}

test('Save as template suggests the title, Enter saves it, Quick Add offers it as a chip', async ({ page }) => {
  await openApp(page, { snapshot: { version: 1, items: [GYM] }, preferences: { tbdDrawerOpen: false } });
  await page.getByText('Gym', { exact: true }).first().click();
  await page.getByTestId('inspector-save-template').click();
  const field = page.getByTestId('template-name');
  await expect(field).toHaveValue('Gym');
  await expect(page.getByTestId('template-replaces')).not.toContainText('Replaces');
  await field.press('Enter');
  await expect(page.getByText('Saved template “Gym”')).toBeVisible();

  // The same name again says it replaces the first one.
  await page.getByTestId('inspector-save-template').click();
  await expect(page.getByTestId('template-replaces')).toHaveText('Replaces the template “Gym”.');
  await page.getByTestId('template-dialog').getByRole('button', { name: 'Cancel' }).click();
  await page.getByTestId('inspector-cancel').click();

  await page.keyboard.press('ControlOrMeta+k');
  const input = page.getByPlaceholder('Dentist Thu 2pm 1h +25m drive floating');
  await page.getByRole('button', { name: 'Use template Gym' }).click();
  await expect(input).toHaveValue('/Gym ');
  await expect(input).toBeFocused();
  expect(await input.evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd])).toEqual([5, 5]);
  await input.pressSequentially('tomorrow 7pm');
  await expect(page.getByText('TEMPLATE', { exact: true })).toBeVisible();
  await expect(page.getByTestId('template-chips')).toHaveCount(0);
  await input.press('Enter');
  await expect(page.getByText('Gym', { exact: true }).first()).toBeVisible();
});

test('chips narrow by what follows the slash and are reached with the arrow keys', async ({ page }) => {
  const pick = (id: string, name: string) => ({ id, name, title: name, kind: 'event', time: 'fixed', durationMin: 60 });
  await openApp(page, {
    snapshot: { version: 1, items: [], templates: [pick('a', 'Gym'), pick('c', 'Tea break'), pick('b', 'Team sync')] },
    preferences: { tbdDrawerOpen: false },
  });
  await page.keyboard.press('ControlOrMeta+k');
  const input = page.getByPlaceholder('Dentist Thu 2pm 1h +25m drive floating');
  await expect(page.getByTestId('template-chips').getByRole('button')).toHaveCount(3);
  await input.fill('/tea');
  await expect(page.getByTestId('template-chips').getByRole('button')).toHaveCount(2);
  await input.fill('/team s');
  await expect(page.getByTestId('template-chips').getByRole('button')).toHaveCount(1);
  await input.fill('Dentist');
  await expect(page.getByTestId('template-chips')).toHaveCount(0);

  await input.fill('/');
  await input.press('ArrowDown');
  await expect(page.getByRole('button', { name: 'Use template Gym' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Use template Tea break' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(input).toHaveValue('/Tea-break ');
  await expect(page.getByText('TEMPLATE', { exact: true })).toBeVisible();
});

test('Settings lists templates, edits one, refuses a taken name in words, and delete can be undone', async ({ page }) => {
  const pick = (id: string, name: string) => ({ id, name, title: `${name} session`, kind: 'event', time: 'fixed', durationMin: 90 });
  await openApp(page, { snapshot: { version: 1, items: [], templates: [pick('a', 'Gym'), pick('b', 'Yoga')] } });
  await topbarAction(page, 'Open settings');
  await expect(page.getByTestId('template-row-a')).toContainText('Gym session · 1h 30m');

  await page.getByTestId('template-row-b').click();
  await page.getByTestId('template-edit-name').fill('gym');
  await page.getByTestId('template-save').click();
  await expect(page.getByText('Another template is already called “Gym”.')).toBeVisible();
  await page.getByTestId('template-edit-name').fill('Yoga flow');
  await page.getByTestId('template-edit-length').fill('45');
  await page.getByTestId('template-save').click();
  await expect(page.getByTestId('template-editor')).toHaveCount(0);
  await expect(page.getByTestId('template-row-b')).toContainText('Yoga flow');
  await expect(page.getByTestId('template-row-b')).toContainText('45m');

  await page.getByTestId('template-row-a').click();
  await page.getByTestId('template-delete').click();
  await expect(page.getByTestId('template-row-a')).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo last action' }).last().click();
  await expect(page.getByTestId('template-row-a')).toBeVisible();
});

test('Settings says where templates come from when there are none', async ({ page }) => {
  await openApp(page);
  await topbarAction(page, 'Open settings');
  await expect(page.getByText('Templates you save from an event appear here.')).toBeVisible();
});

test('the Mac quick panel offers the same chips and fills its field', async ({ page }) => {
  await installDesktopHost(page, { panel: true, templates: [{ id: 'a', name: 'Gym', title: 'Gym', kind: 'event' }] });
  await page.goto('/');
  const field = page.getByTestId('panel-quick-add');
  await page.getByRole('button', { name: 'Use template Gym' }).click();
  await expect(field).toHaveValue('/Gym ');
  await expect(field).toBeFocused();
  await field.fill('Dentist');
  await expect(page.getByTestId('template-chips')).toHaveCount(0);
});
