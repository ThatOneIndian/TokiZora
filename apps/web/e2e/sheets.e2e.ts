import { expect, test, type Page } from '@playwright/test';
import { openApp, topbarAction } from './fixtures';

async function openSheet(page: Page, label: string, testId: string, closeName: RegExp) {
  await topbarAction(page, label);
  await expect(page.getByTestId(testId)).toBeVisible();
  await expect(page.getByRole('button', { name: closeName }).last()).toBeFocused();
}

test('Settings: "Sync local-only items" is off by default and the change survives a reload', async ({ page }) => {
  await openApp(page);
  await openSheet(page, 'Open settings', 'settings-sheet', /^Close Settings/);
  const toggle = page.getByTestId('toggle-sync-local-only');
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');

  await page.reload();
  await openSheet(page, 'Open settings', 'settings-sheet', /^Close Settings/);
  await expect(page.getByTestId('toggle-sync-local-only')).toHaveAttribute('aria-checked', 'true');
});

test('Calendars: create a "Japan Trip" shared calendar, see the invite notice, and toggle show-on-home', async ({ page }) => {
  await openApp(page);
  await openSheet(page, 'Open calendars and layers', 'calendars-sheet', /^Close Calendars/);
  await page.getByTestId('create-shared-calendar').click();
  await page.getByTestId('shared-name-input').fill('Japan Trip');
  await page.getByTestId('add-member').click();
  await page.getByTestId('member-name-0').fill('Aiko');
  await page.getByTestId('member-handle-0').fill('@aiko');
  await page.getByTestId('shared-submit').click();

  // Creating goes straight to inviting, which is honest that sync is not live yet.
  await expect(page.getByTestId('invite-view')).toBeVisible();
  await expect(page.getByTestId('invite-sync-notice')).toContainText(/coming soon/i);

  await page.getByRole('button', { name: 'Back', exact: true }).click();
  const sheet = page.getByTestId('calendars-sheet');
  const row = sheet.locator('[data-testid^="layer-row-"]', { hasText: 'Japan Trip' });
  await expect(row).toBeVisible();
  const layerId = (await row.getAttribute('data-testid'))!.replace('layer-row-', '');

  const show = page.getByTestId(`show-${layerId}`);
  await expect(show).toHaveAttribute('aria-checked', 'true');
  await show.click();
  await expect(show).toHaveAttribute('aria-checked', 'false');
  await page.reload();
  await openSheet(page, 'Open calendars and layers', 'calendars-sheet', /^Close Calendars/);
  await expect(page.getByTestId(`show-${layerId}`)).toHaveAttribute('aria-checked', 'false');
});

test('the default calendar cannot be removed', async ({ page }) => {
  await openApp(page);
  await openSheet(page, 'Open calendars and layers', 'calendars-sheet', /^Close Calendars/);
  await expect(page.getByTestId('protected-tokizora-local')).toBeVisible();
  await expect(page.getByTestId('remove-tokizora-local')).toHaveCount(0);
  await expect(page.getByTestId('layer-row-tokizora-local')).toContainText('Personal');
});

test('Esc closes only the topmost sheet: the import summary first, then Calendars', async ({ page }) => {
  await openApp(page, { snapshot: { version: 1, items: [] } });
  await openSheet(page, 'Open calendars and layers', 'calendars-sheet', /^Close Calendars/);
  await page.getByTestId('ics-file-input').setInputFiles({
    name: 'one.ics',
    mimeType: 'text/calendar',
    buffer: Buffer.from(
      'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:esc-1\r\nDTSTART:20261208T120000Z\r\nDTEND:20261208T130000Z\r\nSUMMARY:Esc test\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n',
    ),
  });
  await expect(page.getByTestId('import-result-sheet')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Close Import summary' })).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(page.getByTestId('import-result-sheet')).toBeHidden();
  await expect(page.getByTestId('calendars-sheet')).toBeVisible();

  await expect(page.getByRole('button', { name: 'Close Calendars' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('calendars-sheet')).toBeHidden();
});

test('choice chips show which option is selected, and only that one', async ({ page }) => {
  await openApp(page);
  await openSheet(page, 'Open settings', 'settings-sheet', /^Close Settings/);
  const origin = page.getByTestId('recurrence-mode-origin');
  const follow = page.getByTestId('recurrence-mode-followCurrent');
  const border = (l: typeof origin) => l.evaluate((el) => getComputedStyle(el).borderTopColor);
  const selectedBefore = await border(origin);
  const idle = await border(follow);
  expect(selectedBefore).not.toBe(idle);

  await follow.click();
  await expect(follow).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => border(origin)).toBe(idle);
  await expect.poll(() => border(follow)).not.toBe(idle);

  await page.keyboard.press('Escape');
  await openSheet(page, 'Open calendars and layers', 'calendars-sheet', /^Close Calendars/);
  await page.getByTestId('create-shared-calendar').click();
  await page.getByTestId('add-member').click();
  const roles = page.getByRole('button', { name: /^(Editor|Viewer|Busy only|Free\/busy)/i });
  const colors = await roles.evaluateAll((els) => els.map((el) => getComputedStyle(el).borderTopColor));
  expect(colors.length).toBeGreaterThan(1);
  expect(new Set(colors).size).toBe(2);
  expect(colors.filter((c) => c !== idle)).toHaveLength(1);
});
