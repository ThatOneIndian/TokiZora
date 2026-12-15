import { expect, type Page } from '@playwright/test';
import { createDemoSeed } from '../src/__tests__/fixtures/demoSeed';

export const SNAPSHOT_KEY = 'tokizora.v1.snapshot';
export const PREFERENCES_KEY = 'tokizora.v1.preferences';
export const BACKUP_PREFIX = 'tokizora.v1.snapshot.backup.';
/** Fixed "now" so the demo calendar (anchored to today) and injected events line up. */
export const NOW = new Date('2026-12-08T17:00:00Z');
export const TODAY = '2026-12-08';

type Json = Record<string, unknown>;

export function fixedEvent(id: string, title: string, startUtc: string, endUtc: string, extra: Json = {}): Json {
  return {
    id,
    kind: 'event',
    title,
    timeMode: { kind: 'fixedUtc', startUtc, endUtc },
    syncState: 'clean',
    ...extra,
  };
}

export function sharedLayer(id: string, name: string, myRole: string): Json {
  return {
    id,
    name,
    sharing: { ownerId: 'friend-1', ownerDisplayName: 'Aiko', myRole, members: [] },
    subscription: { showOnHome: true, muted: false },
  };
}

/** A busy sample calendar around `TODAY`, saved as the app saves it. */
export function demoSnapshot(): Json {
  return { version: 1, items: createDemoSeed(TODAY) };
}

/**
 * Seeds localStorage once per test (not on later reloads), then opens the app with a fixed
 * clock. With no `snapshot` the app opens on the demo calendar, except with `setup` (a first run);
 * `snapshot: null` means "first run": nothing saved.
 */
export async function openApp(
  page: Page,
  opts: {
    snapshot?: string | Json | null;
    preferences?: Json;
    storage?: Record<string, string>;
    /** Leave first-run setup to appear (it is marked as seen otherwise, so it never covers other tests). */
    setup?: boolean;
  } = {},
): Promise<void> {
  await page.clock.setFixedTime(NOW);
  const seed = {
    snapshot:
      opts.snapshot === null || (opts.snapshot === undefined && opts.setup)
        ? null
        : opts.snapshot === undefined
          ? JSON.stringify(demoSnapshot())
          : typeof opts.snapshot === 'string'
            ? opts.snapshot
            : JSON.stringify(opts.snapshot),
    preferences: JSON.stringify({ viewTz: 'UTC', secondaryTimeZones: [], viewMode: 'week', ...opts.preferences }),
    keys: { snap: SNAPSHOT_KEY, prefs: PREFERENCES_KEY },
    extra: { ...(opts.setup ? {} : { 'tokizora.v1.setupSeen': '1' }), ...(opts.storage ?? {}) },
  };
  await page.addInitScript((s) => {
    if (sessionStorage.getItem('__tokizora_e2e_seeded')) return;
    sessionStorage.setItem('__tokizora_e2e_seeded', '1');
    localStorage.clear();
    if (s.snapshot !== null) localStorage.setItem(s.keys.snap, s.snapshot);
    localStorage.setItem(s.keys.prefs, s.preferences);
    for (const [k, v] of Object.entries(s.extra)) localStorage.setItem(k, v);
  }, seed);
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Quick Add' })).toBeVisible();
  // Let web fonts and the grid's initial scroll settle so clicks land where they aim.
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
}

/** Clicks a TopBar action directly, or through the narrow-screen "More" menu. */
export async function topbarAction(page: Page, label: string): Promise<void> {
  const direct = page.getByRole('button', { name: label, exact: true });
  // Right after a load or reload, wait until the top bar is drawn, in whichever form it has.
  await expect(direct.first().or(page.getByTestId('topbar-more'))).toBeVisible();
  if (await direct.first().isVisible().catch(() => false)) {
    await direct.first().click();
    return;
  }
  await page.getByTestId('topbar-more').click();
  const menu = page.getByTestId('topbar-more-menu');
  await expect(menu).toBeVisible();
  await menu.getByRole('button', { name: new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') }).first().click();
}

export function storageKeys(page: Page): Promise<string[]> {
  return page.evaluate(() => Object.keys(localStorage));
}

/**
 * Opens an event card. Hovering reveals the card's nudge controls (a re-render under the
 * pointer), so hover first and let it settle, as a real mouse would, before clicking.
 */
export async function openCard(page: Page, name: RegExp): Promise<void> {
  const card = page.getByRole('button', { name }).first();
  await card.hover();
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  await card.click();
}
