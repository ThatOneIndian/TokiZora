import { expect, test, type Page } from '@playwright/test';
import { openApp } from './fixtures';

/** Today is Tue 2026-12-08, the engine's week starts on Sunday (en-US). Jan 1 2027 is three weeks on. */
const own = {
  id: 'mine',
  kind: 'event',
  title: 'Hatsumode trip',
  timeMode: { kind: 'allDay', startDate: '2027-01-01', endDate: '2027-01-01' },
  syncState: 'clean',
};

async function calendars(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Open calendars and layers' }).or(page.getByTestId('topbar-more')).first().click();
  if (!(await page.getByTestId('calendars-sheet').isVisible().catch(() => false))) {
    await page.getByTestId('topbar-more-menu').getByRole('button', { name: /calendars/i }).first().click();
  }
  await expect(page.getByTestId('calendars-sheet')).toBeVisible();
}

async function turnOn(page: Page, country: 'jp' | 'us'): Promise<void> {
  await calendars(page);
  await page.getByTestId(`holidays-${country}`).click();
  await expect(page.getByTestId(`holidays-${country}`)).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('button', { name: /^Close Calendars/ }).last().click();
  await expect(page.getByTestId('calendars-sheet')).toBeHidden();
}

const forward = async (page: Page, times: number) => {
  for (let i = 0; i < times; i++) await page.getByRole('button', { name: 'Next period' }).click();
};

test('Japan holidays show both names in the week, open read-only, and are listed as read-only calendars', async ({ page }) => {
  await openApp(page, { snapshot: { version: 1, items: [own] }, preferences: { tbdDrawerOpen: false } });
  await calendars(page);
  await expect(page.getByTestId('holidays-jp')).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByTestId('holidays-us')).toHaveAttribute('aria-checked', 'false');
  await page.getByRole('button', { name: /^Close Calendars/ }).last().click();
  await turnOn(page, 'jp');

  await forward(page, 3);
  const holiday = page.getByRole('button', { name: /New Year's Day/ });
  await expect(holiday).toBeVisible();
  await expect(holiday.getByText('元日')).toBeVisible();
  await expect(holiday.getByText('元日')).toHaveAttribute('lang', 'ja');
  // The user's own all-day event on the same day sits beside it and still opens the form.
  await expect(page.getByRole('button', { name: /Hatsumode trip/ })).toBeVisible();

  await holiday.click();
  const card = page.getByTestId('holiday-sheet');
  await expect(card).toBeVisible();
  await expect(page.getByTestId('holiday-local-name')).toHaveText('元日');
  await expect(card.getByText('Holidays · Japan')).toBeVisible();
  await expect(page.getByTestId('inspector-close')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^(Delete|Duplicate|Save)/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(card).toBeHidden();

  await page.getByRole('button', { name: /Hatsumode trip/ }).click();
  await expect(page.getByTestId('inspector-close')).toBeVisible();
});

test('a holiday in the month grid, by keyboard and from search, opens the same read-only card and nothing changes', async ({ page }) => {
  await openApp(page, { preferences: { tbdDrawerOpen: false, viewMode: 'month' } });
  await turnOn(page, 'us');
  const pill = page.getByRole('button', { name: /Christmas Day, read-only/ });
  await expect(pill).toBeVisible();
  await expect(page.getByTestId('holiday-local-name')).toHaveCount(0);

  const stored = () => page.evaluate(() => localStorage.getItem('tokizora.v1.snapshot'));
  const before = await stored();
  await pill.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('holiday-sheet')).toBeVisible();
  await expect(page.getByTestId('holiday-sheet').getByText('Holidays · United States')).toBeVisible();
  for (const key of ['Delete', 'Backspace', 'ArrowDown', 'ArrowRight', 'ControlOrMeta+d']) await page.keyboard.press(key);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('holiday-sheet')).toBeHidden();

  await page.getByRole('button', { name: 'Search', exact: true }).first().click();
  await page.getByPlaceholder('Search titles, places and notes').fill('Thanksgiving');
  await page.getByRole('button', { name: /Thanksgiving/ }).first().click();
  await expect(page.getByTestId('holiday-sheet')).toBeVisible();
  await expect(page.getByTestId('inspector-close')).toHaveCount(0);
  expect(await stored()).toBe(before);
});

test('the choice survives a reload and can be turned off again', async ({ page }) => {
  await openApp(page, { preferences: { tbdDrawerOpen: false, viewMode: 'month' } });
  await turnOn(page, 'us');
  await page.reload();
  await expect(page.getByRole('button', { name: 'Quick Add' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Christmas Day/ })).toBeVisible();
  await calendars(page);
  await expect(page.getByTestId('holidays-us')).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('holidays-us').click();
  await page.getByRole('button', { name: /^Close Calendars/ }).last().click();
  await expect(page.getByRole('button', { name: /Christmas Day/ })).toHaveCount(0);
});
