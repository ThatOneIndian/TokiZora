import init, {
  initSync,
  WasmEngine,
  type Buffers,
  type CalendarItem,
  type ChecklistItem,
  type Command,
  type CoreErrorKind,
  type EngineMutationResult,
  type EngineSnapshot,
  type ItemKind,
  type LayoutSpan,
  type ParsedQuickAdd,
  type ParsedToken,
  type ParsedTokenKind,
  type PendingSyncOperation,
  type ProjectedDay,
  type ProjectedRange,
  type ProjectedTimedItem,
  type QuietHoursConfig,
  type QuietHoursSummary,
  type SyncOperationKind,
  type SyncState,
  type TimeMode,
  type TokizoraWasmError,
} from '../wasm/tokizora_wasm';
import {
  createDemoSeed,
  DEFAULT_SECONDARY_TZS,
  DEFAULT_VIEW_TZ,
} from '../data/seed';
import type { ThemeMode } from '../theme/tokens';

export type {
  Buffers,
  CalendarItem,
  ChecklistItem,
  Command,
  CoreErrorKind,
  EngineMutationResult,
  EngineSnapshot,
  ItemKind,
  LayoutSpan,
  ParsedQuickAdd,
  ParsedToken,
  ParsedTokenKind,
  PendingSyncOperation,
  ProjectedDay,
  ProjectedRange,
  ProjectedTimedItem,
  QuietHoursConfig,
  QuietHoursSummary,
  SyncOperationKind,
  SyncState,
  ThemeMode,
  TimeMode,
  TokizoraWasmError,
};

export type ViewMode = 'day' | 'week' | 'rolling4w';

export interface UserPreferences {
  theme: ThemeMode;
  viewTz: string;
  secondaryTimeZones: string[];
  viewMode: ViewMode;
  quietHoursCollapsed: boolean;
  tbdDrawerOpen: boolean;
}

export interface StorageAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface InitWasmOptions {
  wasmUrl?: string;
  wasmBytes?: BufferSource;
}

export interface CoreBridgeOptions {
  wasmUrl?: string;
  wasmBytes?: BufferSource;
  storage?: StorageAdapter;
  seedItems?: CalendarItem[];
  defaultPreferences?: Partial<UserPreferences>;
}

export const SNAPSHOT_STORAGE_KEY = 'tokizora.v1.snapshot';
export const PREFERENCES_STORAGE_KEY = 'tokizora.v1.preferences';

export const MAX_SECONDARY_TIMEZONES = 3;

export const DEFAULT_PREFERENCES: UserPreferences = {
  theme: 'yozora',
  viewTz: DEFAULT_VIEW_TZ,
  secondaryTimeZones: [...DEFAULT_SECONDARY_TZS],
  viewMode: 'week',
  quietHoursCollapsed: true,
  tbdDrawerOpen: true,
};

let wasmInitialized = false;
let wasmInitPromise: Promise<void> | null = null;

export async function initWasm(options?: InitWasmOptions): Promise<void> {
  if (wasmInitialized) {
    return;
  }

  if (options?.wasmBytes) {
    initSync({ module: options.wasmBytes });
    wasmInitialized = true;
    return;
  }

  if (!wasmInitPromise) {
    const wasmUrl = options?.wasmUrl ?? '/wasm/tokizora_wasm_bg.wasm';
    wasmInitPromise = init({ module_or_path: wasmUrl })
      .then(() => {
        wasmInitialized = true;
      })
      .catch((error) => {
        wasmInitPromise = null;
        throw error;
      });
  }

  await wasmInitPromise;
}

export function createMemoryStorage(
  initialEntries?: Record<string, string>,
): StorageAdapter {
  const store = new Map<string, string>(
    initialEntries ? Object.entries(initialEntries) : undefined,
  );
  return {
    getItem(key: string): string | null {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string): void {
      store.set(key, value);
    },
    removeItem(key: string): void {
      store.delete(key);
    },
  };
}

