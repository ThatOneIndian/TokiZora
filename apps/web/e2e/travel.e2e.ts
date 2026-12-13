import { expect, test, type Page } from '@playwright/test';
import { NOW, fixedEvent, openApp, openCard, sharedLayer, topbarAction } from './fixtures';

// These assert times as HH:MM, so they run on a 24-hour, Monday-first device; en-US is covered in week-and-clock.e2e.ts.
test.use({ locale: 'en-GB' });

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
  // Never clipped to "✦ a…", even in narrow phone columns.
  expect(await badge.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);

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

const undo = (page: Page) => page.keyboard.press('ControlOrMeta+z');
const redo = (page: Page) => page.keyboard.press('ControlOrMeta+Shift+z');

test('Undo of an event move re-plans: the estimate is correct, not "out of date"', async ({ page }) => {
  await openApp(page, { snapshot });
  await enableInSettings(page, '1 Home Street, Tokyo');
  await enableOnEvent(page, /^Kichijoji Dinner/);
  const line = page.getByTestId('travel-estimate-line');
  await expect(line).toContainText('estimated (demo)');
  await closeInspector(page);

  await openCard(page, /^Kichijoji Dinner/);
  await page.getByPlaceholder('09:00').fill('18:15');
  await page.getByPlaceholder('10:00').fill('19:15');
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await expect(page.getByRole('button', { name: /^Kichijoji Dinner 18:15/ }).first()).toBeVisible();
  await page.waitForTimeout(600); // background re-plan after the move
  await undo(page);
  await expect(page.getByRole('button', { name: /^Kichijoji Dinner 18:00/ }).first()).toBeVisible();

  await openCard(page, /^Kichijoji Dinner/);
  await expect(line).toHaveText(/estimated \(demo\)$/);
  await expect(line).not.toContainText('out of date');
});

test('enable, Undo, Redo: the estimate comes back without waiting for the 10-minute loop', async ({ page }) => {
  await openApp(page, { snapshot });
  await enableInSettings(page, '1 Home Street, Tokyo');
  await enableOnEvent(page, /^Kichijoji Dinner/);
  await expect(page.getByTestId('travel-estimate-line')).toContainText('estimated (demo)');
  await closeInspector(page);
  await expect(page.getByTestId('travel-auto-badge')).toHaveCount(1);

  await undo(page);
  await expect(page.getByTestId('travel-auto-badge')).toHaveCount(0);
  await page.waitForTimeout(600);
  await expect(page.getByTestId('travel-auto-badge')).toHaveCount(0);

  await redo(page);
  await expect(page.getByTestId('travel-auto-badge')).toHaveCount(1);
  await openCard(page, /^Kichijoji Dinner/);
  await expect(page.getByTestId('travel-estimate-line')).toHaveText(/estimated \(demo\)$/);
});

test('Undo after Refresh restores the previous estimate and it sticks', async ({ page }) => {
  await openApp(page, { snapshot });
  await enableInSettings(page, '1 Home Street, Tokyo');
  await enableOnEvent(page, /^Kichijoji Dinner/);
  const line = page.getByTestId('travel-estimate-line');
  await expect(line).toContainText('estimated (demo)');
  const before = await line.textContent();
  // The e2e clock is frozen; move it so the refreshed estimate really differs (one undoable step).
  await page.clock.setFixedTime(new Date(NOW.getTime() + 60_000));
  await page.getByTestId('travel-refresh').click();
  await expect(page.getByTestId('travel-error')).toHaveCount(0);
  await closeInspector(page);
  await expect(page.getByRole('button', { name: 'Undo last action' })).toBeVisible();

  await undo(page);
  await expect(page.getByText(/Undid: .*travel/i)).toBeVisible();
  await page.waitForTimeout(800);
  await openCard(page, /^Kichijoji Dinner/);
  await expect(page.getByTestId('toggle-item-travel')).toHaveAttribute('aria-checked', 'true');
  await expect(line).toHaveText(before!);
});

