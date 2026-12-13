import { useCallback, useEffect, useState } from 'react';
import {
  EMPTY_REMINDER,
  REMINDER_AFTER_MS,
  REMINDER_STORAGE_KEY,
  parseReminder,
  shouldRemind,
  type ReminderState,
} from '../utils/backupReminder';

function load(): ReminderState {
  try {
    return parseReminder(globalThis.localStorage?.getItem(REMINDER_STORAGE_KEY) ?? null);
  } catch {
    return EMPTY_REMINDER;
  }
}

function save(state: ReminderState): void {
  try {
    globalThis.localStorage?.setItem(REMINDER_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // A browser that cannot store this simply asks again next time.
  }
}

export interface BackupReminder {
  visible: boolean;
  /** "Not now": quiet for another 30 days. */
  dismiss: () => void;
  /** A backup was made, from anywhere. */
  noteBackup: () => void;
}

/** Decides when the web app shows its backup note. Never makes a backup by itself. */
export function useBackupReminder(options: {
  ready: boolean;
  itemCount: number;
  busy: boolean;
  desktop: boolean;
  nowMs: number;
}): BackupReminder {
  const { ready, itemCount, busy, desktop, nowMs } = options;
  const [state, setState] = useState<ReminderState>(load);

  const update = useCallback((patch: Partial<ReminderState>) => {
    setState((current) => {
      const next = { ...current, ...patch };
      save(next);
      return next;
    });
  }, []);

  // First use counts from the first time the calendar opens.
  useEffect(() => {
    if (ready && !desktop && state.firstUseMs === null) {
      update({ firstUseMs: Date.now() });
    }
  }, [ready, desktop, state.firstUseMs, update]);

  return {
    visible: ready && shouldRemind(state, { nowMs, itemCount, busy, desktop }),
    dismiss: useCallback(() => update({ quietUntilMs: Date.now() + REMINDER_AFTER_MS }), [update]),
    noteBackup: useCallback(() => update({ lastBackupMs: Date.now() }), [update]),
  };
}
