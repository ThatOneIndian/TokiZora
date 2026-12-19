import { expect, test, type Page } from '@playwright/test';
import { installDesktopHost } from './desktopHost';
import { fixedEvent, openApp, topbarAction, TODAY } from './fixtures';

/** The playwright config runs en-US: Sunday-first weeks, a 12-hour clock. Dec 8 2026 is a Tuesday. */
const items = [
  fixedEvent('a', 'Workshop', `${TODAY}T14:30:00Z`, `${TODAY}T15:30:00Z`),
  // Half an hour: the shortest card must still show its time.
  fixedEvent('b', 'Quick sync', `${TODAY}T10:00:00Z`, `${TODAY}T10:30:00Z`),
  fixedEvent('c', 'Evening class', `${TODAY}T20:30:00Z`, `${TODAY}T21:45:00Z`),
];
const open = (page: Page, preferences: object = {}) =>
  openApp(page, { snapshot: { version: 1, items }, preferences: { tbdDrawerOpen: false, ...preferences } });

const weekDays = (page: Page) => page.locator('[data-day]').evaluateAll((els) => els.map((el) => el.getAttribute('data-day')));
const monthCells = (page: Page) =>
  page.getByRole('button', { name: /^Open day view for/ }).evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')!.match(/\d{4}-\d{2}-\d{2}/)![0]));
const header = (page: Page) => page.getByText(/^(MON|TUE|WED|THU|FRI|SAT|SUN)$/).allTextContents();
const settings = async (page: Page) => {
  await topbarAction(page, 'Open settings');
  await expect(page.getByTestId('settings-sheet')).toBeVisible();
};
const closeSettings = (page: Page) => page.getByRole('button', { name: /^Close Settings/ }).last().click();

const SUN = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const MON = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
const SAT = ['SAT', 'SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI'];

test('this device (en-US) starts weeks on Sunday and writes a 12-hour clock everywhere', async ({ page }) => {
  await open(page);
  expect((await weekDays(page))[0]).toBe('2026-12-06');
  // Hour gutter, card, short card.
  await expect(page.getByText('2 PM', { exact: true }).first()).toBeAttached();
  await expect(page.getByText('14:00', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Workshop 2:30 PM to 3:30 PM/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Quick sync 10:00 AM to 10:30 AM/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create item on 2026-12-08 at 2:00 PM' })).toBeAttached();

  await page.getByRole('tab', { name: 'Month view' }).click();
  expect(await header(page)).toEqual(SUN);
  const cells = await monthCells(page);
  expect([cells[0], cells.length]).toEqual(['2026-11-29', 35]);
  // Month pills write the compact form.
  await expect(page.getByRole('button', { name: /^2:30 PM Workshop/ })).toBeVisible();
});

test('the choice in Settings wins, survives a reload, and "As on this device" goes back', async ({ page }) => {
  await open(page);
  await settings(page);
  const chip = (name: string) => page.getByRole('button', { name: `Week starts on ${name}`, exact: true });
  await expect(chip('As on this device')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('This device starts the week on Sunday.')).toBeVisible();
  await chip('Monday').click();
  await expect(chip('Monday')).toHaveAttribute('aria-selected', 'true');
  await closeSettings(page);
  expect((await weekDays(page))[0]).toBe('2026-12-07');
  await page.getByRole('tab', { name: 'Month view' }).click();
  expect(await header(page)).toEqual(MON);
  expect((await monthCells(page))[0]).toBe('2026-11-30');

  await page.reload();
  await expect(page.getByRole('tab', { name: 'Month view' })).toHaveAttribute('aria-selected', 'true');
  expect(await header(page)).toEqual(MON);
  await settings(page);
  await expect(chip('Monday')).toHaveAttribute('aria-selected', 'true');
  await chip('Saturday').click();
  await closeSettings(page);
  expect(await header(page)).toEqual(SAT);
  expect((await monthCells(page))[0]).toBe('2026-11-28');

  // Setting it twice stacks nothing; clearing it follows the device again.
  await settings(page);
  await chip('As on this device').click();
  await closeSettings(page);
  expect(await header(page)).toEqual(SUN);
  expect((await monthCells(page))[0]).toBe('2026-11-29');
  const undone = await page.evaluate(() => JSON.parse(localStorage.getItem('tokizora.v1.snapshot')!).preferences?.weekStart ?? null);
  expect(undone).toBeNull();
});

test('Quick Add reads "next week" from the same first day', async ({ page }) => {
  await open(page);
  const label = async (): Promise<string> => {
    await page.keyboard.press('ControlOrMeta+k');
    const input = page.getByPlaceholder('Dentist Thu 2pm 1h +25m drive floating');
    await input.fill('Pottery next week');
    const text = await page.getByText(/^Next week \(/).textContent();
    await page.keyboard.press('Escape');
    return text!;
  };
  expect(await label()).toContain('2026-12-13');
  await settings(page);
  await page.getByRole('button', { name: 'Week starts on Monday', exact: true }).click();
  await closeSettings(page);
  expect(await label()).toContain('2026-12-14');
});

test('the form shows times in the device clock and accepts either style when typed', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: /^Workshop/ }).first().hover();
  await page.getByRole('button', { name: /^Workshop/ }).first().click();
  const start = page.getByPlaceholder('9:00 AM');
  const end = page.getByPlaceholder('10:00 AM');
  await expect(start).toHaveValue('2:30 PM');
  await expect(end).toHaveValue('3:30 PM');
  await start.fill('4pm');
  await end.fill('17:15');
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await expect(page.getByRole('button', { name: /^Workshop 4:00 PM to 5:15 PM/ })).toBeVisible();
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('tokizora.v1.snapshot')!).items.find((i: { id: string }) => i.id === 'a').timeMode);
  expect(stored).toEqual({ kind: 'fixedUtc', startUtc: `${TODAY}T16:00:00Z`, endUtc: `${TODAY}T17:15:00Z` });
});

