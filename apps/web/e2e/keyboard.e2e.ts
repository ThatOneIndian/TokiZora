import { expect, test, type Page } from '@playwright/test';
import { fixedEvent, openApp, TODAY } from './fixtures';

// Everything below is done with the keyboard alone: no clicks.
test.use({ locale: 'en-GB' });

const workshop = fixedEvent('a', 'Workshop', `${TODAY}T14:00:00Z`, `${TODAY}T15:00:00Z`);

const focused = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    return el?.getAttribute('aria-label') ?? el?.getAttribute('placeholder') ?? el?.textContent ?? '';
  });

/** Presses Tab until the focused element's label matches, as a keyboard user would. */
async function tabTo(page: Page, label: RegExp, limit = 200): Promise<void> {
  for (let i = 0; i < limit; i++) {
    await page.keyboard.press('Tab');
    if (label.test(await focused(page))) return;
  }
  throw new Error(`Tab never reached ${label}`);
}

test('Tab reaches an event, Enter opens it, a new title is saved, and Escape returns focus to it', async ({ page, isMobile }) => {
  test.skip(isMobile, 'a phone has no Tab key');
  await openApp(page, { snapshot: { version: 1, items: [workshop] }, preferences: { tbdDrawerOpen: false } });

  await tabTo(page, /^Workshop 14:00 to 15:00/);
  await page.keyboard.press('Enter');
  await expect(page.getByText('Inspect & Edit')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByText('Inspect & Edit')).toHaveCount(0);
  expect(await focused(page)).toMatch(/^Workshop 14:00 to 15:00/);

  await page.keyboard.press('Enter');
  const title = page.getByRole('textbox').first();
  await expect(title).toHaveValue('Workshop');
  await title.focus();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Design workshop');
  await tabTo(page, /^Save Changes$/);
  await page.keyboard.press('Enter');
  await expect(page.getByText('Inspect & Edit')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Design workshop 14:00 to 15:00/ })).toBeVisible();

  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.getByRole('button', { name: /^Workshop 14:00 to 15:00/ })).toBeVisible();
});

test('an empty hour can be filled from the keyboard', async ({ page, isMobile }) => {
  test.skip(isMobile, 'a phone has no Tab key');
  await openApp(page, { snapshot: { version: 1, items: [] }, preferences: { tbdDrawerOpen: false } });

  await tabTo(page, new RegExp(`^Create item on ${TODAY} at 10:00$`));
  await page.keyboard.press('Enter');
  await expect(page.getByText('New Calendar Item')).toBeVisible();
  const title = page.getByRole('textbox', { name: 'Event or task title' });
  if (!(await title.evaluate((el) => el === document.activeElement))) {
    await tabTo(page, /^Event or task title$/);
  }
  await page.keyboard.type('Call the bank');
  await expect(title).toHaveValue('Call the bank');
  await tabTo(page, /^Create Item$/);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /^Call the bank 10:00 to 11:00/ })).toBeVisible();
});

test('arrow keys go from event to event, and ⌥ with them moves one by 15 minutes', async ({ page, isMobile }) => {
  test.skip(isMobile, 'a phone has no arrow keys');
  const items = [
    fixedEvent('m', 'Standup', '2026-12-07T10:00:00Z', '2026-12-07T10:30:00Z'),
    workshop,
    fixedEvent('b', 'Breakfast', `${TODAY}T08:00:00Z`, `${TODAY}T09:00:00Z`),
    fixedEvent('t', 'Train', '2026-12-10T13:00:00Z', '2026-12-10T15:00:00Z'),
  ];
  await openApp(page, { snapshot: { version: 1, items }, preferences: { tbdDrawerOpen: false } });
  const press = async (key: string, lands: RegExp) => {
    await page.keyboard.press(key);
    await expect.poll(() => focused(page)).toMatch(lands);
  };
  await press('ArrowRight', /^Breakfast/);
  await press('ArrowDown', /^Workshop/);
  await press('ArrowRight', /^Train/);
  await press('ArrowLeft', /^Workshop/);
  await press('ArrowUp', /^Breakfast/);
  await press('ArrowLeft', /^Standup/);
  await press('ArrowRight', /^Breakfast/);
  await press('Alt+ArrowDown', /^Breakfast 08:15 to 09:15/);
  await press('Alt+ArrowUp', /^Breakfast 08:00 to 09:00/);
  // The buttons are there for the keyboard, too.
  await press('Tab', /^Nudge 15 minutes earlier/);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /^Breakfast 07:45 to 08:45/ })).toBeVisible();
});

test('arrow keys work in the month, and not behind an open dialog', async ({ page, isMobile }) => {
  test.skip(isMobile, 'a phone has no arrow keys');
  const later = fixedEvent('n', 'Next week', '2026-12-15T10:00:00Z', '2026-12-15T11:00:00Z');
  await openApp(page, { snapshot: { version: 1, items: [workshop, later] }, preferences: { tbdDrawerOpen: false, viewMode: 'month' } });
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => focused(page)).toContain('Workshop');
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => focused(page)).toContain('Next week');
  await page.keyboard.press('Enter');
  await expect(page.getByText('Inspect & Edit')).toBeVisible();
  await page.keyboard.press('ArrowUp');
  expect(await focused(page)).not.toContain('Workshop');
});

for (const key of ['Tab', 'Shift+Tab']) {
  test(`${key} stays in a dialog from the moment it opens`, async ({ page, isMobile }) => {
    test.skip(isMobile, 'a phone has no Tab key');
    await openApp(page, { snapshot: { version: 1, items: [workshop] }, preferences: { tbdDrawerOpen: false } });
    await page.keyboard.press('ControlOrMeta+k');
    await expect(page.locator('[data-opening]')).toBeAttached();
    const outside: string[] = [];
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press(key);
      const isIn = await page.evaluate(() => !document.getElementById('root')!.contains(document.activeElement));
      if (!isIn) outside.push(await focused(page));
    }
    expect(outside).toEqual([]);
  });
}

test('the timezone menu is used and left with the keyboard', async ({ page, isMobile }) => {
  test.skip(isMobile, 'a phone has no arrow keys');
  await openApp(page, { snapshot: { version: 1, items: [] }, preferences: { tbdDrawerOpen: false } });
  const menu = page.getByTestId('tz-menu');
  const opener = page.getByRole('button', { name: /timezone/i }).first();
  await opener.focus();
  await page.keyboard.press('Enter');
  await expect(menu).toBeVisible();
  await page.keyboard.press('ArrowDown');
  expect(await menu.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(opener).toBeFocused();
});