function createSafeBrowserStorage(): StorageAdapter {
  const fallback = createMemoryStorage();
  const dirtyFallbackKeys = new Set<string>();
  const deletedKeys = new Set<string>();

  const getBrowserStorage = (): Storage | null => {
    try {
      if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis) {
        return globalThis.localStorage ?? null;
      }
    } catch {
      return null;
    }
    return null;
  };

  return {
    getItem(key: string): string | null {
      if (deletedKeys.has(key)) {
        return null;
      }
      if (dirtyFallbackKeys.has(key)) {
        return fallback.getItem(key);
      }
      const browser = getBrowserStorage();
      if (browser) {
        try {
          return browser.getItem(key);
        } catch {
          return fallback.getItem(key);
        }
      }
      return fallback.getItem(key);
    },
    setItem(key: string, value: string): void {
      deletedKeys.delete(key);
      const browser = getBrowserStorage();
      if (browser) {
        try {
          browser.setItem(key, value);
          dirtyFallbackKeys.delete(key);
          fallback.removeItem(key);
          return;
        } catch {
          // Fall through to in-memory fallback when storage quota or private mode blocks writes.
        }
      }
      dirtyFallbackKeys.add(key);
      fallback.setItem(key, value);
    },
    removeItem(key: string): void {
      dirtyFallbackKeys.delete(key);
      fallback.removeItem(key);
      const browser = getBrowserStorage();
      if (browser) {
        try {
          browser.removeItem(key);
          deletedKeys.delete(key);
          return;
        } catch {
          // Track deletion locally when browser storage blocks removeItem.
          deletedKeys.add(key);
          return;
        }
      }
    },
  };
}

function isValidTimeZone(tz: string): boolean {
  const trimmed = tz.trim();
  if (trimmed.length === 0) {
    return false;
  }
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: trimmed });
    return true;
  } catch {
    return false;
  }
}

function resolveValidTimeZone(candidate: unknown, fallback: string): string {
  if (typeof candidate === 'string') {
    const trimmed = candidate.trim();
    if (isValidTimeZone(trimmed)) {
      return trimmed;
    }
  }
  const trimmedFallback = fallback.trim();
  return isValidTimeZone(trimmedFallback) ? trimmedFallback : DEFAULT_VIEW_TZ;
}

function sanitizeSecondaryTimeZones(
  candidate: unknown,
  fallback: string[],
  primaryTz: string,
): string[] {
  const source = Array.isArray(candidate) ? candidate : fallback;
  const result: string[] = [];
  for (const item of source) {
    if (typeof item !== 'string') {
      continue;
    }
    const trimmed = item.trim();
    if (
      trimmed.length === 0 ||
      trimmed === primaryTz ||
      result.includes(trimmed) ||
      !isValidTimeZone(trimmed)
    ) {
      continue;
    }
    result.push(trimmed);
    if (result.length >= MAX_SECONDARY_TIMEZONES) {
      break;
    }
  }
  return result;
}

function sanitizePreferences(
  raw: unknown,
  base: UserPreferences,
): UserPreferences {
  const safeBaseTz = resolveValidTimeZone(base.viewTz, DEFAULT_VIEW_TZ);
  const safeBaseSecondary = sanitizeSecondaryTimeZones(
    base.secondaryTimeZones,
    [],
    safeBaseTz,
  );
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      ...base,
      viewTz: safeBaseTz,
      secondaryTimeZones: safeBaseSecondary,
    };
  }

  const candidate = raw as Record<string, unknown>;
  const theme: ThemeMode =
    candidate.theme === 'yozora' || candidate.theme === 'asazora'
      ? candidate.theme
      : base.theme;
  const viewMode: ViewMode =
    candidate.viewMode === 'day' ||
    candidate.viewMode === 'week' ||
    candidate.viewMode === 'rolling4w'
      ? candidate.viewMode
      : base.viewMode;
  const viewTz = resolveValidTimeZone(candidate.viewTz, safeBaseTz);
  const secondaryTimeZones = sanitizeSecondaryTimeZones(
    candidate.secondaryTimeZones,
    safeBaseSecondary,
    viewTz,
  );
  const quietHoursCollapsed =
    typeof candidate.quietHoursCollapsed === 'boolean'
      ? candidate.quietHoursCollapsed
      : base.quietHoursCollapsed;
  const tbdDrawerOpen =
    typeof candidate.tbdDrawerOpen === 'boolean'
      ? candidate.tbdDrawerOpen
      : base.tbdDrawerOpen;

  return {
    theme,
    viewTz,
    secondaryTimeZones,
    viewMode,
    quietHoursCollapsed,
    tbdDrawerOpen,
  };
}

