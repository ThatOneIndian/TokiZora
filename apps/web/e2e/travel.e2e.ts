import { expect, test, type Page } from '@playwright/test';
import { fixedEvent, openApp, openCard, sharedLayer, topbarAction } from './fixtures';

/** Wed 2026-12-09 is inside the week of the fixed "now" (Tue 2026-12-08 17:00Z). */
const items = [
  fixedEvent('review', 'Hoshizora Design Review', '2026-12-09T15:00:00Z', '2026-12-09T16:00:00Z', {
    location: 'Hoshizora Studio',
  }),
  fixedEvent('dinner', 'Kichijoji Dinner', '2026-12-09T18:00:00Z', '2026-12-09T19:00:00Z', {
    location: 'Kichijoji Cafe',
  }),
];
const snapshot = { version: 1, items };

async function openSettings(page: Page) {
  await topbarAction(page, 'Open settings');
  await expect(page.getByTestId('settings-sheet')).toBeVisible();
}

/** Types an address and leaves the field the way a user would (Tab = blur). */
async function setHome(page: Page, address: string) {
  const field = page.getByTestId('travel-home-address');
  await field.fill(address);
  await field.press('Tab');
}

async function enableInSettings(page: Page, home: string | null) {
  await openSettings(page);
  const toggle = page.getByTestId('toggle-auto-travel');
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  // Transit keeps even short trips tall enough for the grid caption.
  await page.getByTestId('travel-default-mode-transit').click();
  if (home) {
    await setHome(page, home);
  }
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('settings-sheet')).toBeHidden();
}

async function enableOnEvent(page: Page, name: RegExp) {
  await openCard(page, name);
  const toggle = page.getByTestId('toggle-item-travel');
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
}

async function closeInspector(page: Page) {
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('inspector-travel')).toBeHidden();
}

test('Settings: Auto travel time is off by default and says the estimates are a demo', async ({ page }) => {
  await openApp(page, { snapshot });
  await openSettings(page);
  await expect(page.getByTestId('toggle-auto-travel')).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByTestId('travel-provider-line')).toContainText('Demo estimates — live maps coming soon');
  await expect(page.getByTestId('travel-default-mode-driving')).toHaveAttribute('aria-selected', 'true');
});

test('enable in Settings + Inspector: estimate line, ✦ auto badge, persists across reload', async ({ page }) => {
  await openApp(page, { snapshot });
  await expect(page.getByTestId('travel-auto-badge')).toHaveCount(0);
  await enableInSettings(page, '1 Home Street, Tokyo');

  await enableOnEvent(page, /^Kichijoji Dinner/);
  // Auto origin: the previous located event that day.
  const line = page.getByTestId('travel-estimate-line');
  await expect(line).toContainText('by transit');
  await expect(line).toContainText('From Hoshizora Design Review');
  await expect(line).toContainText('estimated (demo)');
  await expect(line).toContainText(/~\d+ min/);
  // The manual travel field is read-only while auto is on.
  await expect(page.getByTestId('travel-manual-readonly')).toContainText('✦ auto');
  await expect(page.getByRole('button', { name: 'Increase Travel buffer' })).toHaveCount(0);

  await closeInspector(page);
  const badge = page.getByTestId('travel-auto-badge');
  await expect(badge).toHaveCount(1);
  await expect(badge).toContainText('✦ auto');

  await page.reload();
  await expect(page.getByTestId('travel-auto-badge')).toHaveCount(1);
  await openCard(page, /^Kichijoji Dinner/);
  await expect(page.getByTestId('toggle-item-travel')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('travel-estimate-line')).toContainText('estimated (demo)');
});

test('one Undo turns auto travel off and it stays off (no hidden re-fetch)', async ({ page }) => {
  await openApp(page, { snapshot });
  await enableInSettings(page, '1 Home Street, Tokyo');
  await enableOnEvent(page, /^Kichijoji Dinner/);
  await expect(page.getByTestId('travel-estimate-line')).toBeVisible();
  await closeInspector(page);
  await expect(page.getByTestId('travel-auto-badge')).toHaveCount(1);

  await page.getByRole('button', { name: 'Undo last action' }).click();
  await expect(page.getByTestId('travel-auto-badge')).toHaveCount(0);
  await page.waitForTimeout(800); // longer than the re-plan debounce
  await expect(page.getByTestId('travel-auto-badge')).toHaveCount(0);

  await openCard(page, /^Kichijoji Dinner/);
  await expect(page.getByTestId('toggle-item-travel')).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByTestId('travel-estimate-line')).toHaveCount(0);
});

