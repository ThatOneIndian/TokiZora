import { expect, test } from '@playwright/test';
import { BACKUP_PREFIX, SNAPSHOT_KEY, fixedEvent, openApp, storageKeys, topbarAction } from './fixtures';

test('unreadable saved data shows a recovery notice, is backed up, and is not replaced by the demo', async ({ page }) => {
  const futureFormat = JSON.stringify({
    version: 1,
    items: [fixedEvent('real-1', 'My real meeting', '2026-12-08T15:00:00Z', '2026-12-08T16:00:00Z')],
    layers: [{ id: 'trip', name: 'Japan Trip', sharing: { ownerId: 'o', ownerDisplayName: 'O', myRole: 'superadmin', members: [] }, subscription: { showOnHome: true, muted: false } }],
  });
  await openApp(page, { snapshot: futureFormat });

  await expect(page.getByText("Couldn't open your saved calendar")).toBeVisible();
  await expect(page.getByText(/kept safely in a backup/)).toBeVisible();
  await expect(page.getByRole('button', { name: /Hoshizora Design Review/ })).toHaveCount(0);

  const backups = (await storageKeys(page)).filter((k) => k.startsWith(BACKUP_PREFIX));
  expect(backups).toHaveLength(1);
  const saved = await page.evaluate(
    ([b, s]) => ({ backup: localStorage.getItem(b), main: localStorage.getItem(s) }),
    [backups[0], SNAPSHOT_KEY],
  );
  expect(saved.backup).toBe(futureFormat);
  expect(saved.main).toBe(futureFormat);
});

test('one event with a damaged date is left out alone, listed in Settings, and can be deleted', async ({ page }) => {
  const at = { startLocal: '2026-12-08T09:00:00', endLocal: '2026-12-08T10:00:00' };
  await openApp(page, {
    snapshot: {
      version: 1,
      items: [
        { ...fixedEvent('bad', 'Broken lunch', '', ''), timeMode: { kind: 'floatingLocal', ...at, startLocal: 'next Tuesday' } },
        { ...fixedEvent('bad-2', 'Broken series', '', ''), timeMode: { kind: 'floatingLocal', ...at }, rrule: 'FREQ=SOMETIMES' },
        fixedEvent('good', 'Good meeting', '2026-12-08T15:00:00Z', '2026-12-08T16:00:00Z'),
      ],
    },
    preferences: { tbdDrawerOpen: false },
  });
  await expect(page.getByRole('button', { name: /^Good meeting/ })).toBeVisible();
  await expect(page.getByText('2 items can’t be shown')).toBeVisible();

  await topbarAction(page, 'Open settings');
  const section = page.getByTestId('damaged-section');
  await section.getByRole('button', { name: 'Delete Broken lunch' }).click();
  await expect(section.getByText('Broken lunch')).toHaveCount(0);
  await section.getByRole('button', { name: 'Delete Broken series' }).click();
  await expect(section).toHaveCount(0);
});
