import { useCallback, useSyncExternalStore } from 'react';
import type { CalendarItem } from '../bridge';

/** All-day items shown per day before "+N more"; fewer on a phone. */
export function allDayLimit(windowWidth: number): number {
  return windowWidth < 600 ? 2 : 3;
}

export interface AllDaySplit {
  shown: CalendarItem[];
  hidden: number;
}

/**
 * What a closed day shows: the first `limit` items in the core's order. An item with a conflict is never hidden, and a
 * lone item that would be left over is shown, since "+1 more" says no more than the item would.
 */
export function splitAllDay(items: CalendarItem[], limit: number): AllDaySplit {
  const keep = items.map((item, index) => index < limit || item.syncState === 'conflict');
  const left = keep.filter((kept) => !kept).length;
  if (left === 1) {
    return { shown: items, hidden: 0 };
  }
  return { shown: items.filter((_, index) => keep[index]), hidden: left };
}

/** "Tuesday 8 December" */
export function dayPhrase(date: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
      .formatToParts(new Date(`${date}T12:00:00Z`))
      .map((part) => [part.type, part.value]),
  );
  return `${parts.weekday} ${parts.day} ${parts.month}`;
}

const opened = new Set<string>();
const listeners = new Set<() => void>();

/** Which days have their all-day items opened; kept while the app is open, not saved. */
export function useAllDayOpened(date: string): [boolean, (open: boolean) => void] {
  const isOpen = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => opened.has(date),
    () => false,
  );
  const set = useCallback(
    (open: boolean) => {
      if (open) {
        opened.add(date);
      } else {
        opened.delete(date);
      }
      listeners.forEach((listener) => listener());
    },
    [date],
  );
  return [isOpen, set];
}
