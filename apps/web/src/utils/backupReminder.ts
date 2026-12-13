/** The web app's once-a-month nudge to make a backup. State lives under its own key. */
export const REMINDER_STORAGE_KEY = 'tokizora.v1.backupReminder';
export const REMINDER_AFTER_MS = 30 * 24 * 60 * 60 * 1000;

export interface ReminderState {
  firstUseMs: number | null;
  lastBackupMs: number | null;
  quietUntilMs: number | null;
}

export const EMPTY_REMINDER: ReminderState = { firstUseMs: null, lastBackupMs: null, quietUntilMs: null };

export interface ReminderContext {
  nowMs: number;
  /** How many items the calendar holds: an empty one has nothing to lose. */
  itemCount: number;
  /** Any sheet or question is open: the note waits. */
  busy: boolean;
  /** The Mac app has its own daily copies and never shows it. */
  desktop: boolean;
}

/** Over 30 days since the last backup, or 30 days since first use when there never was one. */
export function shouldRemind(state: ReminderState, ctx: ReminderContext): boolean {
  if (ctx.desktop || ctx.busy || ctx.itemCount === 0) {
    return false;
  }
  if (state.quietUntilMs !== null && ctx.nowMs < state.quietUntilMs) {
    return false;
  }
  if (state.lastBackupMs !== null) {
    return ctx.nowMs - state.lastBackupMs > REMINDER_AFTER_MS;
  }
  return state.firstUseMs !== null && ctx.nowMs - state.firstUseMs >= REMINDER_AFTER_MS;
}

/** Reads what was saved; anything unreadable counts as never having been set. */
export function parseReminder(raw: string | null): ReminderState {
  try {
    const value = JSON.parse(raw ?? 'null') as Partial<Record<keyof ReminderState, unknown>> | null;
    const at = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    return {
      firstUseMs: at(value?.firstUseMs),
      lastBackupMs: at(value?.lastBackupMs),
      quietUntilMs: at(value?.quietUntilMs),
    };
  } catch {
    return EMPTY_REMINDER;
  }
}
