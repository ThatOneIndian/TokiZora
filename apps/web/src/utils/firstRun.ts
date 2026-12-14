import { SNAPSHOT_STORAGE_KEY } from '../bridge';

/** Set the moment first-run setup is offered, so it is offered once and never again. */
export const SETUP_SEEN_KEY = 'tokizora.v1.setupSeen';

type Store = Pick<Storage, 'getItem' | 'setItem'>;

function browserStore(): Store | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** True when this browser has never saved a calendar (read before the engine starts and saves one). */
export function hasNoSavedCalendar(store: Store | null = browserStore()): boolean {
  try {
    return !!store && store.getItem(SNAPSHOT_STORAGE_KEY) === null;
  } catch {
    return false;
  }
}

/**
 * Marks setup as offered and says whether to show it now. The mark is written first: a reload, a
 * crash or a closed tab must never bring the sheet back. A browser that will not store the mark
 * never shows it, rather than showing it on every start.
 */
export function claimFirstRun(store: Store | null = browserStore()): boolean {
  try {
    if (!store || store.getItem(SETUP_SEEN_KEY) !== null) {
      return false;
    }
    store.setItem(SETUP_SEEN_KEY, '1');
    return store.getItem(SETUP_SEEN_KEY) === '1';
  } catch {
    return false;
  }
}