test('Refresh re-requests the estimate without errors and keeps the line', async ({ page }) => {
  await openApp(page, { snapshot });
  await enableInSettings(page, '1 Home Street, Tokyo');
  await enableOnEvent(page, /^Kichijoji Dinner/);
  const line = page.getByTestId('travel-estimate-line');
  await expect(line).toContainText('estimated (demo)');
  const before = await line.textContent();
  await page.getByTestId('travel-refresh').click();
  await expect(page.getByTestId('travel-error')).toHaveCount(0);
  await expect(line).toHaveText(before!);
  await expect(page.getByTestId('toggle-item-travel')).toHaveAttribute('aria-checked', 'true');
});

test('missing addresses show calm hints instead of an estimate', async ({ page }) => {
  await openApp(page, { snapshot });
  await enableInSettings(page, null);
  await enableOnEvent(page, /^Hoshizora Design Review/);
  await expect(page.getByTestId('travel-hint-home')).toContainText('Add a home address');
  await expect(page.getByTestId('travel-estimate-line')).toHaveCount(0);
  // Manual minutes stay visible (read-only) until an estimate exists.
  await expect(page.getByTestId('travel-manual-value')).toContainText(/\d+m/);
  await expect(page.getByTestId('travel-manual-value')).not.toContainText('auto');

  await page.getByTestId('travel-origin-work').click();
  await expect(page.getByTestId('travel-hint-work')).toContainText('Add a work address in Settings');
  await expect(page.getByTestId('travel-hint-home')).toHaveCount(0);
});

test('an address being typed survives closing Settings with Escape; focus stays visible', async ({ page }) => {
  await openApp(page, { snapshot });
  await openSettings(page);
  await page.getByTestId('toggle-auto-travel').click();
  const field = page.getByTestId('travel-home-address');
  await field.click();
  const ring = await field.evaluate((el) => {
    const s = getComputedStyle(el);
    return { style: s.outlineStyle, width: s.outlineWidth };
  });
  expect(ring.style).toBe('solid');
  expect(parseFloat(ring.width)).toBeGreaterThanOrEqual(2);
  await field.fill('9 Typed Lane');
  await page.keyboard.press('Escape'); // no blur, no Enter
  await expect(page.getByTestId('settings-sheet')).toBeHidden();

  await openSettings(page);
  await expect(page.getByTestId('travel-home-address')).toHaveValue('9 Typed Lane');
});

test('shared calendars: a viewer can plan their own travel; free/busy items get no travel UI', async ({ page }) => {
  await openApp(page, {
    snapshot: {
      version: 1,
      travelSettings: { enabled: true, defaultMode: 'transit', homeAddress: '1 Home Street', workAddress: null },
      layers: [sharedLayer('trip', 'Japan Trip', 'viewer'), sharedLayer('aiko-work', 'Aiko (work)', 'free_busy')],
      items: [
        fixedEvent('trip-1', 'Shinkansen to Kyoto', '2026-12-09T12:00:00Z', '2026-12-09T13:00:00Z', {
          calendarId: 'trip',
          location: 'Tokyo Station',
        }),
        fixedEvent('busy-1', 'Confidential 1:1', '2026-12-09T14:00:00Z', '2026-12-09T15:00:00Z', {
          calendarId: 'aiko-work',
          location: 'Room 9',
        }),
      ],
    },
  });

  await openCard(page, /^Shinkansen to Kyoto/);
  await expect(page.getByTestId('inspector-readonly-banner')).toBeVisible();
  const toggle = page.getByTestId('toggle-item-travel');
  await expect(toggle).not.toHaveAttribute('aria-disabled', 'true');
  await toggle.click();
  await expect(page.getByTestId('travel-estimate-line')).toContainText('From home');
  await expect(page.getByTestId('travel-estimate-line')).toContainText('estimated (demo)');
  await closeInspector(page);
  await expect(page.getByTestId('travel-auto-badge')).toHaveCount(1);

  await openCard(page, /^Busy 14:00 to 15:00/);
  await expect(page.getByTestId('inspector-readonly-banner')).toContainText('Busy only');
  await expect(page.getByTestId('inspector-travel')).toHaveCount(0);
  await expect(page.getByText('Room 9')).toHaveCount(0);
});
