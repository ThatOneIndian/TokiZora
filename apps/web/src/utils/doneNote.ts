import type { CalendarItem, WeekStart } from '../bridge';
import { MONTH_SHORT_NAMES, getWeekStartOf, parseDateParts, utcIsoToZonedParts } from './dates';

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/**
 * The item that came back after another was ticked off, and the one it follows. The core names it
 * `water~2` after `water`, then `water~3`.
 */
export function followOnOf(affectedIds: string[]): { id: string; prevId: string } | null {
  for (const id of affectedIds) {
    const match = /^(.+)~(\d+)$/.exec(id);
    const n = match ? Number(match[2]) : 0;
    if (match && n >= 2) {
      const prevId = n === 2 ? match[1] : `${match[1]}~${n - 1}`;
      if (affectedIds.includes(prevId)) {
        return { id, prevId };
      }
    }
  }
  return null;
}

/** `1 Jul` */
export function dayMonth(date: string): string {
  const [, m, d] = parseDateParts(date);
  return `${d} ${MONTH_SHORT_NAMES[m - 1]}`;
}

/** When the next one is: "27 Dec", "week of 11 Jan", "January"; null with no time and no bucket. */
export function nextWhen(next: CalendarItem, viewTz: string, weekStart: WeekStart): string | null {
  const mode = next.timeMode;
  switch (mode.kind) {
    case 'fixedUtc':
      return dayMonth(utcIsoToZonedParts(mode.startUtc, viewTz).dateStr);
    case 'floatingLocal':
      return dayMonth(mode.startLocal.slice(0, 10));
    case 'allDay':
      return dayMonth(mode.startDate);
    case 'unscheduled':
      if (!next.bucket) {
        return null;
      }
      return next.bucket.span === 'week'
        ? `week of ${dayMonth(getWeekStartOf(next.bucket.from, weekStart))}`
        : MONTH_NAMES[parseDateParts(next.bucket.from)[1] - 1];
  }
}

/** `Done “Water plants”. Next: 27 Dec` */
export function doneNote(done: CalendarItem, next: CalendarItem, viewTz: string, weekStart: WeekStart): string {
  const when = nextWhen(next, viewTz, weekStart);
  return `Done “${done.title}”${when ? `. Next: ${when}` : ''}`;
}
