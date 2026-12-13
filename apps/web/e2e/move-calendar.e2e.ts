import { expect, test } from '@playwright/test';
import { fixedEvent, openApp, sharedLayer } from './fixtures';

test('an event can move to another calendar, a repeating one cannot', async ({ page }) => {
  await openApp(page, {
    snapshot: {
      version: 1,
      layers: [sharedLayer('trip', 'Japan Trip', 'owner')],
      items: [
        fixedEvent('museum', 'Museum', '2026-12-08T10:00:00Z', '2026-12-08T12:00:00Z'),
        fixedEvent('class', 'Class', '2026-12-08T14:00:00Z', '2026-12-08T15:00:00Z', { calendarId: 'trip', rrule: 'FREQ=WEEKLY' }),
      ],
    },
    preferences: { tbdDrawerOpen: false },
  });
  const open = (title: string) => page.getByText(title, { exact: true }).first().click();
  const trip = page.getByTestId('inspector-layer-trip');
  await open('Museum');
  await trip.click();
  await page.getByRole('button', { name: 'Save Changes', exact: true }).click();
  await expect(trip).toHaveCount(0);

  await open('Museum');
  await expect(trip).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Escape');
  await open('Class');
  await expect(page.getByText('Japan Trip').first()).toBeVisible();
  await expect(trip).toHaveCount(0);
});
