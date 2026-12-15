import type { UpcomingAlert } from '../bridge';

export const RING_LIMIT_MS = 5 * 60_000;
export const SNOOZE_MS = 5 * 60_000;
/** The notice used for an alarm whose own item says nothing. */
export const ALARM_LEAD_MIN = 5;

/** What was answered, and since when each alarm has been ringing. */
export interface AlarmMemory {
  answered: Set<string>;
  snoozedUntil: Map<string, number>;
  rangSince: Map<string, number>;
}

export function newAlarmMemory(): AlarmMemory {
  return { answered: new Set(), snoozedUntil: new Map(), rangSince: new Map() };
}

/** An alarm is worth ringing until 5 minutes past its start, or past the end of its snooze. */
function ringEnd(alert: UpcomingAlert, memory: AlarmMemory): number {
  return Math.max(alert.startMs, memory.snoozedUntil.get(alert.key) ?? 0) + RING_LIMIT_MS;
}

/** The core stops naming an alert once it has started; one that may still ring is kept. */
export function keepStarted(known: UpcomingAlert[], fresh: UpcomingAlert[], memory: AlarmMemory, nowMs: number): UpcomingAlert[] {
  const started = known.filter(
    (a) => a.startMs <= nowMs && nowMs < ringEnd(a, memory) && !fresh.some((f) => f.key === a.key),
  );
  return [...started, ...fresh];
}

/** The alarm that should ring now: due, not long past, not answered, not snoozed, and not ringing for 5 minutes yet. */
export function alarmToRing(alerts: UpcomingAlert[], memory: AlarmMemory, nowMs: number): UpcomingAlert | null {
  return (
    alerts.find(
      (a) =>
        a.isUrgent === true &&
        a.fireAtMs <= nowMs &&
        nowMs < ringEnd(a, memory) &&
        !memory.answered.has(a.key) &&
        nowMs >= (memory.snoozedUntil.get(a.key) ?? 0) &&
        nowMs - (memory.rangSince.get(a.key) ?? nowMs) < RING_LIMIT_MS,
    ) ?? null
  );
}

export function dismissAlarm(memory: AlarmMemory, key: string): void {
  memory.answered.add(key);
}

export function snoozeAlarm(memory: AlarmMemory, key: string, nowMs: number): void {
  memory.snoozedUntil.set(key, nowMs + SNOOZE_MS);
  memory.rangSince.delete(key);
}
