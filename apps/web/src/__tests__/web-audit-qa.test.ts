import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CoreBridge,
  PREFERENCES_STORAGE_KEY,
  SNAPSHOT_STORAGE_KEY,
  WasmCoreTransport,
  createMemoryStorage,
  toAsyncTransport,
  type StorageAdapter,
} from '../bridge';
import { createDemoSeed, DEFAULT_VIEW_TZ } from '../data/seed';
import { ASAZORA_TOKENS, YOZORA_TOKENS, type ThemeTokens } from '../theme/tokens';
import { resolveThemeAccent, resolveThemeAccentText } from '../utils/accent';
import {
  DRAWER_DOCKED_WIDTH_PX,
  DRAWER_OVERLAY_BREAKPOINT_PX,
  planDrawerLayout,
  planGridWidth,
} from '../utils/gridWidth';
import {
  TOAST_MIN_VISIBLE_MS,
  TOAST_POST_DEADLINE_MS,
  computeToastExpiryMs,
} from '../utils/toast';
import { MONDAY_24H } from './fixtures/locale';

const WEB_ROOT = resolve(__dirname, '../..');
const wasmBytes = readFileSync(resolve(__dirname, '../wasm/tokizora_wasm_bg.wasm'));
const ANCHOR = '2026-12-07';

function listFiles(dir: string, exts: string[]): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return listFiles(full, exts);
    return exts.some((e) => full.endsWith(e)) ? [full] : [];
  });
}

