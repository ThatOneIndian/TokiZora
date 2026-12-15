import type { WeekStart, YearPlan } from '../bridge';
import { addDays, getWeekStartOf, parseDateParts } from './dates';

export interface YearDay {
  date: string;
  dayNumber: number;
  busyLevel: number;
  holiday?: string;
  hasNote: boolean;
}

export interface YearBarPiece {
  itemId: string;
  title: string;
  isTrip: boolean;
  colorHex?: string;
  /** First column (0 to 6) and how many it covers in this week. */
  col: number;
  span: number;
  lane: 0 | 1;
}

export interface YearWeek {
  /** Seven cells; null where the day belongs to another month. */
  days: (YearDay | null)[];
  bars: YearBarPiece[];
  /** Plans of this week that did not fit in two lanes. */
  extra: number;
}

export interface YearMark {
  itemId: string;
  title: string;
  date: string;
  dayNumber: number;
  colorHex?: string;
}

export interface YearMonth {
  /** `2026-12` */
  month: string;
  name: string;
  weeks: YearWeek[];
  marks: YearMark[];
  /** The marks that did not fit under the month. */
  moreMarks: number;
}

export const MAX_LANES = 2;
export const MAX_MARKS = 4;

const MONTH_NAMES = Array.from({ length: 12 }, (_, i) =>
  new Intl.DateTimeFormat('en-GB', { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2000, i, 15))),
);

const LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
/** One letter for each column of a week that starts on `weekStart`. */
export function weekdayLetters(weekStart: WeekStart): string[] {
  const first = { sunday: 0, monday: 1, saturday: 6 }[weekStart];
  return Array.from({ length: 7 }, (_, i) => LETTERS[(first + i) % 7]);
}

const daysBetween = (from: string, to: string): number => {
  const [fy, fm, fd] = parseDateParts(from);
  const [ty, tm, td] = parseDateParts(to);
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86_400_000);
};

/** The twelve months of a plan, week by week, with bars cut to each week and packed into two lanes. */
export function buildYearMonths(plan: YearPlan, weekStart: WeekStart): YearMonth[] {
  const byDate = new Map(plan.days.map((day) => [day.date, day]));
  const bars = [...plan.bars].sort(
    (a, b) => Number(b.isTrip) - Number(a.isTrip) || a.lane - b.lane || a.startDate.localeCompare(b.startDate) || a.title.localeCompare(b.title),
  );
  return Array.from({ length: 12 }, (_, m) => {
    const month = `${plan.year}-${String(m + 1).padStart(2, '0')}`;
    const first = `${month}-01`;
    const last = new Date(Date.UTC(plan.year, m + 1, 0)).toISOString().slice(0, 10);
    const weeks: YearWeek[] = [];
    for (let start = getWeekStartOf(first, weekStart); start <= last; start = addDays(start, 7)) {
      const dates = Array.from({ length: 7 }, (_, i) => addDays(start, i));
      const days = dates.map((date) => {
        const day = date.startsWith(month) ? byDate.get(date) : undefined;
        return day
          ? { date, dayNumber: Number(date.slice(8)), busyLevel: day.busyLevel, holiday: day.holiday, hasNote: day.hasNote === true }
          : null;
      });
      const firstCol = days.findIndex((day) => day !== null);
      const lastCol = days.map((day) => day !== null).lastIndexOf(true);
      const laneEnds: number[] = [];
      const pieces: YearBarPiece[] = [];
      let extra = 0;
      for (const bar of bars) {
        const from = Math.max(firstCol, daysBetween(start, bar.startDate));
        const to = Math.min(lastCol, daysBetween(start, bar.endDate));
        if (from > to) {
          continue;
        }
        const lane = laneEnds.findIndex((end) => end < from);
        const free = lane >= 0 ? lane : laneEnds.length < MAX_LANES ? laneEnds.length : -1;
        if (free < 0) {
          extra += 1;
          continue;
        }
        laneEnds[free] = to;
        pieces.push({ itemId: bar.itemId, title: bar.title, isTrip: bar.isTrip, colorHex: bar.colorHex, col: from, span: to - from + 1, lane: free as 0 | 1 });
      }
      weeks.push({ days, bars: pieces, extra });
    }
    const marks = plan.marks
      .filter((mark) => mark.date.startsWith(month))
      .sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title))
      .map((mark) => ({ itemId: mark.itemId, title: mark.title, date: mark.date, dayNumber: Number(mark.date.slice(8)), colorHex: mark.colorHex }));
    return { month, name: MONTH_NAMES[m], weeks, marks: marks.slice(0, MAX_MARKS), moreMarks: Math.max(0, marks.length - MAX_MARKS) };
  });
}

/** Months across the screen: 4 on a desktop, 3 on a tablet, 2 on a phone. */
export function yearColumns(width: number): number {
  return width >= 1000 ? 4 : width >= 600 ? 3 : 2;
}

/** The date a key moves to inside a month, or null when it leaves the month or the key is not one of ours. */
export function stepInMonth(date: string, key: string, month: string): string | null {
  const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
  const delta: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
  const next =
    key === 'Home' ? `${month}-01` : key === 'End' ? `${month}-${String(last).padStart(2, '0')}` : key in delta ? addDays(date, delta[key]) : null;
  return next && next.startsWith(month) ? next : null;
}
