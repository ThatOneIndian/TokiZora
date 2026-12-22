import { expect, test, type Page } from '@playwright/test';
import { openApp, SNAPSHOT_KEY, TODAY } from './fixtures';

// Quick Add in plain words (grammar in SPEC.md): what the preview says, and what is saved.
// These assert times as HH:MM, so they run on a 24-hour, Monday-first device.
test.use({ locale: 'en-GB' });

const PLACEHOLDER = 'Dentist Thu 2pm 1h +25m drive floating';
const stored = (page: Page) =>
  page.evaluate((k) => (JSON.parse(localStorage.getItem(k)!) as { items: Record<string, unknown>[] }).items, SNAPSHOT_KEY);

async function quickAdd(page: Page) {
  await page.keyboard.press('ControlOrMeta+k');
  const input = page.getByPlaceholder(PLACEHOLDER);
  await expect(input).toBeFocused();
  return input;
}

const PREVIEWS: Array<[string, string]> = [
  ['Lunch with Mei tomorrow noon @ Blue Bottle', 'Event · 2026-12-09 12:00–13:00'],
  ['Conference Dec 14-18', 'Event · 2026-12-14 – 2026-12-18'],
  ['Deep work Thu 9am 2 hours', 'Event · 2026-12-10 09:00–11:00'],
  ['Dentist Thu 2pm 1h +25m drive floating', 'Event · 2026-12-10T14:00–15:00 (Floating) (+25m travel)'],
  ['Meet at the station tomorrow 6pm', 'Event · 2026-12-09 18:00–19:00'],
  ['tbd Dinner with Ren', 'TBD Draft · Unscheduled'],
  ['Standup every weekday 9:30am 15 min until Jan 30', `Event · ${TODAY} 09:30–09:45 · repeats`],
];

test('the preview reads dates, spans, lengths, buffers, places and kinds', async ({ page }) => {
  await openApp(page, { snapshot: { version: 1, items: [] }, preferences: { tbdDrawerOpen: false } });
  const input = await quickAdd(page);
  for (const [phrase, summary] of PREVIEWS) {
    await input.fill(phrase);
    await expect(page.getByText(summary, { exact: true }), phrase).toBeVisible();
    await expect(page.getByTestId('quick-add-warning'), phrase).toHaveCount(0);
  }
  // "at" takes only names, so "the station" stays in the title rather than becoming a place.
  await input.fill('Meet at the station tomorrow 6pm');
  await expect(page.getByText('Meet at the station', { exact: true })).toBeVisible();
  await expect(page.getByText('LOCATION')).toHaveCount(0);
});

test('a place, an all-day span and a TBD draft are saved as they were read', async ({ page }) => {
  await openApp(page, { snapshot: { version: 1, items: [] }, preferences: { tbdDrawerOpen: false } });

  let input = await quickAdd(page);
  await input.fill('Lunch with Mei tomorrow noon @ Blue Bottle');
  await input.press('Enter');
  await expect(input).toBeHidden();
  await expect(page.getByRole('button', { name: /^Lunch with Mei 12:00 to 13:00/ })).toBeVisible();

  input = await quickAdd(page);
  await input.fill('Conference Dec 14-18');
  await input.press('Enter');
  await expect(input).toBeHidden();

  input = await quickAdd(page);
  await input.fill('tbd Dinner with Ren');
  await input.press('Enter');
  await expect(input).toBeHidden();
  await expect(page.getByRole('button', { name: 'Toggle TBD & Tasks drawer' })).toContainText('1');

  const items = await stored(page);
  expect(items.find((i) => i.title === 'Lunch with Mei')).toMatchObject({
    kind: 'event',
    location: 'Blue Bottle',
    timeMode: { kind: 'fixedUtc', startUtc: '2026-12-09T12:00:00Z', endUtc: '2026-12-09T13:00:00Z' },
  });
  expect(items.find((i) => i.title === 'Conference')).toMatchObject({
    timeMode: { kind: 'allDay', startDate: '2026-12-14', endDate: '2026-12-18' },
  });
  expect(items.find((i) => i.title === 'Dinner with Ren')).toMatchObject({
    kind: 'tbdDraft',
    timeMode: { kind: 'unscheduled' },
  });
});

test('Enter right after the last letter saves what was typed, not an earlier preview', async ({ page }) => {
  await openApp(page, { snapshot: { version: 1, items: [] }, preferences: { tbdDrawerOpen: false } });
  /** The text and Enter in one go, before the preview of that text can be ready. */
  const typeAndEnter = (text: string) =>
    page.getByPlaceholder(PLACEHOLDER).evaluate((el, value) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
      el.dispatchEvent(new InputEvent('input', { bubbles: true }));
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    }, text);

  let input = await quickAdd(page);
  await typeAndEnter('tbd Dinner with Ren');
  await expect(input).toBeHidden();

  input = await quickAdd(page);
  await input.fill('tbd Lunch');
  await expect(page.getByText('TBD Draft · Unscheduled', { exact: true })).toBeVisible();
  await typeAndEnter('tbd Lunch with Mei');
  await expect(input).toBeHidden();

  await expect.poll(async () => (await stored(page)).map((i) => i.title).sort()).toEqual(['Dinner with Ren', 'Lunch with Mei']);
});
