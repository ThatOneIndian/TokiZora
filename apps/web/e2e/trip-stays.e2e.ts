import { expect, test } from '@playwright/test';
import { fixedEvent, openApp, TODAY } from './fixtures';

test.use({ locale: 'en-GB' });

const trip = {
  ...fixedEvent('trip', 'Kyoto', '', ''),
  kind: 'context' as const,
  timeMode: { kind: 'allDay' as const, startDate: TODAY, endDate: '2026-12-11' },
};
const hotel = {
  ...fixedEvent('hotel', 'Hotel Gracery', '', ''),
  timeMode: { kind: 'allDay' as const, startDate: '2026-12-09', endDate: '2026-12-11' },
  tripId: 'trip',
  tripRole: 'lodging' as const,
};
const flight = fixedEvent('flight', 'NH 105', '2026-12-08T18:30:00Z', '2026-12-09T06:20:00Z', {
  tripId: 'trip',
  tripRole: 'transit',
  zones: ['America/Los_Angeles', 'Asia/Tokyo'],
});
const museum = fixedEvent('museum', 'Museum', '2026-12-12T10:00:00Z', '2026-12-12T12:00:00Z');

test('A trip shows its stays and journeys, takes an item from the list and shares as text', async ({ page }) => {
  await openApp(page, {
    snapshot: { version: 1, items: [trip, hotel, flight, museum] },
    preferences: { tbdDrawerOpen: false },
  });
  await page.getByRole('button', { name: 'Context: Kyoto' }).first().click();
  const sheet = page.getByTestId('trip-sheet');
  await expect(sheet.getByTestId('trip-day-2026-12-09').getByTestId('trip-stay')).toContainText('Check in · Hotel Gracery');
  await expect(sheet.getByTestId('trip-day-2026-12-08')).toContainText('→');

  await sheet.getByTestId('trip-add-toggle').click();
  await sheet.getByTestId('trip-pick-input').fill('muse');
  await sheet.getByTestId('trip-pick').click();
  await expect(sheet.getByTestId('trip-outside')).toContainText('Museum');

  await sheet.getByTestId('trip-share').click();
  await sheet.getByTestId('trip-copy-text').click();
  await expect(page.getByText('Copied')).toBeVisible();
  const download = page.waitForEvent('download');
  await sheet.getByTestId('trip-save-markdown').click();
  expect((await download).suggestedFilename()).toBe('Kyoto.md');
});

test('The form puts an item on a trip and sets where a journey goes', async ({ page }) => {
  await openApp(page, { snapshot: { version: 1, items: [trip, museum] }, preferences: { tbdDrawerOpen: false } });
  await page.getByRole('button', { name: 'Context: Kyoto' }).first().click();
  await page.getByTestId('trip-sheet').getByTestId('trip-add-toggle').click();
  await page.getByTestId('trip-sheet').getByTestId('trip-new').click();
  const form = page.getByTestId('inspector-trip');
  await expect(form.getByRole('button', { name: 'Kyoto' })).toHaveAttribute('aria-selected', 'true');
  await form.getByTestId('trip-role-transit').click();
  await form.getByRole('button', { name: 'Leaves in Los Angeles (LA)' }).click();
  await form.getByRole('button', { name: 'Arrives in Tokyo (JST)' }).click();
  await page.getByPlaceholder(/title/i).first().fill('NH 106');
  await page.getByRole('button', { name: 'Create Item', exact: true }).click();
  await expect(page.getByTestId('trip-sheet').getByTestId('trip-day-2026-12-08')).toContainText('→');
});
