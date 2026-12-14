import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CORE_BRIDGE_TRANSPORT_METHODS,
  CoreBridge,
  SNAPSHOT_STORAGE_KEY,
  WasmCoreTransport,
  createMemoryStorage,
  toAsyncTransport,
  type CoreBridgeTransport,
  type SyncCoreBridgeTransport,
} from '../bridge';
import { createDemoSeed, DEFAULT_VIEW_TZ } from '../data/seed';
import { ASAZORA_TOKENS, YOZORA_TOKENS } from '../theme/tokens';
import { resolveThemeAccent, resolveThemeAccentText } from '../utils/accent';
import {
  DRAWER_DOCKED_WIDTH_PX,
  MIN_DAY_COLUMN_PX,
  planDrawerLayout,
  planGridWidth,
} from '../utils/gridWidth';
import { glassBlurStyle } from '../utils/webStyle';
import { computeToastExpiryMs, TOAST_MIN_VISIBLE_MS } from '../utils/toast';
import { MONDAY_24H } from './fixtures/locale';

const WEB_ROOT = resolve(__dirname, '../..');
const wasmBytes = readFileSync(resolve(__dirname, '../wasm/tokizora_wasm_bg.wasm'));
const ANCHOR_DATE = '2026-12-07';

function listFiles(dir: string, exts: string[]): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      return listFiles(full, exts);
    }
    return exts.some((e) => full.endsWith(e)) ? [full] : [];
  });
}

