import { expect, test, type Page } from '@playwright/test';
import { fixedEvent, openApp, TODAY } from './fixtures';

// These assert times as HH:MM, so they run on a 24-hour, Monday-first device; en-US is covered in week-and-clock.e2e.ts.
test.use({ locale: 'en-GB' });

const slot = (page: Page, time: string) => page.getByRole('button', { name: `Create item on ${TODAY} at ${time}` });

/** Centred, so that a drag does not begin in the edge zone where the day scrolls by itself. */
const centre = (page: Page, time: string) =>
  slot(page, time).evaluate((el) => {
    for (let box = el.parentElement; box; box = box.parentElement) {
      const { overflowX, overflowY } = getComputedStyle(box);
      const slotBox = el.getBoundingClientRect();
      const view = box.getBoundingClientRect();
      if (overflowY === 'auto') box.scrollTop += slotBox.top - view.top - view.height / 2;
      if (overflowX === 'auto') box.scrollLeft += slotBox.left + slotBox.width / 2 - view.left - view.width / 2;
    }
  });

/** The tasks drawer lies over the grid on a phone. */
const empty = { snapshot: { version: 1, items: [] }, preferences: { tbdDrawerOpen: false } };

async function at(page: Page, time: string, fraction: number): Promise<{ x: number; y: number }> {
  const box = (await slot(page, time).boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height * fraction };
}

const form = (page: Page) => page.getByText('New Calendar Item');

test('dragging over empty time opens the form with that start and end', async ({ page }) => {
  await openApp(page, empty);
  await centre(page, '14:00');
  const from = await at(page, '14:00', 0.02);
  const to = await at(page, '15:00', 0.45);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await expect(page.getByTestId('drag-selection')).toHaveText('14:00–15:30 · 1h 30m');
  await page.mouse.up();
  await expect(page.getByTestId('drag-selection')).toHaveCount(0);
  await expect(form(page)).toBeVisible();
  await expect(page.getByPlaceholder('09:00')).toHaveValue('14:00');
  await expect(page.getByPlaceholder('10:00')).toHaveValue('15:30');

  await page.getByRole('button', { name: 'Create Item', exact: true }).click();
  await expect(page.getByRole('button', { name: /14:00 to 15:30/ }).first()).toBeVisible();
});

test('dragging upwards works, a click still gives one hour, and Escape cancels', async ({ page }) => {
  await openApp(page, empty);
  await centre(page, '15:00');
  const low = await at(page, '15:00', 0.45);
  const high = await at(page, '14:00', 0.55);

  await page.mouse.move(low.x, low.y);
  await page.mouse.down();
  await page.mouse.move(high.x, high.y, { steps: 5 });
  await expect(page.getByTestId('drag-selection')).toHaveText('14:30–15:30 · 1h');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('drag-selection')).toHaveCount(0);
  await page.mouse.up();
  await expect(form(page)).toHaveCount(0);

  await slot(page, '15:00').click();
  await expect(page.getByPlaceholder('09:00')).toHaveValue('15:00');
  await expect(page.getByPlaceholder('10:00')).toHaveValue('16:00');
});

test('a drag that starts on an event does not create another', async ({ page }) => {
  await openApp(page, {
    snapshot: { version: 1, items: [fixedEvent('a', 'Workshop', '2026-12-08T14:00:00Z', '2026-12-08T16:00:00Z')] },
    preferences: { tbdDrawerOpen: false },
  });
  const card = page.getByRole('button', { name: /^Workshop/ }).first();
  await card.scrollIntoViewIfNeeded();
  const box = (await card.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 40);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + 110, { steps: 4 });
  await expect(page.getByTestId('drag-selection')).toHaveCount(0);
  await page.mouse.up();
  await expect(form(page)).toHaveCount(0);
});

test('an event that ends after midnight keeps its length when edited', async ({ page }) => {
  await openApp(page, {
    snapshot: { version: 1, items: [fixedEvent('late', 'Night train', '2026-12-08T22:00:00Z', '2026-12-09T00:30:00Z')] },
    preferences: { tbdDrawerOpen: false },
  });
  await page.getByRole('button', { name: /^Night train/ }).first().click();
  await expect(page.getByText('End (+1d)')).toBeVisible();
  await page.getByRole('button', { name: 'Save Changes' }).click();
  const saved = await page.evaluate(() => localStorage.getItem('tokizora.v1.snapshot'));
  expect(saved).toContain('2026-12-09T00:30:00Z');
});

test.describe('touch', () => {
  test.use({ hasTouch: true });

  async function finger(page: Page) {
    const client = await page.context().newCDPSession(page);
    return (type: 'touchStart' | 'touchMove' | 'touchEnd', point?: { x: number; y: number }) =>
      client.send('Input.dispatchTouchEvent', { type, touchPoints: point ? [point] : [] });
  }

  test('holding, then dragging, chooses a time', async ({ page }) => {
    await openApp(page, empty);
    await centre(page, '14:00');
    const from = await at(page, '14:00', 0.02);
    const to = await at(page, '14:00', 0.95);
    const touch = await finger(page);
    await touch('touchStart', from);
    await expect(page.getByTestId('drag-selection')).toBeVisible();
    await touch('touchMove', { x: from.x, y: (from.y + to.y) / 2 });
    await touch('touchMove', to);
    await expect(page.getByTestId('drag-selection')).toHaveText('14:00–15:00 · 1h');
    await touch('touchEnd');
    await expect(form(page)).toBeVisible();
    await expect(page.getByPlaceholder('09:00')).toHaveValue('14:00');
    await expect(page.getByPlaceholder('10:00')).toHaveValue('15:00');
  });

  test('a quick swipe scrolls and creates nothing', async ({ page }) => {
    await openApp(page, empty);
    await centre(page, '14:00');
    const from = await at(page, '14:00', 0.5);
    const touch = await finger(page);
    await touch('touchStart', from);
    for (const dy of [30, 60, 90]) await touch('touchMove', { x: from.x, y: from.y - dy });
    await touch('touchEnd');
    await expect.poll(async () => (await at(page, '14:00', 0.5)).y).toBeLessThan(from.y - 40);
    await page.waitForTimeout(500);
    await expect(page.getByTestId('drag-selection')).toHaveCount(0);
    await expect(form(page)).toHaveCount(0);
  });
});
