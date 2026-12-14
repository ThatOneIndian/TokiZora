import type { CalendarItem } from '../bridge';

/** "today", "tomorrow", "in 12 days", from the number of days the core counted. */
export function countdownWords(days: number): string {
  if (days <= 0) {
    return 'today';
  }
  return days === 1 ? 'tomorrow' : `in ${days} days`;
}

/** Whether an item is counted down to when it does not say: trips are, the rest are not. */
export function countsDownByDefault(item: Pick<CalendarItem, 'kind'>): boolean {
  return item.kind === 'context';
}

export function repeatsDaily(rrule: string | null | undefined): boolean {
  return /FREQ=DAILY/i.test(rrule ?? '');
}

/** What a trip's head says before it begins: "Tomorrow", "in 12 days"; nothing when it opted out. */
export function tripWait(startsInDays: number, counts: boolean): string | null {
  if (!counts || startsInDays <= 0) {
    return null;
  }
  return startsInDays === 1 ? 'Tomorrow' : countdownWords(startsInDays);
}