function safeReadStorage(storage: StorageAdapter, key: string): string | null {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function safeWriteStorage(
  storage: StorageAdapter,
  key: string,
  value: string,
): void {
  try {
    storage.setItem(key, value);
  } catch {
    // Ignore storage quota or private-mode write errors so in-memory mutations remain responsive.
  }
}

function isEngineSupportedTimeZone(engine: WasmEngine, tz: string): boolean {
  if (!isValidTimeZone(tz)) {
    return false;
  }
  try {
    engine.projectDay('2026-01-01', tz, null);
    return true;
  } catch {
    return false;
  }
}

export class CoreBridge {
  private engine: WasmEngine;
  private readonly storage: StorageAdapter;
  private preferences: UserPreferences;
  private disposed = false;

  private constructor(
    engine: WasmEngine,
    storage: StorageAdapter,
    preferences: UserPreferences,
  ) {
    this.engine = engine;
    this.storage = storage;
    this.preferences = preferences;
  }

  static async create(options?: CoreBridgeOptions): Promise<CoreBridge> {
    await initWasm({
      wasmUrl: options?.wasmUrl,
      wasmBytes: options?.wasmBytes,
    });

    const storage = options?.storage ?? createSafeBrowserStorage();

    let engine: WasmEngine | null = null;
    const rawSnapshot = safeReadStorage(storage, SNAPSHOT_STORAGE_KEY);
    if (rawSnapshot) {
      try {
        const parsedSnapshot = JSON.parse(rawSnapshot) as unknown;
        if (
          parsedSnapshot &&
          typeof parsedSnapshot === 'object' &&
          !Array.isArray(parsedSnapshot) &&
          Array.isArray((parsedSnapshot as Record<string, unknown>).items)
        ) {
          engine = WasmEngine.fromSnapshot(rawSnapshot);
        }
      } catch {
        engine = null;
      }
    }

    if (!engine) {
      const initialItems = options?.seedItems ?? createDemoSeed();
      engine = new WasmEngine(initialItems);
      safeWriteStorage(storage, SNAPSHOT_STORAGE_KEY, engine.exportSnapshotJson());
    }

    const basePreferences = sanitizePreferences(
      options?.defaultPreferences,
      DEFAULT_PREFERENCES,
    );
    let preferences: UserPreferences = { ...basePreferences };
    const rawPrefs = safeReadStorage(storage, PREFERENCES_STORAGE_KEY);
    if (rawPrefs) {
      try {
        preferences = sanitizePreferences(JSON.parse(rawPrefs), basePreferences);
      } catch {
        preferences = { ...basePreferences };
      }
    }

    if (!isEngineSupportedTimeZone(engine, preferences.viewTz)) {
      const fallbackViewTz = isEngineSupportedTimeZone(
        engine,
        basePreferences.viewTz,
      )
        ? basePreferences.viewTz
        : DEFAULT_VIEW_TZ;
      preferences = {
        ...preferences,
        viewTz: fallbackViewTz,
        secondaryTimeZones: sanitizeSecondaryTimeZones(
          preferences.secondaryTimeZones,
          [],
          fallbackViewTz,
        ),
      };
    }

    preferences = {
      ...preferences,
      secondaryTimeZones: preferences.secondaryTimeZones.filter((tz) =>
        isEngineSupportedTimeZone(engine, tz),
      ),
    };

    return new CoreBridge(engine, storage, preferences);
  }

  private assertActive(): void {
    if (this.disposed) {
      throw new Error('CoreBridge has been disposed');
    }
  }

  private persistSnapshot(): void {
    safeWriteStorage(
      this.storage,
      SNAPSHOT_STORAGE_KEY,
      this.engine.exportSnapshotJson(),
    );
  }

  getVersion(): string {
    this.assertActive();
    return this.engine.getVersion();
  }

  projectDay(
    dateStr: string,
    viewTz: string,
    quietHours?: QuietHoursConfig | null,
  ): ProjectedDay {
    this.assertActive();
    return this.engine.projectDay(dateStr, viewTz, quietHours ?? null);
  }

  projectRange(
    startDate: string,
    endDate: string,
    viewTz: string,
    quietHours?: QuietHoursConfig | null,
  ): ProjectedRange {
    this.assertActive();
    return this.engine.projectRange(startDate, endDate, viewTz, quietHours ?? null);
  }

  listItems(): CalendarItem[] {
    this.assertActive();
    return this.engine.listItems();
  }

  listUnscheduled(): CalendarItem[] {
    this.assertActive();
    return this.engine.listUnscheduled();
  }

  getItem(itemId: string): CalendarItem | null {
    this.assertActive();
    return this.engine.getItem(itemId);
  }

  parseQuickAdd(
    input: string,
    referenceLocal: string,
    viewTz: string,
  ): ParsedQuickAdd {
    this.assertActive();
    return this.engine.parseQuickAdd(input, referenceLocal, viewTz);
  }

  applyCommand(command: Command, nowMs?: number): EngineMutationResult {
    this.assertActive();
    const result = this.engine.applyCommand(command, nowMs ?? null);
    this.persistSnapshot();
    return result;
  }

  bulkShiftRemaining(
    dateStr: string,
    afterMinute: number,
    deltaMin: number,
    viewTz: string,
    nowMs?: number,
  ): EngineMutationResult {
    this.assertActive();
    const result = this.engine.bulkShiftRemaining(
      dateStr,
      afterMinute,
      deltaMin,
      viewTz,
      nowMs ?? null,
    );
    this.persistSnapshot();
    return result;
  }

  undo(nowMs?: number): EngineMutationResult | null {
    this.assertActive();
    const result = this.engine.undo(nowMs ?? null);
    if (result) {
      this.persistSnapshot();
    }
    return result;
  }

  redo(nowMs?: number): EngineMutationResult | null {
    this.assertActive();
    const result = this.engine.redo(nowMs ?? null);
    if (result) {
      this.persistSnapshot();
    }
    return result;
  }

  canUndo(): boolean {
    this.assertActive();
    return this.engine.canUndo();
  }

  canRedo(): boolean {
    this.assertActive();
    return this.engine.canRedo();
  }

  pendingSyncCount(): number {
    this.assertActive();
    return this.engine.pendingSyncCount();
  }

  pendingSyncOperations(): PendingSyncOperation[] {
    this.assertActive();
    return this.engine.pendingSyncOperations();
  }

  nextSyncDeadlineMs(): number | undefined {
    this.assertActive();
    return this.engine.nextSyncDeadlineMs();
  }

  flushDueSync(nowMs?: number): PendingSyncOperation[] {
    this.assertActive();
    const flushed = this.engine.flushDueSync(nowMs ?? null);
    if (flushed.length > 0) {
      this.persistSnapshot();
    }
    return flushed;
  }

  exportSnapshotJson(): string {
    this.assertActive();
    return this.engine.exportSnapshotJson();
  }

  exportSnapshot(): EngineSnapshot {
    this.assertActive();
    return this.engine.exportSnapshot();
  }

  getPreferences(): UserPreferences {
    this.assertActive();
    return {
      ...this.preferences,
      secondaryTimeZones: [...this.preferences.secondaryTimeZones],
    };
  }

  updatePreferences(patch: Partial<UserPreferences>): UserPreferences {
    this.assertActive();
    let effectivePatch: Partial<UserPreferences> = patch;
    // If switching primary `viewTz` to a timezone that was pinned as a companion
    // without explicitly overwriting `secondaryTimeZones`, swap the previous primary
    // into its slot so the user keeps seeing their home timezone alongside.
    if (
      typeof patch.viewTz === 'string' &&
      patch.secondaryTimeZones === undefined
    ) {
      const trimmedNext = patch.viewTz.trim();
      const idx = this.preferences.secondaryTimeZones.indexOf(trimmedNext);
      if (idx >= 0 && trimmedNext !== this.preferences.viewTz) {
        const swapped = [...this.preferences.secondaryTimeZones];
        swapped[idx] = this.preferences.viewTz;
        effectivePatch = { ...patch, secondaryTimeZones: swapped };
      }
    }

    const nextPreferences = sanitizePreferences(
      { ...this.preferences, ...effectivePatch },
      this.preferences,
    );
    if (
      nextPreferences.viewTz !== this.preferences.viewTz &&
      !isEngineSupportedTimeZone(this.engine, nextPreferences.viewTz)
    ) {
      nextPreferences.viewTz = this.preferences.viewTz;
      nextPreferences.secondaryTimeZones = sanitizeSecondaryTimeZones(
        this.preferences.secondaryTimeZones,
        [],
        this.preferences.viewTz,
      );
    }
    nextPreferences.secondaryTimeZones =
      nextPreferences.secondaryTimeZones.filter((tz) =>
        isEngineSupportedTimeZone(this.engine, tz),
      );
    this.preferences = nextPreferences;
    safeWriteStorage(
      this.storage,
      PREFERENCES_STORAGE_KEY,
      JSON.stringify(this.preferences),
    );
    return {
      ...this.preferences,
      secondaryTimeZones: [...this.preferences.secondaryTimeZones],
    };
  }

  resetDemoData(seedItems?: CalendarItem[]): CalendarItem[] {
    this.assertActive();
    const nextEngine = new WasmEngine(seedItems ?? createDemoSeed());
    try {
      this.engine.free();
    } catch {
      // Ignore double-free if underlying instance was already released.
    }
    this.engine = nextEngine;
    this.persistSnapshot();
    return this.engine.listItems();
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    try {
      this.engine.free();
    } catch {
      // Ignore if already freed.
    }
  }
}
