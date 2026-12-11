import { expect, test } from '@playwright/test';
import { fixedEvent, openApp, openCard, sharedLayer } from './fixtures';

const snapshot = {
  version: 1,
  layers: [sharedLayer('trip', 'Japan Trip', 'viewer'), sharedLayer('aiko-work', 'Aiko (work)', 'free_busy')],
  items: [
    fixedEvent('trip-1', 'Shinkansen to Kyoto', '2026-12-08T12:00:00Z', '2026-12-08T13:00:00Z', { calendarId: 'trip' }),
    fixedEvent('busy-1', 'Confidential 1:1', '2026-12-08T14:00:00Z', '2026-12-08T15:00:00Z', {
      calendarId: 'aiko-work',
      notes: 'secret notes',
      location: 'Room 9',
    }),
    fixedEvent('weekly', 'Weekly Tokyo sync', '2026-12-08T09:00:00Z', '2026-12-08T09:30:00Z', {
      rrule: 'FREQ=WEEKLY',
      originTz: 'Asia/Tokyo',
      recurrenceTzMode: 'origin',
    }),
  ],
};

test('busy-only events show just "Busy" and never leak details', async ({ page }) => {
  await openApp(page, { snapshot });
  await expect(page.getByRole('button', { name: /^Busy 14:00 to 15:00/ }).first()).toBeVisible();
  await expect(page.getByText('Confidential 1:1')).toHaveCount(0);
  await expect(page.getByText('secret notes')).toHaveCount(0);
  await expect(page.getByText('Room 9')).toHaveCount(0);
});

test('events in a view-only shared calendar are marked read-only and cannot be edited', async ({ page }) => {
  await openApp(page, { snapshot });
  const card = page.getByRole('button', { name: /Shinkansen to Kyoto 12:00 to 13:00, read-only/ }).first();
  await expect(card).toBeVisible();
  await card.click();
  await expect(page.getByTestId('inspector-readonly-banner')).toBeVisible();
});

test('an occurrence of a repeating event exposes the series "Fluid timezone" switch, and it sticks', async ({ page }) => {
  await openApp(page, { snapshot });
  await openCard(page, /^Weekly Tokyo sync/);
  const block = page.getByTestId('inspector-recurrence-tz');
  await expect(block).toContainText('Origin timezone: Asia/Tokyo');
  await expect(block).toContainText('Applies to every occurrence in this series');
  const fluid = page.getByTestId('toggle-fluid-timezone');
  await expect(fluid).toHaveAttribute('aria-checked', 'false');
  await fluid.click();
  await expect(fluid).toHaveAttribute('aria-checked', 'true');
  await expect(block).toContainText('Following your current location');

  // Saved to the series itself: still fluid after a reload.
  await page.reload();
  await openCard(page, /^Weekly Tokyo sync/);
  await expect(page.getByTestId('toggle-fluid-timezone')).toHaveAttribute('aria-checked', 'true');
});

test('the fluid switch is disabled for a series in a view-only calendar', async ({ page }) => {
  const viewOnly = {
    ...snapshot,
    items: [
      fixedEvent('trip-weekly', 'Trip check-in', '2026-12-08T10:00:00Z', '2026-12-08T10:30:00Z', {
        calendarId: 'trip',
        rrule: 'FREQ=WEEKLY',
        originTz: 'Asia/Tokyo',
      }),
    ],
  };
  await openApp(page, { snapshot: viewOnly });
  await openCard(page, /^Trip check-in/);
  await expect(page.getByTestId('toggle-fluid-timezone')).toHaveAttribute('aria-disabled', 'true');
});
