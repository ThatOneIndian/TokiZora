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
import { createDemoSeed, DEFAULT_VIEW_TZ } from '../data/seed';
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

export const DEFAULT_PREFERENCES: UserPreferences = {
  theme: 'yozora',
  viewTz: DEFAULT_VIEW_TZ,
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
      const browser = getBrowserStorage();
      if (browser) {
        try {
          browser.setItem(key, value);
          return;
        } catch {
          // Fall through to in-memory fallback when storage quota or private mode blocks writes.
        }
      }
      fallback.setItem(key, value);
    },
    removeItem(key: string): void {
      const browser = getBrowserStorage();
      if (browser) {
        try {
          browser.removeItem(key);
          return;
        } catch {
          // Fall through to in-memory fallback.
        }
      }
      fallback.removeItem(key);
    },
  };
}

function sanitizePreferences(
  raw: unknown,
  base: UserPreferences,
): UserPreferences {
  if (!raw || typeof raw !== 'object') {
    return { ...base };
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
  const viewTz =
    typeof candidate.viewTz === 'string' && candidate.viewTz.trim().length > 0
      ? candidate.viewTz
      : base.viewTz;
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
    viewMode,
    quietHoursCollapsed,
    tbdDrawerOpen,
  };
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
    const rawSnapshot = storage.getItem(SNAPSHOT_STORAGE_KEY);
    if (rawSnapshot) {
      try {
        engine = WasmEngine.fromSnapshot(rawSnapshot);
      } catch {
        engine = null;
      }
    }

    if (!engine) {
      const initialItems = options?.seedItems ?? createDemoSeed();
      engine = new WasmEngine(initialItems);
      storage.setItem(SNAPSHOT_STORAGE_KEY, engine.exportSnapshotJson());
    }

    const basePreferences: UserPreferences = {
      ...DEFAULT_PREFERENCES,
      ...options?.defaultPreferences,
    };
    let preferences: UserPreferences = { ...basePreferences };
    const rawPrefs = storage.getItem(PREFERENCES_STORAGE_KEY);
    if (rawPrefs) {
      try {
        preferences = sanitizePreferences(JSON.parse(rawPrefs), basePreferences);
      } catch {
        preferences = { ...basePreferences };
      }
    }

    return new CoreBridge(engine, storage, preferences);
  }

  private assertActive(): void {
    if (this.disposed) {
      throw new Error('CoreBridge has been disposed');
    }
  }

  private persistSnapshot(): void {
    this.storage.setItem(SNAPSHOT_STORAGE_KEY, this.engine.exportSnapshotJson());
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
    return { ...this.preferences };
  }

  updatePreferences(patch: Partial<UserPreferences>): UserPreferences {
    this.preferences = sanitizePreferences(
      { ...this.preferences, ...patch },
      this.preferences,
    );
    this.storage.setItem(
      PREFERENCES_STORAGE_KEY,
      JSON.stringify(this.preferences),
    );
    return { ...this.preferences };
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
