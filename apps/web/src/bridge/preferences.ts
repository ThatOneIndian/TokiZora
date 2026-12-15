import { DEFAULT_SECONDARY_TZS, DEFAULT_VIEW_TZ } from '../data/seed';
import type { ThemeMode } from '../theme/tokens';

export type ViewMode = 'day' | 'week' | 'month' | 'year';

/** What the user picked: a fixed theme, or the one that follows the light of the day. */
export type ThemeChoice = ThemeMode | 'dynamic';

/** The yes/no choices about how views look, kept together so a new one needs only a line in the table below. */
export type ViewSwitch = 'busyShading' | 'goldenHours' | 'softenRepeating' | 'insights';

export const VIEW_SWITCH_DEFAULTS: Record<ViewSwitch, boolean> = {
  busyShading: true,
  goldenHours: false,
  softenRepeating: false,
  insights: false,
};

/** A switch as the user has it: set by them, else its default. */
export function switchOn(preferences: Pick<UserPreferences, 'switches'>, name: ViewSwitch): boolean {
  return preferences.switches[name] ?? VIEW_SWITCH_DEFAULTS[name];
}

/** Keeps the known switches that hold a boolean; anything else is dropped. */
export function sanitizeSwitches(candidate: unknown): Partial<Record<ViewSwitch, boolean>> {
  const result: Partial<Record<ViewSwitch, boolean>> = {};
  if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
    for (const key of Object.keys(VIEW_SWITCH_DEFAULTS) as ViewSwitch[]) {
      const value = (candidate as Record<string, unknown>)[key];
      if (typeof value === 'boolean') {
        result[key] = value;
      }
    }
  }
  return result;
}

export interface UserPreferences {
  theme: ThemeChoice;
  viewTz: string;
  secondaryTimeZones: string[];
  viewMode: ViewMode;
  quietHoursCollapsed: boolean;
  tbdDrawerOpen: boolean;
  /** Only the switches the user has set; the rest follow `VIEW_SWITCH_DEFAULTS`. */
  switches: Partial<Record<ViewSwitch, boolean>>;
}

export interface StorageAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  /**
   * False when the last write of `key` only reached memory because the browser refused it (quota,
   * private mode). Absent means every write is as lasting as the adapter itself.
   */
  persisted?(key: string): boolean;
}


export const SNAPSHOT_STORAGE_KEY = 'tokizora.v1.snapshot';
export const PREFERENCES_STORAGE_KEY = 'tokizora.v1.preferences';
/** What the last restore replaced, as backup text (see `restoreBackup`). */
export const BEFORE_RESTORE_STORAGE_KEY = 'tokizora.v1.beforeRestore';
/** Prefix for verbatim backups of a saved snapshot that could not be loaded. */
export const SNAPSHOT_BACKUP_KEY_PREFIX = 'tokizora.v1.snapshot.backup.';

/**
 * Set when saved calendar data existed but could not be loaded at startup. The raw data is
 * never overwritten silently: it is copied to `backupKey` first, and if that copy fails the
 * transport stops writing the snapshot so the original stays intact.
 */
export interface StartupRecovery {
  reason: string;
  /** Storage key holding the untouched original, or null if it could not be copied. */
  backupKey: string | null;
  /** False when the backup failed: edits this session are kept in memory only. */
  persistenceEnabled: boolean;
}

/** Returns true when the write landed (storage quota / private mode can reject it). */
export function tryWriteStorage(storage: StorageAdapter, key: string, value: string): boolean {
  try {
    storage.setItem(key, value);
    return storage.getItem(key) === value;
  } catch {
    return false;
  }
}

/** A write that is known to be lasting: unlike `tryWriteStorage`, a fallback to memory says no. */
export function writeDurably(storage: StorageAdapter, key: string, value: string): boolean {
  return tryWriteStorage(storage, key, value) && (storage.persisted?.(key) ?? true);
}

export const MAX_SECONDARY_TIMEZONES = 3;

export const DEFAULT_PREFERENCES: UserPreferences = {
  theme: 'yozora',
  viewTz: DEFAULT_VIEW_TZ,
  secondaryTimeZones: [...DEFAULT_SECONDARY_TZS],
  viewMode: 'week',
  quietHoursCollapsed: true,
  tbdDrawerOpen: true,
  switches: {},
};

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

