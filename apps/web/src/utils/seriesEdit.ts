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

export function isYearly(rrule: string | null | undefined): boolean {
  return /FREQ=YEARLY/i.test(rrule ?? '');
}

export const AFTER_DONE_DEFAULT = 14;
export const AFTER_DONE_MAX = 3650;

/** A repeat choice of the form: it drops what it excludes (days after done, the counted year). */
export function chooseRepeat(item: CalendarItem, rrule: string | null): CalendarItem {
  return {
    ...item,
    rrule,
    repeatAfterDays: undefined,
    startYear: isYearly(rrule) ? item.startYear : undefined,
  };
}

/** "Days after it is done…": no days of its own, nothing counted. */
export function chooseRepeatAfterDone(item: CalendarItem, days: number | null | undefined): CalendarItem {
  return { ...item, rrule: null, repeatAfterDays: days ?? AFTER_DONE_DEFAULT, startYear: undefined };
}

/** The year typed in "Counts from": four digits and not after the item's own year, else nothing. */
export function countedYear(text: string, ownYear: number): number | undefined {
  const year = /^\d{4}$/.test(text.trim()) ? Number(text) : NaN;
  return year >= 1 && year <= ownYear ? year : undefined;
}

/** The days typed in "days after it is done", held to what the core accepts. */
export function afterDoneDays(text: string): number | null {
  const days = Number(text);
  return /^\d+$/.test(text.trim()) && days >= 1 ? Math.min(days, AFTER_DONE_MAX) : null;
}
