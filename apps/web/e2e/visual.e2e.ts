import { expect, test, type Page } from '@playwright/test';
import { fixedEvent, openApp, openCard, topbarAction, TODAY } from './fixtures';

/*
 * How the main screens look, in both themes and at both sizes, compared with the pictures in
 * e2e/__screens__. Run with `npm run test:pictures`. After a change that is meant to be seen, take
 * them again: see "Pictures of the screens" in docs/BUILDING.md.
 */
test.use({ locale: 'en-GB' });

const items = [
  fixedEvent('standup', 'Standup', '2026-12-07T09:00:00Z', '2026-12-07T09:30:00Z', { rrule: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', originTz: 'UTC' }),
  fixedEvent('review', 'Design review', `${TODAY}T10:00:00Z`, `${TODAY}T11:30:00Z`, { location: 'Room 4', buffers: { prepMin: 15, travelMin: 20, recoveryMin: 15 } }),
  fixedEvent('clash', 'Call with Aiko', `${TODAY}T11:00:00Z`, `${TODAY}T12:00:00Z`),
  fixedEvent('maybe', 'Gallery opening', '2026-12-10T18:00:00Z', '2026-12-10T20:00:00Z', { isTentative: true, colorHex: '#E684A7' }),
  {
    ...fixedEvent('dinner', 'Dinner in Kyoto', '', ''),
    timeMode: { kind: 'floatingLocal', startLocal: '2026-12-09T19:00:00', endLocal: '2026-12-09T21:00:00', originTz: 'Asia/Tokyo' },
  },
  { ...fixedEvent('trip', 'Japan Trip', '', ''), kind: 'context', timeMode: { kind: 'allDay', startDate: '2026-12-09', endDate: '2026-12-17' } },
  { ...fixedEvent('birthday', 'Mom’s birthday', '', ''), timeMode: { kind: 'allDay', startDate: '2026-12-11', endDate: '2026-12-11' } },
  { ...fixedEvent('gift', 'Buy a gift', '', ''), kind: 'task', timeMode: { kind: 'unscheduled' } },
];

async function look(page: Page, name: string): Promise<void> {
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot(`${name}.png`);
}

for (const theme of ['yozora', 'asazora']) {
  const open = (page: Page, viewMode: string, tbdDrawerOpen = false) =>
    openApp(page, { snapshot: { version: 1, items }, preferences: { theme, viewMode, tbdDrawerOpen } });

  for (const view of ['day', 'week', 'month', 'year']) {
    test(`${view} view, ${theme}`, async ({ page }) => {
      await open(page, view);
      await look(page, `${view}-${theme}`);
    });
  }

  test(`an open event, ${theme}`, async ({ page }) => {
    await open(page, 'day');
    await openCard(page, /^Design review/);
    await expect(page.getByText('Inspect & Edit')).toBeVisible();
    await look(page, `event-${theme}`);
  });

  test(`Quick Add, ${theme}`, async ({ page }) => {
    await open(page, 'day');
    await page.getByRole('button', { name: 'Quick Add' }).click();
    await page.getByPlaceholder('Dentist Thu 2pm 1h +25m drive floating').fill('Dentist Thu 2pm 1h +25m drive');
    await look(page, `quick-add-${theme}`);
  });

  test(`settings, ${theme}`, async ({ page }) => {
    await open(page, 'day');
    await topbarAction(page, 'Open settings');
    await expect(page.getByRole('button', { name: 'Close Settings' })).toBeFocused();
    await look(page, `settings-${theme}`);
  });
}
