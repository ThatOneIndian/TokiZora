import { expect, test, type Page } from '@playwright/test';
import { fixedEvent, openApp, openCard, SNAPSHOT_KEY, TODAY } from './fixtures';

// These assert times as HH:MM, so they run on a 24-hour, Monday-first device; en-US is covered in week-and-clock.e2e.ts.
test.use({ locale: 'en-GB' });

const workshop = fixedEvent('a', 'Workshop', `${TODAY}T14:00:00Z`, `${TODAY}T15:00:00Z`);
const standup = fixedEvent('s', 'Standup', '2026-12-07T14:00:00Z', '2026-12-07T15:00:00Z', {
  rrule: 'FREQ=DAILY',
  originTz: 'UTC',
});
const open = (page: Page, ...items: object[]) =>
  openApp(page, { snapshot: { version: 1, items }, preferences: { tbdDrawerOpen: false } });

const card = (page: Page, name: RegExp) => page.getByRole('button', { name });
const stored = (page: Page) =>
  page.evaluate((k) => (JSON.parse(localStorage.getItem(k)!) as { items: Record<string, never>[] }).items, SNAPSHOT_KEY);

async function centred(page: Page, name: RegExp) {
  await card(page, name).first().evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'center' }));
  return (await card(page, name).first().boundingBox())!;
}

async function drag(page: Page, from: { x: number; y: number }, dx: number, dy: number) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 6 });
}

const middle = (b: { x: number; y: number; width: number }) => ({ x: b.x + b.width / 2, y: b.y + 25 });
const grid = (page: Page, day: string) => page.locator(`[data-day="${day}"]`).first();

test('dragging an event moves it in time and to another day, and undo puts it back', async ({ page }) => {
  await open(page, workshop);
  const box = await centred(page, /^Workshop/);
  const width = (await grid(page, TODAY).boundingBox())!.width;
  await drag(page, middle(box), width, 64);
  await expect(page.getByTestId('drag-landing')).toContainText('15:00–16:00');
  await page.mouse.up();
  await expect(grid(page, '2026-12-09').getByRole('button', { name: /^Workshop 15:00 to 16:00/ })).toBeVisible();
  await expect(page.getByText('Inspect & Edit')).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(grid(page, TODAY).getByRole('button', { name: /^Workshop 14:00 to 15:00/ })).toBeVisible();
});

test('dragging the lower edge changes the length; Escape and a plain click change nothing', async ({ page }) => {
  await open(page, workshop);
  let box = await centred(page, /^Workshop/);
  const edge = () => ({ x: box.x + box.width / 2, y: box.y + box.height - 4 });
  await drag(page, edge(), 0, 32);
  await expect(page.getByTestId('drag-landing')).toContainText('14:00–15:30');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('drag-landing')).toHaveCount(0);
  await page.mouse.up();
  await expect(card(page, /^Workshop 14:00 to 15:00/)).toBeVisible();

  box = (await card(page, /^Workshop/).first().boundingBox())!;
  await drag(page, edge(), 0, 32);
  await page.mouse.up();
  await expect(card(page, /^Workshop 14:00 to 15:30/)).toBeVisible();
  await openCard(page, /^Workshop/);
  await expect(page.getByPlaceholder('10:00')).toHaveValue('15:30');
});

test('moving a repeating event asks which ones', async ({ page }) => {
  await open(page, standup);
  const dragToday = async () => {
    const at = grid(page, TODAY).getByRole('button', { name: /^Standup/ });
    await at.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'center' }));
    await drag(page, middle((await at.boundingBox())!), 0, 64);
    await page.mouse.up();
    await expect(page.getByTestId('scope-dialog')).toBeVisible();
  };
  await dragToday();
  await page.getByTestId('scope-dialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(card(page, /^Standup 15:00/)).toHaveCount(0);

  await dragToday();
  await page.getByRole('button', { name: 'Only this one' }).click();
  await expect(card(page, /^Standup 15:00 to 16:00/)).toHaveCount(1);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(card(page, /^Standup 15:00/)).toHaveCount(0);

  await dragToday();
  await page.getByRole('button', { name: 'This and following' }).click();
  await expect(card(page, /^Standup 15:00 to 16:00/)).not.toHaveCount(0);
  await expect(card(page, /^Standup 14:00 to 15:00/)).toHaveCount(1);
  expect(await stored(page)).toHaveLength(2);
});

test('the form sets, changes and ends a repeat', async ({ page }) => {
  await open(page, workshop);
  await openCard(page, /^Workshop/);
  await page.getByRole('button', { name: 'Repeats: Every day' }).click();
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await expect(grid(page, '2026-12-09').getByRole('button', { name: /^Workshop/ })).toBeVisible();
  expect((await stored(page))[0]).toMatchObject({ rrule: 'FREQ=DAILY', originTz: 'UTC' });

  await grid(page, '2026-12-09').getByRole('button', { name: /^Workshop/ }).click();
  await page.getByRole('button', { name: 'Repeats: Never' }).click();
  await page.getByRole('button', { name: 'Save Changes' }).click();
  const dialog = page.getByTestId('scope-dialog');
  await expect(dialog.getByRole('button', { name: 'Only this one' })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByText('Inspect & Edit')).toBeVisible();
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await dialog.getByRole('button', { name: 'This and following' }).click();
  await expect(page.getByText('Inspect & Edit')).toHaveCount(0);
  await expect(grid(page, '2026-12-09').getByRole('button', { name: /^Workshop/ })).toBeVisible();
  await expect(grid(page, '2026-12-10').getByRole('button', { name: /^Workshop/ })).toHaveCount(0);
});

test('deleting from here on keeps the earlier ones', async ({ page }) => {
  await open(page, standup);
  await grid(page, TODAY).getByRole('button', { name: /^Standup/ }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByRole('button', { name: 'This and following' }).click();
  await expect(card(page, /^Standup/)).toHaveCount(1);
});

test('search finds by place, opens the item on its day, and says when nothing matches', async ({ page }) => {
  await open(page, workshop, fixedEvent('f', 'Dinner', '2027-02-03T18:00:00Z', '2027-02-03T19:00:00Z', { location: 'Kyoto Station' }));
  await page.keyboard.press('/');
  const input = page.getByTestId('search-input');
  await input.fill('zzz');
  await expect(page.getByText('Nothing found for “zzz”')).toBeVisible();
  await input.fill('kyoto');
  await expect(page.getByTestId('search-hit')).toHaveText(/Dinner.*Wed 3 Feb 2027 · 18:00–19:00 · Kyoto Station/);
  await input.press('Enter');
  await expect(page.getByTestId('search-panel')).toHaveCount(0);
  await expect(page.getByText('Inspect & Edit')).toBeVisible();
  await expect(grid(page, '2027-02-03')).toBeAttached();
});

test.describe('touch', () => {
  test.use({ hasTouch: true });
  test('holding an event, then dragging, moves it', async ({ page }) => {
    await open(page, workshop);
    const box = await centred(page, /^Workshop/);
    const from = middle(box);
    const client = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', y?: number) =>
      client.send('Input.dispatchTouchEvent', { type, touchPoints: y === undefined ? [] : [{ x: from.x, y }] });
    await touch('touchStart', from.y);
    await expect(page.getByTestId('drag-landing')).toBeVisible();
    await touch('touchMove', from.y + 30);
    await touch('touchMove', from.y + 64);
    await expect(page.getByTestId('drag-landing')).toContainText('15:00–16:00');
    await touch('touchEnd');
    await expect(card(page, /^Workshop 15:00 to 16:00/)).toBeVisible();
  });
});