function channel(v: number): number {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}
function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}
function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe('CoreBridgeTransport', () => {
  const disposers: Array<() => void> = [];
  afterEach(() => {
    while (disposers.length > 0) {
      disposers.pop()?.();
    }
  });

  async function createTransport(storage = createMemoryStorage()): Promise<WasmCoreTransport> {
    const transport = await WasmCoreTransport.create({ readLocale: MONDAY_24H,
      wasmBytes,
      storage,
      seedItems: createDemoSeed(ANCHOR_DATE),
    });
    disposers.push(() => transport.dispose());
    return transport;
  }

  it('WasmCoreTransport exposes every method listed in docs/DESKTOP.md', async () => {
    const transport = await createTransport();
    const documented = [
      'getVersion', 'projectDay', 'projectRange', 'projectMonth', 'syncDeviceLocale', 'listHolidayCalendars', 'listItems', 'listUnscheduled', 'getItem',
      'listLayers', 'getEnginePreferences', 'getTravelState', 'planTravelRequests', 'applyTravelEstimates', 'parseQuickAdd', 'applyCommand', 'bulkShiftRemaining', 'importIcs', 'undo', 'redo', 'flushDueSync',
      'pendingSyncOperations', 'canUndo', 'canRedo', 'pendingSyncCount', 'nextSyncDeadlineMs',
      'exportSnapshot', 'exportSnapshotJson', 'reloadFromSnapshot', 'resetDemoData', 'getPreferences',
      'updatePreferences', 'dispose', 'searchItems', 'adjustTime', 'exportIcs', 'findTime', 'tripPlan', 'duplicateItem',
      'exportBackup', 'inspectBackup', 'restoreBackup', 'replacedBackup', 'ask',
    ];
    expect([...CORE_BRIDGE_TRANSPORT_METHODS].sort()).toEqual([...documented].sort());
    for (const method of documented) {
      expect(typeof (transport as unknown as Record<string, unknown>)[method]).toBe('function');
    }
  });

  it('works through the all-Promise adapter against the real engine (async-capable)', async () => {
    const storage = createMemoryStorage();
    const sync = await createTransport(storage);
    const asyncTransport = toAsyncTransport(sync);

    const parsed = await asyncTransport.parseQuickAdd(
      'Dentist Thu 2pm 1h +25m drive floating',
      '2026-12-07T09:00:00',
      DEFAULT_VIEW_TZ,
    );
    const before = (await asyncTransport.listItems()).length;
    const result = await asyncTransport.applyCommand(
      { kind: 'createItem', item: parsed.draft },
      1_000,
    );
    expect(result.canUndo).toBe(true);
    expect((await asyncTransport.listItems()).length).toBe(before + 1);
    // Quick-add drafts are local-only: not queued unless the engine preference is enabled.
    expect(await asyncTransport.pendingSyncCount()).toBe(0);

    // Mutation was persisted to storage by the transport itself.
    expect(storage.getItem(SNAPSHOT_STORAGE_KEY)).toContain('Dentist');

    const undone = await asyncTransport.undo(2_000);
    expect(undone).not.toBeNull();
    expect((await asyncTransport.listItems()).length).toBe(before);
    // Undo inside the 5s grace window cancels the pending external sync.
    expect(await asyncTransport.pendingSyncCount()).toBe(0);
    expect(await asyncTransport.canRedo()).toBe(true);
  });

  it('adapter turns synchronous throws into rejections and accepts real async transports', async () => {
    const sync = await createTransport();
    const asyncTransport = toAsyncTransport(sync);
    await expect(asyncTransport.projectDay('not-a-date', DEFAULT_VIEW_TZ)).rejects.toBeDefined();

    // A transport that is natively async (as a Tauri IPC transport would be) is lifted unchanged.
    const delayed: CoreBridgeTransport = new Proxy(sync as unknown as CoreBridgeTransport, {
      get(target, prop) {
        const value = (target as unknown as Record<string | symbol, unknown>)[prop];
        if (typeof value !== 'function') {
          return value;
        }
        return async (...args: unknown[]) => {
          await new Promise((r) => setTimeout(r, 1));
          return (value as (...a: unknown[]) => unknown).apply(target, args);
        };
      },
    });
    const lifted = toAsyncTransport(delayed);
    expect(typeof (await lifted.getVersion())).toBe('string');
    expect((await lifted.listUnscheduled()).length).toBeGreaterThan(0);
  });

  it('CoreBridge consumes the interface: every call goes through the injected transport', async () => {
    const sync = await createTransport();
    const calls: string[] = [];
    const spy = new Proxy(sync as SyncCoreBridgeTransport, {
      get(target, prop) {
        const value = (target as unknown as Record<string | symbol, unknown>)[prop];
        if (typeof value !== 'function') {
          return value;
        }
        return (...args: unknown[]) => {
          calls.push(String(prop));
          return (value as (...a: unknown[]) => unknown).apply(target, args);
        };
      },
    });
    const bridge = CoreBridge.fromTransport(spy);
    bridge.getVersion();
    bridge.projectRange('2026-12-07', '2026-12-13', DEFAULT_VIEW_TZ);
    bridge.canUndo();
    bridge.updatePreferences({ theme: 'asazora' });
    expect(bridge.getPreferences().theme).toBe('asazora');
    expect(calls).toEqual([
      'getVersion',
      'projectRange',
      'canUndo',
      'updatePreferences',
      'getPreferences',
    ]);

    bridge.dispose();
    const callsAtDispose = calls.length;
    expect(calls[callsAtDispose - 1]).toBe('dispose');
    expect(() => bridge.getVersion()).toThrow(/disposed/);
    // Calls after dispose never reach the transport.
    expect(calls.length).toBe(callsAtDispose);
  });

  it('keeps the CoreBridge.create(...) web path hydrating from localStorage-style storage', async () => {
    const storage = createMemoryStorage();
    const first = await CoreBridge.create({ readLocale: MONDAY_24H, wasmBytes, storage, seedItems: createDemoSeed(ANCHOR_DATE) });
    first.updatePreferences({ viewMode: 'month', theme: 'asazora' });
    first.bulkShiftRemaining('2026-12-07', 0, 30, DEFAULT_VIEW_TZ, 5_000);
    const shifted = first.exportSnapshotJson();
    first.dispose();

    const second = await CoreBridge.create({ readLocale: MONDAY_24H, wasmBytes, storage });
    expect(second.getPreferences().viewMode).toBe('month');
    expect(second.getPreferences().theme).toBe('asazora');
    expect(second.exportSnapshotJson()).toBe(shifted);
    second.dispose();
  });
});

