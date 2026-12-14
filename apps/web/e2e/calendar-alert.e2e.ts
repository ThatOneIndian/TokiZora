import { expect, test } from '@playwright/test';
import { hostCalls, installDesktopHost } from './desktopHost';
import { openApp, topbarAction } from './fixtures';

const WORK = { id: 'work', name: 'Work', subscription: { showOnHome: true, muted: false, alertLeadMin: 30 } };
const HOME = { id: 'home', name: 'Home', subscription: { showOnHome: true, muted: false } };

test('a calendar has its own alert, and going back to Settings removes the stored value', async ({ page }) => {
  await installDesktopHost(page, { layers: [WORK, HOME] });
  await openApp(page);
  await topbarAction(page, 'Open calendars and layers');
  const work = page.getByTestId('alert-work');
  await expect(work.getByRole('button', { name: 'Alert for Work: 30 min early' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('alert-home').getByRole('button', { name: 'Alert for Home: As in Settings' })).toHaveAttribute('aria-selected', 'true');

  await work.getByRole('button', { name: 'Alert for Work: As in Settings' }).click();
  await expect(work.getByRole('button', { name: 'Alert for Work: As in Settings' })).toHaveAttribute('aria-selected', 'true');
  const sent = (await hostCalls(page)).filter((c) => c.cmd === 'tokizora_apply_command').map((c) => c.args.command);
  expect(sent.at(-1)).toMatchObject({ kind: 'setLayerSubscription', layerId: 'work', subscription: { alertLeadMin: null } });
});

test('the web, which has no alerts, shows no alert row', async ({ page }) => {
  await openApp(page);
  await topbarAction(page, 'Open calendars and layers');
  await expect(page.getByTestId('calendars-sheet')).toBeVisible();
  await expect(page.locator('[data-testid^="alert-"]')).toHaveCount(0);
});
