import { expect, test } from '@playwright/test';
import { fixedEvent, openApp, sharedLayer, topbarAction } from './fixtures';

const snapshot = {
  version: 1,
  items: [
    fixedEvent('a', 'Review', '2026-12-08T10:00:00Z', '2026-12-08T11:00:00Z', { calendarId: 'work' }),
    fixedEvent('b', 'Review', '2026-12-08T10:00:00Z', '2026-12-08T11:00:00Z', { calendarId: 'family' }),
  ],
  layers: [sharedLayer('work', 'Work', 'owner'), sharedLayer('family', 'Family', 'owner')],
};

test('The same event in two calendars is shown once with a strip, and Show every copy brings both back', async ({ page }) => {
  await openApp(page, { snapshot, preferences: { viewMode: 'day', tbdDrawerOpen: false } });
  const cards = page.getByRole('button', { name: /^Review/ });
  await expect(cards).toHaveCount(1);
  await expect(cards).toHaveAccessibleName(/, also in (Work|Family)$/);
  await expect(cards.getByTestId('copy-strip')).toHaveCount(1);

  await topbarAction(page, 'Open calendars and layers');
  await page.getByTestId('show-every-copy').click();
  await page.getByRole('button', { name: /^Close Calendars/ }).last().click();
  await expect(cards).toHaveCount(2);
  await expect(page.getByTestId('copy-strip')).toHaveCount(0);
});