export function createSafeBrowserStorage(): StorageAdapter {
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
    persisted(key: string): boolean {
      return !dirtyFallbackKeys.has(key) && !deletedKeys.has(key);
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

export function isValidTimeZone(tz: string): boolean {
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

export function resolveValidTimeZone(candidate: unknown, fallback: string): string {
  if (typeof candidate === 'string') {
    const trimmed = candidate.trim();
    if (isValidTimeZone(trimmed)) {
      return trimmed;
    }
  }
  const trimmedFallback = fallback.trim();
  return isValidTimeZone(trimmedFallback) ? trimmedFallback : DEFAULT_VIEW_TZ;
}

export function sanitizeSecondaryTimeZones(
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

export function sanitizePreferences(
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
  const theme: ThemeChoice =
    candidate.theme === 'yozora' || candidate.theme === 'asazora' || candidate.theme === 'dynamic'
      ? candidate.theme
      : base.theme;
  const viewMode: ViewMode =
    candidate.viewMode === 'day' ||
    candidate.viewMode === 'week' ||
    candidate.viewMode === 'month' ||
    candidate.viewMode === 'year'
      ? candidate.viewMode
      : candidate.viewMode === 'rolling4w' // Saved before Month replaced the 4-week view.
        ? 'month'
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

  const switches = 'switches' in candidate ? sanitizeSwitches(candidate.switches) : base.switches;

  return {
    theme,
    viewTz,
    secondaryTimeZones,
    viewMode,
    quietHoursCollapsed,
    tbdDrawerOpen,
    switches,
  };
}

export function safeReadStorage(storage: StorageAdapter, key: string): string | null {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

export function safeWriteStorage(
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

/**
 * Computes the next preferences for an `updatePreferences(patch)` call. Shared by every
 * transport so web (localStorage) and desktop (SQLite) sanitise identically.
 *
 * `isSupportedTz` lets the transport veto time zones its engine cannot project.
 */
export function applyPreferencesPatch(
  current: UserPreferences,
  patch: Partial<UserPreferences>,
  isSupportedTz: (tz: string) => boolean,
): UserPreferences {
  let effectivePatch: Partial<UserPreferences> = patch;
  // If switching primary `viewTz` to a timezone that was pinned as a companion
  // without explicitly overwriting `secondaryTimeZones`, swap the previous primary
  // into its slot so the user keeps seeing their home timezone alongside.
  if (typeof patch.viewTz === 'string' && patch.secondaryTimeZones === undefined) {
    const trimmedNext = patch.viewTz.trim();
    const idx = current.secondaryTimeZones.indexOf(trimmedNext);
    if (idx >= 0 && trimmedNext !== current.viewTz) {
      const swapped = [...current.secondaryTimeZones];
      swapped[idx] = current.viewTz;
      effectivePatch = { ...patch, secondaryTimeZones: swapped };
    }
  }

  if (patch.switches) {
    // Key by key: a patch that sets one switch leaves the others as they were.
    effectivePatch = { ...effectivePatch, switches: { ...current.switches, ...sanitizeSwitches(patch.switches) } };
  }

  const next = sanitizePreferences({ ...current, ...effectivePatch }, current);
  if (next.viewTz !== current.viewTz && !isSupportedTz(next.viewTz)) {
    next.viewTz = current.viewTz;
    next.secondaryTimeZones = sanitizeSecondaryTimeZones(
      current.secondaryTimeZones,
      [],
      current.viewTz,
    );
  }
  next.secondaryTimeZones = next.secondaryTimeZones.filter(isSupportedTz);
  return next;
}

/** Startup preferences: defaults + stored JSON, validated against what the engine supports. */
export function resolveInitialPreferences(
  rawStored: string | null,
  defaults: Partial<UserPreferences> | undefined,
  isSupportedTz: (tz: string) => boolean,
): UserPreferences {
  const basePreferences = sanitizePreferences(defaults, DEFAULT_PREFERENCES);
  let preferences: UserPreferences = { ...basePreferences };
  if (rawStored) {
    try {
      preferences = sanitizePreferences(JSON.parse(rawStored), basePreferences);
    } catch {
      preferences = { ...basePreferences };
    }
  }

  if (!isSupportedTz(preferences.viewTz)) {
    const fallbackViewTz = isSupportedTz(basePreferences.viewTz)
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

  return {
    ...preferences,
    secondaryTimeZones: preferences.secondaryTimeZones.filter(isSupportedTz),
  };
}

