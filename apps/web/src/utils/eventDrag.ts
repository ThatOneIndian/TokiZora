import type { ProjectedTimedItem, QuietHoursSummary, TimeAdjustment } from '../bridge';
import { formatClock } from './clock';
import { diffDateDays } from './dates';

/** Where a dragged event would land, and the change that puts it there. */
export interface EventDrag {
  projected: ProjectedTimedItem;
  dateStr: string;
  startMin: number;
  /** After 1440 when the event runs past midnight. */
  endMin: number;
  by: Required<TimeAdjustment>;
}

const STEP_MIN = 15;
const DAY_MIN = 1440;
/** Closer than this to where it was, an event keeps its exact minute. */
const KEEP_MIN = 8;

/** Quarter hours, except that "almost where it was" means exactly where it was. */
function snap(raw: number, original: number): number {
  return Math.abs(raw - original) < KEEP_MIN ? original : Math.round(raw / STEP_MIN) * STEP_MIN;
}

const clamp = (value: number, low: number, high: number): number =>
  Math.max(low, Math.min(high, value));

/**
 * Moves an event so that it starts near `rawStartMin` on `dateStr`. Folded quiet hours are a wall.
 * The phone apps follow the same rules (`GridScale`).
 */
export function dragMove(
  projected: ProjectedTimedItem,
  rawStartMin: number,
  dateStr: string,
  quiet: QuietHoursSummary,
): EventDrag {
  const beforeQuiet = quiet.collapsed && projected.startMin < quiet.startMin;
  const low = quiet.collapsed && !beforeQuiet ? quiet.endMin : 0;
  const high = (beforeQuiet ? quiet.startMin : DAY_MIN) - STEP_MIN;
  const startMin = snap(clamp(rawStartMin, low, high), projected.startMin);
  const minutes = startMin - projected.startMin;
  return {
    projected,
    dateStr,
    startMin,
    endMin: projected.endMin + minutes,
    by: { days: diffDateDays(projected.date, dateStr), minutes, lengthDeltaMin: 0 },
  };
}

/** Moves the end of an event near `rawEndMin`, keeping at least a quarter of an hour. */
export function dragResize(
  projected: ProjectedTimedItem,
  rawEndMin: number,
  quiet: QuietHoursSummary,
): EventDrag {
  const beforeQuiet = quiet.collapsed && projected.endMin <= quiet.startMin;
  const low = projected.startMin + STEP_MIN;
  const high = beforeQuiet ? quiet.startMin : DAY_MIN;
  const endMin = clamp(snap(rawEndMin, projected.endMin), Math.min(low, high), high);
  return {
    projected,
    dateStr: projected.date,
    startMin: projected.startMin,
    endMin,
    by: { days: 0, minutes: 0, lengthDeltaMin: endMin - projected.endMin },
  };
}

/** False when the card is cut at midnight: its lower edge is not where the event ends. */
export function canResize(projected: ProjectedTimedItem): boolean {
  const mode = projected.item.timeMode;
  const [start, end] =
    mode.kind === 'fixedUtc'
      ? [mode.startUtc, mode.endUtc]
      : mode.kind === 'floatingLocal'
        ? [`${mode.startLocal}Z`, `${mode.endLocal}Z`]
        : ['', ''];
  const length = (Date.parse(end) - Date.parse(start)) / 60_000;
  return projected.endMin < DAY_MIN || length <= projected.endMin - projected.startMin;
}

export function isUnchanged({ by }: EventDrag): boolean {
  return by.days === 0 && by.minutes === 0 && by.lengthDeltaMin === 0;
}

export function dragLabel({ startMin, endMin }: EventDrag): string {
  return `${formatClock(startMin)}–${formatClock(endMin > DAY_MIN ? endMin - DAY_MIN : endMin)}`;
}
