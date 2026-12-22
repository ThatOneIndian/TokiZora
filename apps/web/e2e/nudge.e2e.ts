import { expect, test, type Page } from '@playwright/test';
import { fixedEvent, openApp } from './fixtures';

test.use({ locale: 'en-GB' });

const at = (id: string, title: string, start: string, end: string) =>
  fixedEvent(id, title, `2026-12-08T${start}:00Z`, `2026-12-08T${end}:00Z`);
const card = (page: Page, name: RegExp) => page.getByRole('button', { name });

test.beforeEach(({ isMobile }) => {
  test.skip(isMobile, 'the ±15 min buttons show on mouse hover');
});

// In the narrow window the buttons do not fit beside the middle of a short card and hang under or over it.
for (const width of [1280, 900]) test(`the mouse can go from a card to its ±15 min buttons and press them (${width}px window)`, async ({ page }) => {
  await page.setViewportSize({ width, height: 800 });
  await openApp(page, {
    snapshot: { version: 1, items: [at('s', 'Short', '09:00', '09:30'), at('l', 'Long', '14:00', '15:30'), at('e', 'Late', '23:30', '23:59')] },
    preferences: { tbdDrawerOpen: false },
  });
  for (const [title, before, after] of [
    ['Short', '09:00 to 09:30', '09:15 to 09:45'],
    ['Long', '14:00 to 15:30', '14:15 to 15:45'],
    ['Late', '23:30 to 23:59', '23:15 to 23:44'],
  ]) {
    const from = card(page, new RegExp(`^${title} ${before}`));
    // Into the middle, clear of the bar that floats over the bottom of the grid.
    await from.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    const box = (await from.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    const button = page.getByRole('button', { name: title === 'Late' ? 'Nudge 15 minutes earlier' : 'Nudge 15 minutes later' });
    const to = (await button.boundingBox())!;
    // Slowly, as a hand would: a step at a time over everything in between.
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 15 });
    await page.mouse.down();
    await page.mouse.up();
    await expect(card(page, new RegExp(`^${title} ${after}`))).toBeVisible();
    await page.mouse.move(5, 5);
    await expect(button).toHaveCount(0);
    // The undo message would lie over the late card.
    await page.getByRole('button', { name: 'Dismiss notification' }).click();
  }
});

for (const width of [1280, 900]) test(`the buttons leave the middle of a short card free, so a click there opens it (${width}px window)`, async ({ page }) => {
  await page.setViewportSize({ width, height: 800 });
  await openApp(page, { snapshot: { version: 1, items: [at('s', 'Short', '09:00', '09:30')] }, preferences: { tbdDrawerOpen: false } });
  const short = card(page, /^Short 09:00/);
  const box = (await short.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.getByRole('button', { name: 'Nudge 15 minutes later' })).toBeVisible();
  await page.mouse.down();
  await page.mouse.up();
  await expect(page.getByText('Inspect & Edit')).toBeVisible();
  await expect(short).toHaveAccessibleName(/^Short 09:00 to 09:30/);
});
