import type { CalendarItem, SeriesScope } from '../bridge';

/** The repeat choices offered in the form; the phone apps offer the same ones. */
export const REPEAT_OPTIONS: ReadonlyArray<{ rrule: string | null; label: string }> = [
  { rrule: null, label: 'Never' },
  { rrule: 'FREQ=DAILY', label: 'Every day' },
  { rrule: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', label: 'Every weekday' },
  { rrule: 'FREQ=WEEKLY', label: 'Every week' },
  { rrule: 'FREQ=MONTHLY', label: 'Every month' },
  { rrule: 'FREQ=YEARLY', label: 'Every year' },
];

/**
 * Which parts of a series the edit of one occurrence can apply to. None when nothing changed; a
 * single one needs no question.
 */
export function scopesForEdit(base: CalendarItem, item: CalendarItem): SeriesScope[] {
  const same = (a: CalendarItem, b: CalendarItem): boolean => JSON.stringify(a) === JSON.stringify(b);
  if (same(base, item)) {
    return [];
  }
  // Done or without a date is about this one only.
  if (item.timeMode.kind === 'unscheduled' || same(base, { ...item, isCompleted: base.isCompleted })) {
    return ['one'];
  }
  if (base.rrule !== item.rrule) {
    return item.rrule ? ['following', 'all'] : ['following'];
  }
  return ['one', 'following', 'all'];
}