test('Inspector: only the chosen mode and origin look selected, and both rows are labelled', async ({ page }) => {
  await openApp(page, { snapshot });
  await enableInSettings(page, '1 Home Street, Tokyo');
  await enableOnEvent(page, /^Kichijoji Dinner/);
  await expect(page.getByTestId('travel-mode-label')).toHaveText('Travel by');
  await expect(page.getByTestId('travel-origin-label')).toHaveText('Leaving from');

  const bg = (id: string) => page.getByTestId(id).evaluate((el) => getComputedStyle(el).backgroundColor);
  for (const group of [
    ['travel-mode-driving', 'travel-mode-transit', 'travel-mode-walking', 'travel-mode-cycling'],
    ['travel-origin-auto', 'travel-origin-home', 'travel-origin-work', 'travel-origin-custom'],
  ]) {
    const selected: string[] = [];
    for (const id of group) {
      if ((await page.getByTestId(id).getAttribute('aria-selected')) === 'true') selected.push(id);
    }
    expect(selected).toHaveLength(1);
    const colors = await Promise.all(group.map(bg));
    const distinct = group.filter((id, i) => id !== selected[0] && colors[i] !== colors[group.indexOf(selected[0])]);
    expect(distinct).toHaveLength(3);
  }
  await page.getByTestId('travel-mode-walking').click();
  await expect(page.getByTestId('travel-mode-walking')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('travel-mode-transit')).toHaveAttribute('aria-selected', 'false');
  expect(await bg('travel-mode-transit')).not.toBe(await bg('travel-mode-walking'));

  // Settings default-mode chips follow the same rule.
  await closeInspector(page);
  await openSettings(page);
  const modes = ['driving', 'transit', 'walking', 'cycling'].map((m) => `travel-default-mode-${m}`);
  const colors = await Promise.all(modes.map(bg));
  expect(new Set(colors).size).toBe(2);
});

for (const how of ['inspector-close', 'inspector-cancel'] as const) {
  test(`Inspector ${how === 'inspector-close' ? '✕' : 'Cancel'} closes the sheet and discards an unsaved title edit`, async ({ page }) => {
    await openApp(page, { snapshot });
    await openCard(page, /^Kichijoji Dinner/);
    const title = page.getByPlaceholder('Event or task title');
    await title.fill('Unsaved rename');
    const close = page.getByTestId(how);
    await expect(close).toBeVisible();
    if (how === 'inspector-close') {
      await expect(close).toHaveAccessibleName('Close');
    }
    await close.click();
    await expect(title).toBeHidden();
    await expect(page.getByRole('button', { name: /^Kichijoji Dinner/ }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: /^Unsaved rename/ })).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole('button', { name: /^Unsaved rename/ })).toHaveCount(0);
  });
}

test('recurring occurrence: a typed custom address is flushed once on close and keys the series plan', async ({ page }) => {
  await openApp(page, {
    snapshot: {
      version: 1,
      items: [
        fixedEvent('weekly', 'Weekly Sync', '2026-12-09T15:00:00Z', '2026-12-09T16:00:00Z', {
          location: 'Hoshizora Studio',
          rrule: 'FREQ=WEEKLY',
        }),
      ],
    },
  });
  await enableInSettings(page, '1 Home Street, Tokyo');
  await enableOnEvent(page, /^Weekly Sync/);
  await expect(page.getByTestId('travel-estimate-line')).toContainText('estimated (demo)');
  await page.getByTestId('travel-origin-custom').click();
  const field = page.getByTestId('travel-custom-address');
  await field.fill('9 Typed Lane'); // no blur, no Enter
  await page.getByTestId('inspector-close').click();
  await expect(page.getByTestId('inspector-travel')).toBeHidden();

  await openCard(page, /^Weekly Sync/);
  await expect(page.getByTestId('travel-custom-address')).toHaveValue('9 Typed Lane');
  await expect(page.getByTestId('travel-origin-custom')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('travel-estimate-line')).toContainText('From 9 Typed Lane');
  await closeInspector(page);

  // Exactly one undoable step: one Undo reverts the address, the next turns travel off.
  await undo(page);
  await openCard(page, /^Weekly Sync/);
  await expect(page.getByTestId('toggle-item-travel')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('travel-origin-custom')).toHaveAttribute('aria-selected', 'false');
  await closeInspector(page);
  await undo(page);
  await openCard(page, /^Weekly Sync/);
  await expect(page.getByTestId('toggle-item-travel')).toHaveAttribute('aria-checked', 'false');
});
