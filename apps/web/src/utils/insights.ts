import type { WeekStart } from '../bridge';
import { addDays, addMonths, getWeekStartOf, parseDateParts } from './dates';

export type InsightsSpan = 'week' | 'month';

export interface InsightsRange {
  startDate: string;
  endDate: string;
}

const first = (date: string): string => `${date.slice(0, 7)}-01`;

/** The week or month that lies `back` steps before the one `today` is in. */
export function insightsRange(span: InsightsSpan, today: string, weekStart: WeekStart, back: number): InsightsRange {
  if (span === 'week') {
    const startDate = addDays(getWeekStartOf(today, weekStart), -7 * back);
    return { startDate, endDate: addDays(startDate, 6) };
  }
  const startDate = first(addMonths(first(today), -back));
  return { startDate, endDate: addDays(first(addMonths(startDate, 1)), -1) };
}

const MONTHS = Array.from({ length: 12 }, (_, i) =>
  new Intl.DateTimeFormat('en-GB', { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2000, i, 15))),
);

/** "14 to 20 December 2026", "28 December 2026 to 3 January 2027" or "December 2026". */
export function insightsTitle(span: InsightsSpan, { startDate, endDate }: InsightsRange): string {
  const [sy, sm, sd] = parseDateParts(startDate);
  if (span === 'month') {
    return `${MONTHS[sm - 1]} ${sy}`;
  }
  const [ey, em, ed] = parseDateParts(endDate);
  if (sy !== ey) {
    return `${sd} ${MONTHS[sm - 1]} ${sy} to ${ed} ${MONTHS[em - 1]} ${ey}`;
  }
  return sm === em ? `${sd} to ${ed} ${MONTHS[em - 1]} ${ey}` : `${sd} ${MONTHS[sm - 1]} to ${ed} ${MONTHS[em - 1]} ${ey}`;
}

/** Height of a day's bar as a share of the longest day; a day with time never vanishes. */
export function barShare(minutes: number, longest: number): number {
  return minutes <= 0 || longest <= 0 ? 0 : Math.max(0.04, minutes / longest);
}
