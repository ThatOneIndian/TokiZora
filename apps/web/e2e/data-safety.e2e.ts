import { expect, test } from '@playwright/test';
import { BACKUP_PREFIX, SNAPSHOT_KEY, fixedEvent, openApp, storageKeys } from './fixtures';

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