type RGB = [number, number, number];
function parseColor(c: string): { rgb: RGB; a: number } {
  if (c.startsWith('#')) {
    const n = parseInt(c.slice(1), 16);
    return { rgb: [(n >> 16) & 255, (n >> 8) & 255, n & 255], a: 1 };
  }
  const m = c.match(/rgba?\(([^)]+)\)/);
  if (!m) throw new Error(`bad colour ${c}`);
  const p = m[1].split(',').map((s) => parseFloat(s));
  return { rgb: [p[0], p[1], p[2]], a: p[3] ?? 1 };
}
function composite(fg: string, bg: string): RGB {
  const f = parseColor(fg);
  const b = parseColor(bg);
  return f.rgb.map((v, i) => v * f.a + b.rgb[i] * (1 - f.a)) as RGB;
}
function lum([r, g, b]: RGB): number {
  const ch = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
}
function ratio(textHex: string, bg: RGB): number {
  const [hi, lo] = [lum(parseColor(textHex).rgb), lum(bg)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Every distinct background text can sit on: opaque surfaces and glass composited on each. */
function backgrounds(t: ThemeTokens): Array<[string, RGB]> {
  const opaque: Array<[string, string]> = [
    ['sky', t.sky],
    ['surface', t.surface],
    ['elevated', t.elevated],
  ];
  const out: Array<[string, RGB]> = opaque.map(([n, c]) => [n, parseColor(c).rgb]);
  for (const [n, c] of opaque) {
    out.push([`glass/${n}`, composite(t.glass, c)]);
    out.push([`glassStrong/${n}`, composite(t.glassStrong, c)]);
  }
  return out;
}

describe('contrast: every *Text and textTertiary token (both themes, all surfaces incl. composited glass)', () => {
  const textKeys = ['textTertiary', 'goldText', 'blueText', 'tealText', 'roseText', 'coralText'] as const;
  for (const tokens of [YOZORA_TOKENS, ASAZORA_TOKENS]) {
    for (const key of textKeys) {
      it(`${tokens.mode}.${key} >= 4.5:1`, () => {
        for (const [name, bg] of backgrounds(tokens)) {
          expect(ratio(tokens[key], bg), `${key} on ${name}`).toBeGreaterThanOrEqual(4.5);
        }
      });
    }
    it(`${tokens.mode} textSecondary/textPrimary >= 4.5:1 on composited glass`, () => {
      for (const [name, bg] of backgrounds(tokens)) {
        expect(ratio(tokens.textSecondary, bg), `secondary on ${name}`).toBeGreaterThanOrEqual(4.5);
        expect(ratio(tokens.textPrimary, bg), `primary on ${name}`).toBeGreaterThanOrEqual(7);
      }
    });
    it(`${tokens.mode} accent text on its own soft tint over every surface >= 4.5:1`, () => {
      const pairs: Array<[keyof ThemeTokens, keyof ThemeTokens]> = [
        ['goldText', 'goldSoft'],
        ['blueText', 'blueSoft'],
        ['tealText', 'tealSoft'],
        ['roseText', 'roseSoft'],
        ['coralText', 'coralSoft'],
      ];
      for (const [text, soft] of pairs) {
        for (const [name, bg] of backgrounds(tokens)) {
          const tinted = composite(tokens[soft] as string, `rgb(${bg.join(',')})`.replace('rgb', 'rgba').replace(')', ',1)'));
          expect(ratio(tokens[text] as string, tinted), `${text} on ${soft}/${name}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    });
  }

  it('accent resolvers are total: tolerate whitespace, lowercase and non-canonical input', () => {
    expect(resolveThemeAccent('  #e8c87a ', ASAZORA_TOKENS)).toBe(ASAZORA_TOKENS.gold);
    expect(resolveThemeAccentText('#F07178', ASAZORA_TOKENS)).toBe(ASAZORA_TOKENS.coralText);
    expect(resolveThemeAccent('', ASAZORA_TOKENS)).toBe('');
    expect(resolveThemeAccent('rebeccapurple', YOZORA_TOKENS)).toBe('rebeccapurple');
    // Prototype keys must not resolve to inherited properties.
    expect(resolveThemeAccent('__PROTO__', YOZORA_TOKENS)).toBe('__PROTO__');
    expect(resolveThemeAccent('CONSTRUCTOR', YOZORA_TOKENS)).toBe('CONSTRUCTOR');
  });
});

describe('static source rules', () => {
  const src = join(WEB_ROOT, 'src');
  it('no component or App uses tokens.textMuted for anything', () => {
    for (const f of [...listFiles(join(src, 'components'), ['.tsx', '.ts']), join(WEB_ROOT, 'App.tsx')]) {
      expect(readFileSync(f, 'utf8'), f).not.toMatch(/textMuted/);
    }
  });
  it('WASM glue is imported only inside src/bridge/ (and the generated wasm dir itself)', () => {
    for (const f of [...listFiles(src, ['.ts', '.tsx']), join(WEB_ROOT, 'App.tsx'), join(WEB_ROOT, 'index.ts')]) {
      if (f.includes('/src/bridge/') || f.includes('/src/wasm/') || f.includes('/src/__tests__/')) continue;
      const code = readFileSync(f, 'utf8');
      // type-only imports are erased and allowed; value imports of the glue are not.
      const valueImports = code
        .split('\n')
        .filter((l) => /from\s+['"][^'"]*wasm\/tokizora_wasm['"]/.test(l) || /import\(['"][^'"]*tokizora_wasm/.test(l))
        .filter((l) => !/^\s*import\s+type\b/.test(l));
      expect(valueImports, f).toEqual([]);
    }
  });
});

describe('gridWidth / drawer planning at boundaries', () => {
  it('drawer: 0 (unmeasured), 375, 719, 720, 1024 and degenerate values', () => {
    expect(planDrawerLayout(0)).toEqual({ overlay: false, width: DRAWER_DOCKED_WIDTH_PX });
    expect(planDrawerLayout(375).overlay).toBe(true);
    expect(planDrawerLayout(719).overlay).toBe(true);
    expect(planDrawerLayout(DRAWER_OVERLAY_BREAKPOINT_PX - 1).overlay).toBe(true);
    expect(planDrawerLayout(720).overlay).toBe(false);
    expect(planDrawerLayout(1024)).toEqual({ overlay: false, width: DRAWER_DOCKED_WIDTH_PX });
    expect(planDrawerLayout(NaN).overlay).toBe(false);
    expect(planDrawerLayout(-5).overlay).toBe(false);
    expect(planDrawerLayout(Infinity).overlay).toBe(false);
  });

  it('overlay drawer never exceeds the viewport and always leaves a tap-away strip', () => {
    for (let w = 50; w < DRAWER_OVERLAY_BREAKPOINT_PX; w++) {
      const plan = planDrawerLayout(w);
      expect(plan.overlay).toBe(true);
      expect(plan.width, `w=${w}`).toBeLessThanOrEqual(DRAWER_DOCKED_WIDTH_PX);
      expect(plan.width, `w=${w}`).toBeLessThan(w);
      expect(plan.width, `w=${w}`).toBeGreaterThan(0);
    }
  });

  it('grid: exact scroll threshold, negative and NaN inputs', () => {
    const gutter = 116;
    const min = planGridWidth(1, gutter, 7).minContentWidth;
    expect(planGridWidth(min, gutter, 7).needsHorizontalScroll).toBe(false);
    expect(planGridWidth(min - 1, gutter, 7).needsHorizontalScroll).toBe(true);
    expect(planGridWidth(719, gutter, 7).needsHorizontalScroll).toBe(true);
    expect(planGridWidth(720, gutter, 7).needsHorizontalScroll).toBe(true);
    expect(planGridWidth(1024, gutter, 7).needsHorizontalScroll).toBe(false); // 788px min fits
    expect(planGridWidth(1024, gutter, 4).needsHorizontalScroll).toBe(false);
    expect(planGridWidth(375, gutter, 0).needsHorizontalScroll).toBe(false);
    expect(planGridWidth(375, gutter, -3).minContentWidth).toBe(gutter);
    expect(planGridWidth(NaN, gutter, 7).needsHorizontalScroll).toBe(false);
    expect(planGridWidth(-100, gutter, 7).needsHorizontalScroll).toBe(false);
  });
});

describe('toast expiry edge cases', () => {
  const t0 = 1_000_000;
  it('handles undefined/NaN/Infinity/negative deadlines without producing NaN', () => {
    for (const deadlineMs of [undefined, NaN, Infinity, -Infinity, -1] as unknown as number[]) {
      const e = computeToastExpiryMs({ deadlineMs, createdAtMs: t0 });
      expect(Number.isFinite(e), String(deadlineMs)).toBe(true);
      expect(e).toBe(t0 + TOAST_MIN_VISIBLE_MS);
    }
  });
  it('boundary: deadline exactly at the point where the tail stops mattering', () => {
    const edge = t0 + TOAST_MIN_VISIBLE_MS - TOAST_POST_DEADLINE_MS;
    expect(computeToastExpiryMs({ deadlineMs: edge, createdAtMs: t0 })).toBe(t0 + TOAST_MIN_VISIBLE_MS);
    expect(computeToastExpiryMs({ deadlineMs: edge + 1, createdAtMs: t0 })).toBe(t0 + TOAST_MIN_VISIBLE_MS + 1);
  });
  it('never expires earlier than the minimum visible window', () => {
    for (let i = 0; i < 50; i++) {
      const created = t0 + i * 137;
      const e = computeToastExpiryMs({ deadlineMs: i % 2 ? created + 5000 : null, createdAtMs: created });
      expect(e).toBeGreaterThanOrEqual(created + TOAST_MIN_VISIBLE_MS);
    }
  });
  it('real engine: every mutation kind yields a finite expiry within the grace window + tail', async () => {
    const bridge = await CoreBridge.create({ readLocale: MONDAY_24H, wasmBytes, storage: createMemoryStorage(), seedItems: createDemoSeed(ANCHOR) });
    const now = 10_000_000;
    const results = [
      bridge.bulkShiftRemaining(ANCHOR, 0, 15, DEFAULT_VIEW_TZ, now),
      bridge.undo(now + 1),
      bridge.redo(now + 2),
    ];
    for (const r of results) {
      expect(r).not.toBeNull();
      const e = computeToastExpiryMs({ deadlineMs: r!.pendingSyncDeadlineMs ?? null, createdAtMs: now + 2 });
      expect(Number.isFinite(e)).toBe(true);
      expect(e).toBeLessThanOrEqual(now + 2 + TOAST_MIN_VISIBLE_MS + TOAST_POST_DEADLINE_MS + 1);
    }
    bridge.dispose();
  });
});

describe('CoreBridge error propagation (real WASM)', () => {
  const disposers: Array<() => void> = [];
  afterEach(() => {
    while (disposers.length) disposers.pop()!();
  });
  async function mk(storage: StorageAdapter = createMemoryStorage()) {
    const t = await WasmCoreTransport.create({ readLocale: MONDAY_24H, wasmBytes, storage, seedItems: createDemoSeed(ANCHOR) });
    disposers.push(() => t.dispose());
    return t;
  }

  it('sync facade throws errors carrying a CoreErrorKind', async () => {
    const bridge = CoreBridge.fromTransport(await mk());
    const catchKind = (fn: () => unknown): unknown => {
      try {
        fn();
      } catch (e) {
        return (e as { kind?: string }).kind;
      }
      return 'no-throw';
    };
    expect(catchKind(() => bridge.projectDay('2026-12-07', 'Mars/Olympus'))).toBe('invalidTimeZone');
    expect(catchKind(() => bridge.projectDay('garbage', DEFAULT_VIEW_TZ))).toBe('invalidDate');
    expect(catchKind(() => bridge.applyCommand({ kind: 'deleteItem', itemId: 'nope' }))).toBe('itemNotFound');
  });

  it('async-lifted transport rejects with the same kinds and stays usable afterwards', async () => {
    const t = await mk();
    const a = toAsyncTransport(t);
    await expect(a.projectDay('2026-12-07', 'Mars/Olympus')).rejects.toMatchObject({ kind: 'invalidTimeZone' });
    await expect(a.projectRange('2026-12-07', 'x', DEFAULT_VIEW_TZ)).rejects.toHaveProperty('kind');
    await expect(a.applyCommand({ kind: 'deleteItem', itemId: 'nope' })).rejects.toMatchObject({ kind: 'itemNotFound' });
    // A failed command must not corrupt history or sync state.
    expect(await a.canUndo()).toBe(false);
    expect(await a.pendingSyncCount()).toBe(0);
    expect((await a.listItems()).length).toBeGreaterThan(0);
  });

  it('rapid concurrent async calls interleave without losing mutations or undo order', async () => {
    const t = await mk();
    const a = toAsyncTransport(t);
    const before = (await a.listItems()).length;
    const parsed = await Promise.all(
      Array.from({ length: 10 }, (_, i) => a.parseQuickAdd(`Task ${i} Thu 2pm 1h`, '2026-12-07T09:00:00', DEFAULT_VIEW_TZ)),
    );
    const results = await Promise.allSettled(
      parsed.map((p, i) => a.applyCommand({ kind: 'createItem', item: p.draft }, 1_000 + i)),
    );
    const ok = results.filter((r) => r.status === 'fulfilled').length;
    expect((await a.listItems()).length).toBe(before + ok);
    expect(ok).toBe(10);
    // Undo everything in one tick; exactly ok undos succeed, then null.
    const undos = await Promise.all(Array.from({ length: 12 }, () => a.undo(2_000)));
    expect(undos.filter((u) => u !== null).length).toBe(10);
    expect((await a.listItems()).length).toBe(before);
    expect(await a.pendingSyncCount()).toBe(0);
  });

  it('dispose then use: facade throws synchronously, async facade rejects, double dispose is safe', async () => {
    const t = await mk();
    const bridge = CoreBridge.fromTransport(t);
    bridge.dispose();
    bridge.dispose();
    for (const call of [
      () => bridge.listItems(),
      () => bridge.exportSnapshotJson(),
      () => bridge.updatePreferences({ theme: 'asazora' }),
      () => bridge.resetDemoData(),
      () => bridge.undo(),
      () => bridge.flushDueSync(),
    ]) {
      expect(call).toThrow(/disposed/);
    }

    const t2 = await mk();
    const a = toAsyncTransport(t2);
    await a.dispose();
    // The raw freed WASM engine must reject (not hang or crash the process).
    await expect(a.listItems()).rejects.toBeDefined();
    await expect(a.dispose()).resolves.toBeUndefined();
  });
});

describe('preferences sanitisation against corrupt storage (real path)', () => {
  const garbage: Array<[string, string]> = [
    ['empty string', ''],
    ['not json', '{{{'],
    ['null', 'null'],
    ['array', '[1,2,3]'],
    ['string', '"yozora"'],
    ['number', '42'],
    ['all wrong types', JSON.stringify({ theme: 7, viewTz: 5, secondaryTimeZones: 'UTC', viewMode: [], quietHoursCollapsed: 'yes', tbdDrawerOpen: 0 })],
    ['bad tz', JSON.stringify({ viewTz: 'Mars/Olympus', secondaryTimeZones: ['Nope/Nope', 3, null, {}] })],
    ['proto pollution attempt', '{"__proto__":{"theme":"asazora"},"constructor":{"prototype":{"x":1}}}'],
    ['huge tz list', JSON.stringify({ secondaryTimeZones: Array.from({ length: 5000 }, () => 'Asia/Tokyo') })],
  ];
  for (const [name, raw] of garbage) {
    it(`survives ${name}`, async () => {
      const storage = createMemoryStorage({ [PREFERENCES_STORAGE_KEY]: raw });
      const b = await CoreBridge.create({ readLocale: MONDAY_24H, wasmBytes, storage, seedItems: createDemoSeed(ANCHOR) });
      const p = b.getPreferences();
      expect(['yozora', 'asazora']).toContain(p.theme);
      expect(['day', 'week', 'month']).toContain(p.viewMode);
      expect(typeof p.viewTz).toBe('string');
      expect(() => b.projectDay(ANCHOR, p.viewTz)).not.toThrow();
      expect(p.secondaryTimeZones.length).toBeLessThanOrEqual(3);
      expect(new Set(p.secondaryTimeZones).size).toBe(p.secondaryTimeZones.length);
      expect(p.secondaryTimeZones).not.toContain(p.viewTz);
      for (const tz of p.secondaryTimeZones) expect(() => b.projectDay(ANCHOR, tz)).not.toThrow();
      expect(typeof p.quietHoursCollapsed).toBe('boolean');
      expect(typeof p.tbdDrawerOpen).toBe('boolean');
      expect(({} as Record<string, unknown>).theme).toBeUndefined();
      b.dispose();
    });
  }

  it('updatePreferences with hostile patches never persists invalid state', async () => {
    const storage = createMemoryStorage();
    const b = await CoreBridge.create({ readLocale: MONDAY_24H, wasmBytes, storage, seedItems: createDemoSeed(ANCHOR) });
    const hostile = [
      { viewTz: 'Mars/Olympus' },
      { viewTz: '   ' },
      { viewTz: 123 },
      { theme: 'neon' },
      { viewMode: 'month' },
      { secondaryTimeZones: ['Asia/Tokyo', 'Asia/Tokyo', DEFAULT_VIEW_TZ, 'x/y', 'Europe/Paris', 'America/New_York', 'Asia/Kolkata'] },
      { quietHoursCollapsed: 'no' },
      { secondaryTimeZones: null },
      { unknownField: 1 },
    ] as unknown as Array<Partial<import('../bridge').UserPreferences>>;
    for (const patch of hostile) {
      const p = b.updatePreferences(patch);
      expect(() => b.projectDay(ANCHOR, p.viewTz)).not.toThrow();
      expect(p.secondaryTimeZones.length).toBeLessThanOrEqual(3);
      expect(p.secondaryTimeZones).not.toContain(p.viewTz);
      expect(Object.keys(p).sort()).toEqual(
        ['quietHoursCollapsed', 'secondaryTimeZones', 'switches', 'tbdDrawerOpen', 'theme', 'viewMode', 'viewTz'],
      );
      const stored = JSON.parse(storage.getItem(PREFERENCES_STORAGE_KEY)!);
      expect(stored).toEqual(p);
    }
    // getPreferences returns a defensive copy.
    const copy = b.getPreferences();
    copy.secondaryTimeZones.push('Hacked/Zone');
    expect(b.getPreferences().secondaryTimeZones).not.toContain('Hacked/Zone');
    b.dispose();
  });

  it('switching viewTz to a pinned companion swaps instead of duplicating', async () => {
    const b = await CoreBridge.create({ readLocale: MONDAY_24H, wasmBytes, storage: createMemoryStorage(), seedItems: createDemoSeed(ANCHOR) });
    const home = b.getPreferences().viewTz;
    b.updatePreferences({ secondaryTimeZones: ['Asia/Tokyo'] });
    const p = b.updatePreferences({ viewTz: 'Asia/Tokyo' });
    expect(p.viewTz).toBe('Asia/Tokyo');
    expect(p.secondaryTimeZones).toEqual([home]);
    b.dispose();
  });
});

describe('snapshot persistence round trip after history operations (real path)', () => {
  it('restores identical items after undo/redo/bulk shift; history itself is not required to survive', async () => {
    const storage = createMemoryStorage();
    const a = await CoreBridge.create({ readLocale: MONDAY_24H, wasmBytes, storage, seedItems: createDemoSeed(ANCHOR) });
    const parsed = a.parseQuickAdd('Standup Tue 9am 30m', '2026-12-07T09:00:00', DEFAULT_VIEW_TZ);
    a.applyCommand({ kind: 'createItem', item: parsed.draft }, 1_000);
    a.bulkShiftRemaining(ANCHOR, 0, 45, DEFAULT_VIEW_TZ, 2_000);
    a.undo(3_000); // undo shift
    a.redo(3_500); // redo shift
    a.undo(4_000);
    a.undo(4_500); // undo create
    a.redo(5_000); // redo create

    const expectedJson = a.exportSnapshotJson();
    expect(storage.getItem(SNAPSHOT_STORAGE_KEY)).toBe(expectedJson);
    const expectedItems = a.listItems();
    a.dispose();

    const b = await CoreBridge.create({ readLocale: MONDAY_24H, wasmBytes, storage });
    expect(b.listItems()).toEqual(expectedItems);
    expect(b.exportSnapshotJson()).toBe(expectedJson);
    // The engine is fully usable after hydration.
    const r = b.bulkShiftRemaining(ANCHOR, 0, -45, DEFAULT_VIEW_TZ, 6_000);
    expect(r.canUndo).toBe(true);
    b.dispose();
  });

  it('a no-op undo/redo on empty history does not rewrite storage', async () => {
    const storage = createMemoryStorage();
    const a = await CoreBridge.create({ readLocale: MONDAY_24H, wasmBytes, storage, seedItems: createDemoSeed(ANCHOR) });
    let writes = 0;
    const counting: StorageAdapter = { ...storage, setItem: (k, v) => { writes++; storage.setItem(k, v); } };
    const t = await WasmCoreTransport.create({ readLocale: MONDAY_24H, wasmBytes, storage: counting });
    const w0 = writes;
    expect(t.undo()).toBeNull();
    expect(t.redo()).toBeNull();
    expect(writes).toBe(w0);
    t.dispose();
    a.dispose();
  });

  it('corrupt snapshots never throw and never silently become the demo seed', async () => {
    const bad = [
      '{{{',
      'null',
      '[]',
      '{"items":"nope"}',
      '{"items":[{"id":1}]}',
      '{"items":[null]}',
      JSON.stringify({ items: [{ id: 'x', title: 'x', timeMode: { kind: 'fixedUtc', startUtc: 'bad', endUtc: 'bad' } }] }),
    ];
    for (const raw of bad) {
      const storage = createMemoryStorage({ [SNAPSHOT_STORAGE_KEY]: raw });
      const b = await CoreBridge.create({ readLocale: MONDAY_24H, wasmBytes, storage, seedItems: createDemoSeed(ANCHOR) });
      const recovery = b.getStartupRecovery();
      const seedIds = new Set(createDemoSeed(ANCHOR).map((i) => i.id));
      expect(b.listItems().some((i) => seedIds.has(i.id)), raw).toBe(false);
      if (recovery) {
        expect(b.listItems(), raw).toEqual([]);
        expect(storage.getItem(recovery.backupKey!), raw).toBe(raw);
      }
      expect(() => b.projectRange(ANCHOR, '2026-12-13', DEFAULT_VIEW_TZ), raw).not.toThrow();
      b.dispose();
    }
  });

  it('storage that throws on every call never breaks the engine', async () => {
    const hostile: StorageAdapter = {
      getItem() { throw new Error('denied'); },
      setItem() { throw new Error('quota'); },
      removeItem() { throw new Error('denied'); },
    };
    const b = await CoreBridge.create({ readLocale: MONDAY_24H, wasmBytes, storage: hostile, seedItems: createDemoSeed(ANCHOR) });
    const parsed = b.parseQuickAdd('Walk Wed 6pm', '2026-12-07T09:00:00', DEFAULT_VIEW_TZ);
    expect(() => b.applyCommand({ kind: 'createItem', item: parsed.draft }, 1)).not.toThrow();
    expect(() => b.updatePreferences({ theme: 'asazora' })).not.toThrow();
    expect(b.getPreferences().theme).toBe('asazora');
    b.dispose();
  });
});