test('a device that changes its clock while the app is open is followed when the window comes forward', async ({ page }) => {
  await page.addInitScript(() => {
    const resolved = Intl.DateTimeFormat.prototype.resolvedOptions;
    Intl.DateTimeFormat.prototype.resolvedOptions = function (this: Intl.DateTimeFormat) {
      const options = resolved.call(this);
      const forced = (window as unknown as { __hour12?: boolean }).__hour12;
      return forced === undefined ? options : { ...options, hour12: forced, hourCycle: forced ? 'h12' : 'h23' };
    };
  });
  await open(page);
  await expect(page.getByRole('button', { name: /^Workshop 2:30 PM to 3:30 PM/ })).toBeVisible();
  await page.evaluate(() => {
    (window as unknown as { __hour12?: boolean }).__hour12 = false;
    window.dispatchEvent(new Event('focus'));
  });
  await expect(page.getByRole('button', { name: /^Workshop 14:30 to 15:30/ })).toBeVisible();
  await expect(page.getByText('14:00', { exact: true }).first()).toBeAttached();
  await page.evaluate(() => {
    (window as unknown as { __hour12?: boolean }).__hour12 = true;
    window.dispatchEvent(new Event('focus'));
  });
  await expect(page.getByRole('button', { name: /^Workshop 2:30 PM to 3:30 PM/ })).toBeVisible();
});

test.describe('de-DE', () => {
  test.use({ locale: 'de-DE' });

  test('starts weeks on Monday and writes 14:30', async ({ page }) => {
    await open(page);
    expect((await weekDays(page))[0]).toBe('2026-12-07');
    await expect(page.getByRole('button', { name: /^Workshop 14:30 to 15:30/ })).toBeVisible();
    await expect(page.getByText('14:00', { exact: true }).first()).toBeAttached();
    await page.getByRole('tab', { name: 'Month view' }).click();
    expect(await header(page)).toEqual(MON);
    await expect(page.getByRole('button', { name: /^14:30 Workshop/ })).toBeVisible();
    await settings(page);
    await expect(page.getByText('This device starts the week on Monday.')).toBeVisible();
  });
});

test.describe('on a narrow phone', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  /** Every piece of text that is a time and was cut short or runs past its box. */
  const clipped = (page: Page) =>
    page.evaluate(() => {
      const time = /\b\d{1,2}(:\d{2})?\s?(AM|PM)\b|\b\d{2}:\d{2}\b/;
      const out: string[] = [];
      for (const el of Array.from(document.querySelectorAll<HTMLElement>('body *'))) {
        const own = Array.from(el.childNodes).filter((n) => n.nodeType === 3).map((n) => n.textContent).join('');
        if (own && time.test(own) && el.scrollWidth > el.clientWidth + 1) out.push(`${own} (${el.scrollWidth} > ${el.clientWidth})`);
      }
      return out;
    });

  test('week, month and the zone list do not clip a time, and the page does not scroll sideways', async ({ page }) => {
    await open(page, { secondaryTimeZones: ['Asia/Kolkata'] });
    await expect(page.getByRole('button', { name: /^Quick sync 10:00 AM to 10:30 AM/ })).toBeVisible();
    expect(await clipped(page)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    await page.getByRole('button', { name: 'Select primary and companion timezones' }).click();
    await expect(page.getByText('CALENDAR TIMEZONES')).toBeVisible();
    expect(await clipped(page)).toEqual([]);
    await page.getByRole('button', { name: 'Select primary and companion timezones' }).click();
    await expect(page.getByText('CALENDAR TIMEZONES')).toBeHidden();
    await page.getByRole('tab', { name: 'Month view' }).click();
    expect(await clipped(page)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  });
});

test.describe('in a mid-width window where the top bar wraps', () => {
  test.use({ viewport: { width: 700, height: 800 } });

  // With no companion zone the control is narrow, and a menu right-aligned to it
  // used to run off the left edge of the window.
  for (const secondaryTimeZones of [[], ['America/New_York']]) {
    test(`the zone list stays on screen with ${secondaryTimeZones.length} companion zone(s)`, async ({ page }) => {
      await open(page, { secondaryTimeZones });
      await page.getByRole('button', { name: 'Select primary and companion timezones' }).click();
      const box = (await page.getByTestId('tz-menu').boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(700);
    });
  }
});

test.describe('in the Mac app', () => {
  test('the host says what the clock and weeks are, not this web view', async ({ page }) => {
    // This page is en-US (12-hour, Sunday); the Mac says 24-hour and Monday.
    await installDesktopHost(page, { locale: { hour12: false, weekStart: 'monday' } });
    await openApp(page);
    expect((await weekDays(page))[0]).toBe('2026-12-07');
    await expect(page.getByText('14:00', { exact: true }).first()).toBeAttached();
    await expect(page.getByText('2 PM', { exact: true })).toHaveCount(0);
  });
});
