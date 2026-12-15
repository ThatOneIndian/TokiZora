import type { CalendarItem } from '../bridge';

type Copied = Pick<CalendarItem, 'copies'>;

/** Strips show at most this many calendars; the spoken and written lists name all of them. */
export const MAX_COPY_STRIPS = 3;

/** "Work, Family": the other calendars that hold the same event; empty for none. */
export function copyNames(item: Copied): string {
  return (item.copies ?? []).map((copy) => copy.calendarName).join(', ');
}

/** ", also in Work, Family" to end a spoken label. */
export function copiesSpoken(item: Copied): string {
  const names = copyNames(item);
  return names ? `, also in ${names}` : '';
}

/** "Also in Work, Family" for the details of an item. */
export function copiesLine(item: Copied): string {
  const names = copyNames(item);
  return names ? `Also in ${names}` : '';
}
