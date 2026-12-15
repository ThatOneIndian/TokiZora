import { expect, test, type Page } from '@playwright/test';
import { fixedEvent, openApp, topbarAction } from './fixtures';

const GYM = fixedEvent('gym', 'Gym', '2026-12-08T18:00:00Z', '2026-12-08T19:30:00Z');
const WEEKLY = { ...fixedEvent('run', 'Run', '2026-12-08T18:00:00Z', '2026-12-08T19:00:00Z'), rrule: 'FREQ=WEEKLY' };
const FADED = 700;

const focused = (page: Page) =>
  page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent);

test('what is typed right after Save as template goes into its field', async ({ page }) => {
  await openApp(page, { snapshot: { version: 1, items: [GYM] } });
  await page.getByText('Gym', { exact: true }).first().click();
  await page.waitForTimeout(FADED);
  await page.getByTestId('inspector-save-template').click();
  // As soon as the dialog is there, while it still fades in; a person can't type into it any earlier.
  await expect(page.getByTestId('template-name')).toBeAttached();
  await page.keyboard.type('Morning gym', { delay: 30 });
  await page.waitForTimeout(FADED);
  await expect(page.getByTestId('template-name')).toHaveValue('Morning gym');
  await expect(page.getByTestId('template-name')).toBeFocused();
});

test('a dialog over another has the focus on its first control, and a press beside it still closes it', async ({ page }) => {
  await openApp(page, { snapshot: { version: 1, items: [WEEKLY] } });
  await page.getByText('Run', { exact: true }).first().click();
  await page.getByRole('button', { name: /^Delete/ }).first().click();
  const dialog = page.getByTestId('scope-dialog');
  await expect(dialog).toBeVisible();
  await page.waitForTimeout(FADED);
  expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await page.mouse.click(8, 8);
  await expect(dialog).toBeHidden();
});

test('a sheet keeps its focus when another opens over it at once', async ({ page }) => {
  await openApp(page, { snapshot: { version: 1, items: [] } });
  await topbarAction(page, 'Open calendars and layers');
  await page.getByTestId('ics-file-input').setInputFiles({
    name: 'one.ics',
    mimeType: 'text/calendar',
    buffer: Buffer.from('BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:a\r\nDTSTART:20261208T120000Z\r\nDTEND:20261208T130000Z\r\nSUMMARY:One\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n'),
  });
  await expect(page.getByTestId('import-result-sheet')).toBeVisible();
  await page.waitForTimeout(FADED);
  expect(await focused(page)).toBe('Close Import summary');
});

test('Quick Add and Search open with the focus in their field', async ({ page }) => {
  await openApp(page, { snapshot: { version: 1, items: [] } });
  await page.keyboard.press('ControlOrMeta+k');
  await page.waitForTimeout(FADED);
  await expect(page.getByPlaceholder('Dentist Thu 2pm 1h +25m drive floating')).toBeFocused();
  await page.keyboard.press('Escape');
  await page.keyboard.press('/');
  await page.waitForTimeout(FADED);
  await expect(page.getByTestId('search-input')).toBeFocused();
});
