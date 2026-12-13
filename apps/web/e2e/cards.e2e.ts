import { expect, test } from '@playwright/test';
import { fixedEvent, openApp, openCard, sharedLayer } from './fixtures';

// These assert times as HH:MM, so they run on a 24-hour, Monday-first device; en-US is covered in week-and-clock.e2e.ts.
test.use({ locale: 'en-GB' });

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

test('event titles and locations are never sliced, whatever the event length', async ({ page }) => {
  const items = [15, 30, 45, 60, 90].map((min, i) => {
    const hour = 8 + i * 2;
    const end = new Date(Date.UTC(2026, 11, 8, hour, min)).toISOString().replace('.000', '');
    return fixedEvent(`len-${min}`, `Planning the long Kyoto itinerary ${min}`, `2026-12-08T${String(hour).padStart(2, '0')}:00:00Z`, end, {
      location: 'Omotesando Hills',
    });
  });
  await openApp(page, { snapshot: { version: 1, layers: [], items } });
  for (const min of [15, 30, 45, 60, 90]) {
    const card = page.getByRole('button', { name: new RegExp(`^Planning the long Kyoto itinerary ${min} `) }).first();
    await card.scrollIntoViewIfNeeded();
    const result = await card.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const title = el.querySelector('[data-testid="event-card-title"]')!.getBoundingClientRect();
      const place = Array.from(el.querySelectorAll('div')).find((d) => d.childElementCount === 0 && d.textContent === 'Omotesando Hills');
      const p = place?.getBoundingClientRect();
      const placeHidden = !p || p.left >= box.right - 1;
      return {
        titleFits: title.top >= box.top && title.bottom <= box.bottom && title.height >= 12 && title.width > 10,
        placeOk: placeHidden || p!.bottom <= box.bottom,
      };
    });
    expect(result, `${min} minute event`).toEqual({ titleFits: true, placeOk: true });
  }
});
