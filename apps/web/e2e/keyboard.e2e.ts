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