describe('Hoshizora design tokens: contrast and exact values', () => {
  const contrast = contrastRatio;

  it('keeps the spec-exact Asazora canvas, card and ink tokens and Yozora canvas', () => {
    expect(ASAZORA_TOKENS.sky).toBe('#F6F5F0');
    expect(ASAZORA_TOKENS.elevated).toBe('#FFFFFF');
    expect(ASAZORA_TOKENS.textPrimary).toBe('#14162B');
    expect(YOZORA_TOKENS.sky).toBe('#0B0C1A');
    expect(YOZORA_TOKENS.surface).toBe('#101224');
    // Spec values stay for decorative use.
    expect(YOZORA_TOKENS.textMuted).toBe('#5B6282');
    expect(ASAZORA_TOKENS.textMuted).toBe('#8A90AB');
  });

  it('textTertiary (meaningful muted text) meets WCAG AA 4.5:1 on every surface in both themes', () => {
    for (const tokens of [YOZORA_TOKENS, ASAZORA_TOKENS]) {
      const surfaces = [tokens.sky, tokens.surface, tokens.elevated];
      // Glass cards sit on the card tone; the darkest Yozora glass tone is #1C2040-ish.
      if (tokens.mode === 'yozora') {
        surfaces.push('#1C2040');
      }
      for (const bg of surfaces) {
        expect(contrast(tokens.textTertiary, bg), `${tokens.mode} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('textSecondary and textPrimary meet AA on canvas and surface', () => {
    for (const tokens of [YOZORA_TOKENS, ASAZORA_TOKENS]) {
      for (const bg of [tokens.sky, tokens.surface]) {
        expect(contrast(tokens.textSecondary, bg)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(tokens.textPrimary, bg)).toBeGreaterThanOrEqual(7);
      }
    }
  });

  it('never uses the decorative textMuted token as a text colour in components', () => {
    const files = listFiles(join(WEB_ROOT, 'src/components'), ['.tsx']);
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      expect(source, file).not.toMatch(/color:\s*[^,\n]*tokens\.textMuted/);
      expect(source, file).not.toMatch(/tokens\.textMuted/);
    }
  });
});

describe('Toast auto-dismiss timing', () => {
  it('expires toasts with no pending sync after the minimum visible window', () => {
    expect(computeToastExpiryMs({ deadlineMs: null, createdAtMs: 10_000 })).toBe(
      10_000 + TOAST_MIN_VISIBLE_MS,
    );
  });

  it('keeps sync-grace toasts until their deadline plus a short tail', () => {
    const created = 10_000;
    const expiry = computeToastExpiryMs({ deadlineMs: created + 5_000, createdAtMs: created });
    expect(expiry).toBeGreaterThan(created + 5_000);
    expect(expiry).toBeLessThan(created + 6_000);
  });

  it('does not let an already-passed deadline dismiss a toast instantly', () => {
    const expiry = computeToastExpiryMs({ deadlineMs: 1_000, createdAtMs: 50_000 });
    expect(expiry).toBe(50_000 + TOAST_MIN_VISIBLE_MS);
  });

  it('matches the real engine: undoing a create leaves no pending sync deadline', async () => {
    const bridge = await CoreBridge.create({ readLocale: MONDAY_24H,
      wasmBytes,
      storage: createMemoryStorage(),
      seedItems: createDemoSeed(ANCHOR_DATE),
    });
    const parsed = bridge.parseQuickAdd('Tea 3pm tomorrow', '2026-12-07T09:00:00', DEFAULT_VIEW_TZ);
    bridge.applyCommand({ kind: 'createItem', item: parsed.draft }, 1_000);
    const undone = bridge.undo(2_000);
    expect(undone).not.toBeNull();
    expect(undone?.pendingSyncCount).toBe(0);
    const expiry = computeToastExpiryMs({
      deadlineMs: undone?.pendingSyncDeadlineMs ?? null,
      createdAtMs: 2_000,
    });
    expect(Number.isFinite(expiry)).toBe(true);
    expect(expiry).toBeLessThanOrEqual(2_000 + TOAST_MIN_VISIBLE_MS);
    bridge.dispose();
  });
});

describe('Web shell assets (public/)', () => {
  const publicDir = join(WEB_ROOT, 'public');

  it('ships a custom index.html with title, theme-color, manifest, favicon and its own fonts', () => {
    const html = readFileSync(join(publicDir, 'index.html'), 'utf8');
    expect(html).toContain('<title>Tokizora · 時空 — Time with room to breathe.</title>');
    expect(html).toContain('<meta name="theme-color" content="#0B0C1A" />');
    expect(html).toContain('rel="manifest" href="/manifest.json"');
    expect(html).toContain('rel="icon" type="image/svg+xml" href="/favicon.svg"');
    expect(html).not.toMatch(/https?:\/\/(?!necolas)/); // nothing is loaded from other sites
    for (const [, font] of html.matchAll(/url\('\/(fonts\/[^']+)'\)/g)) {
      expect(readFileSync(join(publicDir, font)).subarray(0, 4).toString()).toBe('wOFF');
    }
    expect(html).toContain('<div id="root"></div>');
    expect(html).toContain('background-color: #0b0c1a');
  });

  it('ships a valid manifest and an on-brand favicon', () => {
    const manifest = JSON.parse(readFileSync(join(publicDir, 'manifest.json'), 'utf8')) as Record<string, unknown>;
    expect(manifest.name).toContain('時空');
    expect(manifest.theme_color).toBe('#0B0C1A');
    expect(manifest.background_color).toBe('#0B0C1A');
    expect(existsSync(join(publicDir, 'favicon.svg'))).toBe(true);
    const svg = readFileSync(join(publicDir, 'favicon.svg'), 'utf8');
    expect(svg).toContain('#0B0C1A');
    expect(svg).toContain('#E8C87A');
  });
});

describe('Hoshizora glass spec', () => {
  it('uses the spec backdrop blur(14px) for every glass surface', () => {
    const style = (glassBlurStyle() as unknown as Record<string, string>);
    expect(style.backdropFilter).toBe('blur(14px)');
    expect(style.WebkitBackdropFilter).toBe('blur(14px)');
    for (const file of listFiles(join(WEB_ROOT, 'src/components'), ['.tsx'])) {
      const source = readFileSync(file, 'utf8');
      expect(source, file).not.toMatch(/glassBlurStyle\(\s*\d+/);
      expect(source, file).not.toMatch(/blur\((?!14px)\d+px\)/);
    }
  });
});

describe('Theme-aware item accents', () => {
  it('maps canonical Yozora accent hexes to the active theme and leaves custom colours alone', () => {
    expect(resolveThemeAccent('#E8C87A', ASAZORA_TOKENS)).toBe(ASAZORA_TOKENS.gold);
    expect(resolveThemeAccent('#e684a7', ASAZORA_TOKENS)).toBe(ASAZORA_TOKENS.rose);
    expect(resolveThemeAccent('#7C9EF8', YOZORA_TOKENS)).toBe(YOZORA_TOKENS.blue);
    expect(resolveThemeAccent('#123456', ASAZORA_TOKENS)).toBe('#123456');
    expect(resolveThemeAccentText('#64D2C5', ASAZORA_TOKENS)).toBe(ASAZORA_TOKENS.tealText);
  });

  it('accent text variants meet AA on light and dark card surfaces', () => {
    const light = ['#FFFFFF', '#F6F5F0', '#EFEDE6', '#E7DFCC', '#DDF1EE', '#F7E3E3', '#E2E6F8'];
    const dark = ['#0B0C1A', '#101224', '#171A33', '#1C2040'];
    const keys = ['goldText', 'blueText', 'tealText', 'roseText', 'coralText'] as const;
    for (const key of keys) {
      for (const bg of light) {
        expect(contrastRatio(ASAZORA_TOKENS[key], bg), `${key} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
      for (const bg of dark) {
        expect(contrastRatio(YOZORA_TOKENS[key], bg), `${key} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

describe('Narrow-viewport grid planning', () => {
  it('keeps fluid columns on desktop widths and scrolls horizontally on phones', () => {
    // Week view: two gutters (116px) + 7 days.
    expect(planGridWidth(1440, 116, 7).needsHorizontalScroll).toBe(false);
    const phone = planGridWidth(375, 116, 7);
    expect(phone.needsHorizontalScroll).toBe(true);
    expect(phone.minContentWidth).toBe(116 + 7 * MIN_DAY_COLUMN_PX);
    // Day view at phone width fits without scrolling.
    expect(planGridWidth(375, 116, 1).needsHorizontalScroll).toBe(false);
  });

  it('does not scroll before the container has been measured', () => {
    expect(planGridWidth(0, 116, 7).needsHorizontalScroll).toBe(false);
  });
});

describe('TBD drawer layout on narrow viewports', () => {
  it('docks beside the calendar on desktop and overlays it on phones', () => {
    expect(planDrawerLayout(1440)).toEqual({ overlay: false, width: DRAWER_DOCKED_WIDTH_PX });
    expect(planDrawerLayout(720).overlay).toBe(false);
    const phone = planDrawerLayout(375);
    expect(phone.overlay).toBe(true);
    expect(phone.width).toBeLessThanOrEqual(DRAWER_DOCKED_WIDTH_PX);
    // Always leaves a strip of calendar visible to tap away.
    expect(375 - phone.width).toBeGreaterThanOrEqual(40);
  });
});
