import type { QuietHoursSummary, TimeMode, WeekStart } from '../bridge';
import { formatClock } from './clock';

export interface TimezoneOption {
  tz: string;
  label: string;
  shortLabel: string;
}

export const TIMEZONE_OPTIONS: readonly TimezoneOption[] = [
  { tz: 'America/Los_Angeles', label: 'Los Angeles (LA)', shortLabel: 'LA' },
  { tz: 'Asia/Tokyo', label: 'Tokyo (JST)', shortLabel: 'JST' },
  { tz: 'America/New_York', label: 'New York (ET)', shortLabel: 'ET' },
  { tz: 'America/Chicago', label: 'Chicago (CT)', shortLabel: 'CT' },
  { tz: 'Europe/London', label: 'London (UK)', shortLabel: 'LON' },
  { tz: 'Europe/Paris', label: 'Paris (CET)', shortLabel: 'PAR' },
  { tz: 'Asia/Seoul', label: 'Seoul (KST)', shortLabel: 'KST' },
  { tz: 'Australia/Sydney', label: 'Sydney (AET)', shortLabel: 'SYD' },
  { tz: 'UTC', label: 'UTC', shortLabel: 'UTC' },
] as const;

export function getTimezoneOption(tz: string): TimezoneOption {
  const found = TIMEZONE_OPTIONS.find((opt) => opt.tz === tz);
  if (found) {
    return found;
  }
  const parts = tz.split('/');
  const city = (parts[parts.length - 1] ?? tz).replace(/_/g, ' ');
  return { tz, label: city, shortLabel: city.slice(0, 4).toUpperCase() };
}

function pad2(n: number): string {
  return String(Math.trunc(n)).padStart(2, '0');
}

export function parseDateParts(dateStr: string): [number, number, number] {
  const trimmed = dateStr.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) {
    throw new Error(`Invalid YYYY-MM-DD date string: ${dateStr}`);
  }
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const check = new Date(Date.UTC(y, m - 1, d));
  if (
    check.getUTCFullYear() !== y ||
    check.getUTCMonth() + 1 !== m ||
    check.getUTCDate() !== d
  ) {
    throw new Error(`Invalid calendar date: ${dateStr}`);
  }
  return [y, m, d];
}

export function addDays(dateStr: string, deltaDays: number): string {
  const [y, m, d] = parseDateParts(dateStr);
  const utc = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return `${utc.getUTCFullYear()}-${pad2(utc.getUTCMonth() + 1)}-${pad2(utc.getUTCDate())}`;
}

/** Day of the week (0 Sunday ... 6 Saturday) each week start begins on. */
const WEEK_START_DAY: Record<WeekStart, number> = { sunday: 0, monday: 1, saturday: 6 };

/** The first day of the week `dateStr` is in. */
export function getWeekStartOf(dateStr: string, weekStart: WeekStart): string {
  const [y, m, d] = parseDateParts(dateStr);
  const dayOfWeek = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return addDays(dateStr, -((dayOfWeek - WEEK_START_DAY[weekStart] + 7) % 7));
}

export function getWeekDates(anchorDateStr: string, weekStart: WeekStart = 'monday'): string[] {
  const first = getWeekStartOf(anchorDateStr, weekStart);
  return Array.from({ length: 7 }, (_, i) => addDays(first, i));
}

/** The same day `delta` months away, or that month's last day when it is shorter. */
export function addMonths(dateStr: string, delta: number): string {
  const [y, m, d] = parseDateParts(dateStr);
  const lastDay = new Date(Date.UTC(y, m + delta, 0));
  return `${lastDay.getUTCFullYear()}-${pad2(lastDay.getUTCMonth() + 1)}-${pad2(Math.min(d, lastDay.getUTCDate()))}`;
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

export const MONTH_SHORT_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

const WEEKDAY_SHORT_NAMES = [
  'Sun',
  'Mon',
  'Tue',
  'Wed',
  'Thu',
  'Fri',
  'Sat',
] as const;

export function formatMonthYear(dateStr: string): string {
  const [y, m] = parseDateParts(dateStr);
  return `${MONTH_NAMES[m - 1] ?? ''} ${y}`;
}

export interface DayHeaderParts {
  weekdayShort: string;
  dayNumber: string;
  monthShort: string;
  isFirstOfMonth: boolean;
}

export function formatDayHeaderParts(dateStr: string): DayHeaderParts {
  const [y, m, d] = parseDateParts(dateStr);
  const utc = new Date(Date.UTC(y, m - 1, d));
  return {
    weekdayShort: WEEKDAY_SHORT_NAMES[utc.getUTCDay()] ?? '',
    dayNumber: String(d),
    monthShort: MONTH_SHORT_NAMES[m - 1] ?? '',
    isFirstOfMonth: d === 1,
  };
}

export function formatDayHeader(dateStr: string): string {
  const parts = formatDayHeaderParts(dateStr);
  return `${parts.weekdayShort} ${parts.dayNumber}`;
}

/** `13 Dec 2026`: the one way the app writes a full date in text. */
export function formatFullDate(dateStr: string): string {
  const [y, m, d] = parseDateParts(dateStr);
  return `${d} ${MONTH_SHORT_NAMES[m - 1] ?? ''} ${y}`;
}

/** Minute of the day an instant falls on in `tz`. */
export function minuteInZone(utcIso: string, tz: string): number {
  return utcIsoToZonedParts(utcIso, tz).minuteOfDay;
}

export function formatMinutes(min: number): string {
  const clamped = Math.max(0, Math.min(1440, Math.round(min)));
  if (clamped === 1440) {
    return '24:00';
  }
  const hh = Math.floor(clamped / 60);
  const mm = clamped % 60;
  return `${pad2(hh)}:${pad2(mm)}`;
}

export function formatDuration(min: number): string {
  const total = Math.max(0, Math.round(min));
  const hours = Math.floor(total / 60);
  const mins = total % 60;
  if (hours > 0 && mins > 0) {
    return `${hours}h ${mins}m`;
  }
  if (hours > 0) {
    return `${hours}h`;
  }
  return `${mins}m`;
}

export function parseTimeToMinutes(timeStr: string): number {
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(timeStr.trim());
  if (!match) {
    return 0;
  }
  const hh = Math.max(0, Math.min(24, Number(match[1])));
  const mm = Math.max(0, Math.min(59, Number(match[2])));
  if (hh === 24) {
    return 1440;
  }
  return hh * 60 + mm;
}

interface ZonedWallClockParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function getZonedWallClockParts(
  utcMs: number,
  timeZone: string,
): ZonedWallClockParts {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts = formatter.formatToParts(new Date(utcMs));
  const read = (type: Intl.DateTimeFormatPartTypes): number => {
    const found = parts.find((p) => p.type === type);
    return found ? Number(found.value) : 0;
  };
  return {
    year: read('year'),
    month: read('month'),
    day: read('day'),
    hour: read('hour') % 24,
    minute: read('minute'),
    second: read('second'),
  };
}

export interface ZonedNowInfo {
  dateStr: string;
  minuteOfDay: number;
  localDateTimeStr: string;
}

export function getNowInTimeZone(
  viewTz: string,
  now: Date = new Date(),
): ZonedNowInfo {
  const parts = getZonedWallClockParts(now.getTime(), viewTz);
  const dateStr = `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`;
  const minuteOfDay = parts.hour * 60 + parts.minute;
  const localDateTimeStr = `${dateStr}T${pad2(parts.hour)}:${pad2(parts.minute)}:${pad2(parts.second)}`;
  return {
    dateStr,
    minuteOfDay,
    localDateTimeStr,
  };
}

function normalizeTimeWithSeconds(timeStr: string): [number, number, number] {
  const parts = timeStr.trim().split(':').map((p) => Number(p));
  const hh = Number.isFinite(parts[0]) ? parts[0] : 0;
  const mm = Number.isFinite(parts[1]) ? parts[1] : 0;
  const ss = Number.isFinite(parts[2]) ? parts[2] : 0;
  return [hh, mm, ss];
}

export function zonedLocalToUtcIso(
  dateStr: string,
  timeStr: string,
  tz: string,
): string {
  const [y, m, d] = parseDateParts(dateStr);
  const [hh, mm, ss] = normalizeTimeWithSeconds(timeStr);
  const targetAsUtcMs = Date.UTC(y, m - 1, d, hh, mm, ss);

  let utcMs = targetAsUtcMs;
  for (let i = 0; i < 3; i += 1) {
    const z = getZonedWallClockParts(utcMs, tz);
    const zonedAsUtcMs = Date.UTC(
      z.year,
      z.month - 1,
      z.day,
      z.hour,
      z.minute,
      z.second,
    );
    const diffMs = targetAsUtcMs - zonedAsUtcMs;
    if (diffMs === 0) {
      break;
    }
    utcMs += diffMs;
  }

  return new Date(utcMs).toISOString().replace('.000Z', 'Z');
}

export interface ZonedParts {
  dateStr: string;
  timeStr: string;
  timeWithSeconds: string;
  minuteOfDay: number;
}

export function utcIsoToZonedParts(utcIso: string, tz: string): ZonedParts {
  const ms = Date.parse(utcIso);
  if (!Number.isFinite(ms)) {
    throw new Error(`Invalid UTC ISO timestamp: ${utcIso}`);
  }
  const parts = getZonedWallClockParts(ms, tz);
  const dateStr = `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`;
  const timeStr = `${pad2(parts.hour)}:${pad2(parts.minute)}`;
  const timeWithSeconds = `${timeStr}:${pad2(parts.second)}`;
  const minuteOfDay = parts.hour * 60 + parts.minute;
  return {
    dateStr,
    timeStr,
    timeWithSeconds,
    minuteOfDay,
  };
}

export function buildTimeModeForSlot(
  dateStr: string,
  startMin: number,
  durationMin: number,
  kind: 'fixedUtc' | 'floatingLocal',
  viewTz: string,
): TimeMode {
  const safeStartMin = Math.max(0, Math.min(1439, Math.round(startMin)));
  const safeDuration = Math.max(15, Math.round(durationMin));
  const totalEndMin = safeStartMin + safeDuration;
  const dayOffset = Math.floor(totalEndMin / 1440);
  const endMinInDay = totalEndMin % 1440;

  const startTimeSec = `${formatMinutes(safeStartMin)}:00`;
  const endDateStr = dayOffset > 0 ? addDays(dateStr, dayOffset) : dateStr;
  const endTimeSec = `${formatMinutes(endMinInDay)}:00`;

  if (kind === 'floatingLocal') {
    return {
      kind: 'floatingLocal',
      startLocal: `${dateStr}T${startTimeSec}`,
      endLocal: `${endDateStr}T${endTimeSec}`,
      originTz: viewTz,
    };
  }

  const startUtc = zonedLocalToUtcIso(dateStr, startTimeSec, viewTz);
  let endUtc = zonedLocalToUtcIso(endDateStr, endTimeSec, viewTz);
  const startMs = Date.parse(startUtc);
  const endMs = Date.parse(endUtc);
  if (Number.isFinite(startMs) && (!Number.isFinite(endMs) || endMs <= startMs)) {
    endUtc = new Date(startMs + safeDuration * 60_000)
      .toISOString()
      .replace('.000Z', 'Z');
  }

  return {
    kind: 'fixedUtc',
    startUtc,
    endUtc,
  };
}

function splitCivilDateTime(dt: string): { dateStr: string; timeWithSeconds: string } {
  const [datePart, timePart = '09:00:00'] = dt.trim().split('T');
  const [hh, mm, ss] = normalizeTimeWithSeconds(timePart);
  return {
    dateStr: datePart,
    timeWithSeconds: `${pad2(hh)}:${pad2(mm)}:${pad2(ss)}`,
  };
}

export function convertItemTimeMode(
  timeMode: TimeMode,
  targetKind: 'fixedUtc' | 'floatingLocal',
  viewTz: string,
): TimeMode {
  if (timeMode.kind === targetKind) {
    return timeMode;
  }

  if (timeMode.kind === 'fixedUtc' && targetKind === 'floatingLocal') {
    const start = utcIsoToZonedParts(timeMode.startUtc, viewTz);
    const end = utcIsoToZonedParts(timeMode.endUtc, viewTz);
    return {
      kind: 'floatingLocal',
      startLocal: `${start.dateStr}T${start.timeWithSeconds}`,
      endLocal: `${end.dateStr}T${end.timeWithSeconds}`,
      originTz: viewTz,
    };
  }

  if (timeMode.kind === 'floatingLocal' && targetKind === 'fixedUtc') {
    const start = splitCivilDateTime(timeMode.startLocal);
    const end = splitCivilDateTime(timeMode.endLocal);
    const startUtc = zonedLocalToUtcIso(start.dateStr, start.timeWithSeconds, viewTz);
    let endUtc = zonedLocalToUtcIso(end.dateStr, end.timeWithSeconds, viewTz);
    const startMs = Date.parse(startUtc);
    const endMs = Date.parse(endUtc);
    if (Number.isFinite(startMs) && (!Number.isFinite(endMs) || endMs < startMs)) {
      const civilStartMs = Date.parse(`${start.dateStr}T${start.timeWithSeconds}Z`);
      const civilEndMs = Date.parse(`${end.dateStr}T${end.timeWithSeconds}Z`);
      const civilDurationMs =
        Number.isFinite(civilStartMs) && Number.isFinite(civilEndMs) && civilEndMs >= civilStartMs
          ? civilEndMs - civilStartMs
          : 60 * 60_000;
      endUtc = new Date(startMs + civilDurationMs)
        .toISOString()
        .replace('.000Z', 'Z');
    }
    return {
      kind: 'fixedUtc',
      startUtc,
      endUtc,
    };
  }

  if (timeMode.kind === 'allDay') {
    return buildTimeModeForSlot(
      timeMode.startDate,
      9 * 60,
      60,
      targetKind,
      viewTz,
    );
  }

  return timeMode;
}

function shiftCivilDateTime(dtStr: string, deltaMin: number): string {
  const { dateStr, timeWithSeconds } = splitCivilDateTime(dtStr);
  const [y, m, d] = parseDateParts(dateStr);
  const [hh, mm, ss] = normalizeTimeWithSeconds(timeWithSeconds);
  const shiftedMs = Date.UTC(y, m - 1, d, hh, mm, ss) + deltaMin * 60_000;
  const shifted = new Date(shiftedMs);
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}T${pad2(shifted.getUTCHours())}:${pad2(shifted.getUTCMinutes())}:${pad2(shifted.getUTCSeconds())}`;
}

export function shiftTimeModeByMinutes(
  timeMode: TimeMode,
  deltaMin: number,
): TimeMode {
  if (deltaMin === 0) {
    return timeMode;
  }

  if (timeMode.kind === 'fixedUtc') {
    const startMs = Date.parse(timeMode.startUtc);
    const endMs = Date.parse(timeMode.endUtc);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
      return timeMode;
    }
    return {
      kind: 'fixedUtc',
      startUtc: new Date(startMs + deltaMin * 60_000)
        .toISOString()
        .replace('.000Z', 'Z'),
      endUtc: new Date(endMs + deltaMin * 60_000)
        .toISOString()
        .replace('.000Z', 'Z'),
    };
  }

  if (timeMode.kind === 'floatingLocal') {
    return {
      kind: 'floatingLocal',
      startLocal: shiftCivilDateTime(timeMode.startLocal, deltaMin),
      endLocal: shiftCivilDateTime(timeMode.endLocal, deltaMin),
      originTz: timeMode.originTz ?? null,
    };
  }

  return timeMode;
}

export function minuteToGridY(
  minute: number,
  quietHours: QuietHoursSummary,
  pxPerHour: number,
): number {
  const finiteMin = Number.isFinite(minute) ? minute : 0;
  const safePxPerHour = Number.isFinite(pxPerHour) && pxPerHour > 0 ? pxPerHour : 64;
  const clamped = Math.max(0, Math.min(1440, finiteMin));
  if (!quietHours.collapsed) {
    return (clamped / 60) * safePxPerHour;
  }
  const qhStart = quietHours.startMin;
  const qhEnd = quietHours.endMin;
  if (clamped <= qhStart) {
    return (clamped / 60) * safePxPerHour;
  }
  const prePx = (qhStart / 60) * safePxPerHour;
  if (clamped <= qhEnd) {
    const span = qhEnd - qhStart;
    if (span <= 0) {
      return prePx;
    }
    return prePx + ((clamped - qhStart) / span) * quietHours.seamPx;
  }
  return prePx + quietHours.seamPx + ((clamped - qhEnd) / 60) * safePxPerHour;
}

/** Exact minute (0–1440) at a grid position, without snapping. */
export function gridYToRawMinute(
  y: number,
  quietHours: QuietHoursSummary,
  pxPerHour: number,
): number {
  const safeY = Number.isFinite(y) ? Math.max(0, y) : 0;
  const safePxPerHour = Number.isFinite(pxPerHour) && pxPerHour > 0 ? pxPerHour : 64;
  let rawMin: number;

  if (!quietHours.collapsed) {
    rawMin = (safeY / safePxPerHour) * 60;
  } else {
    const qhStart = quietHours.startMin;
    const qhEnd = quietHours.endMin;
    const prePx = (qhStart / 60) * safePxPerHour;
    const seamEndPx = prePx + quietHours.seamPx;

    if (safeY <= prePx) {
      rawMin = (safeY / safePxPerHour) * 60;
    } else if (safeY <= seamEndPx) {
      const span = qhEnd - qhStart;
      rawMin =
        quietHours.seamPx > 0
          ? qhStart + ((safeY - prePx) / quietHours.seamPx) * span
          : qhStart;
    } else {
      rawMin = qhEnd + ((safeY - seamEndPx) / safePxPerHour) * 60;
    }
  }

  return Math.max(0, Math.min(1440, rawMin));
}

export function gridYToMinute(
  y: number,
  quietHours: QuietHoursSummary,
  pxPerHour: number,
  snapMin: number = 15,
): number {
  const safeSnap = Number.isFinite(snapMin) && snapMin > 0 ? snapMin : 15;
  const clamped = Math.min(1425, gridYToRawMinute(y, quietHours, pxPerHour));
  const snapped = Math.round(clamped / safeSnap) * safeSnap;
  return Math.max(0, Math.min(1425, snapped));
}

const DRAG_STEP_MIN = 15;

/**
 * The time span between where a drag began and where it is now, in whole quarter hours and either
 * direction. Folded quiet hours are a wall: their few pixels stand for hours nobody can aim at.
 * The phone apps follow the same rule (`GridScale.span`).
 */
export function dragSpan(
  anchorMin: number,
  currentMin: number,
  quietHours: QuietHoursSummary,
): { startMin: number; endMin: number } {
  let low = 0;
  let high = 1440;
  if (quietHours.collapsed) {
    if (anchorMin >= quietHours.startMin) {
      low = quietHours.endMin;
    } else {
      high = quietHours.startMin;
    }
  }
  const clamp = (m: number): number => Math.max(low, Math.min(high, m));
  const from = clamp(Math.min(anchorMin, currentMin));
  const to = clamp(Math.max(anchorMin, currentMin));
  const startMin = Math.min(
    Math.floor(from / DRAG_STEP_MIN) * DRAG_STEP_MIN,
    high - DRAG_STEP_MIN,
  );
  const endMin = Math.max(
    Math.ceil(to / DRAG_STEP_MIN) * DRAG_STEP_MIN,
    startMin + DRAG_STEP_MIN,
  );
  return { startMin, endMin };
}

/** A finger that held still has chosen only a start: one hour, as a tap gives. */
export function holdSpan(
  anchorMin: number,
  quietHours: QuietHoursSummary,
): { startMin: number; endMin: number } {
  const { startMin } = dragSpan(anchorMin, anchorMin, quietHours);
  return { startMin, endMin: Math.min(startMin + 60, 1440) };
}

let idCounter = 0;

export function createItemId(prefix: string = 'item'): string {
  idCounter += 1;
  const timePart = Date.now().toString(36);
  const countPart = idCounter.toString(36);
  const randPart = Math.floor(Math.random() * 0xffff).toString(36);
  return `${prefix}-${timePart}-${countPart}-${randPart}`;
}

export function diffDateDays(fromDateStr: string, toDateStr: string): number {
  const [fy, fm, fd] = parseDateParts(fromDateStr);
  const [ty, tm, td] = parseDateParts(toDateStr);
  const fromMs = Date.UTC(fy, fm - 1, fd);
  const toMs = Date.UTC(ty, tm - 1, td);
  return Math.round((toMs - fromMs) / 86_400_000);
}

export function formatDayDeltaShort(dayDelta: number): string {
  if (dayDelta > 0) {
    return `+${dayDelta}`;
  }
  if (dayDelta < 0) {
    return `${dayDelta}`;
  }
  return '';
}

export function formatDayDeltaBadge(dayDelta: number): string {
  if (dayDelta > 0) {
    return `+${dayDelta}d`;
  }
  if (dayDelta < 0) {
    return `${dayDelta}d`;
  }
  return '';
}

export function getUtcOffsetShort(tz: string, refDate: Date = new Date()): string {
  try {
    const z = getZonedWallClockParts(refDate.getTime(), tz);
    const asUtcMs = Date.UTC(
      z.year,
      z.month - 1,
      z.day,
      z.hour,
      z.minute,
      z.second,
    );
    const offsetMin = Math.round((asUtcMs - refDate.getTime()) / 60_000);
    if (offsetMin === 0) {
      return '±0';
    }
    const sign = offsetMin > 0 ? '+' : '-';
    const absMin = Math.abs(offsetMin);
    const hh = Math.floor(absMin / 60);
    const mm = absMin % 60;
    return mm === 0 ? `${sign}${hh}` : `${sign}${hh}:${pad2(mm)}`;
  } catch {
    return '';
  }
}

export interface ConvertedGutterHour {
  timeLabel: string;
  /** Minute of day in the other zone (the label in the device's clock is made from it). */
  minuteOfDay: number;
  dateStr: string;
  dayDelta: number;
  isMidnight: boolean;
}

export function convertZonedHourToTimezone(
  dateStr: string,
  hour: number,
  fromTz: string,
  toTz: string,
): ConvertedGutterHour {
  const safeHour = Math.max(0, Math.min(23, Math.trunc(hour)));
  if (fromTz === toTz) {
    return {
      timeLabel: `${pad2(safeHour)}:00`,
      minuteOfDay: safeHour * 60,
      dateStr,
      dayDelta: 0,
      isMidnight: safeHour === 0,
    };
  }
  const utcIso = zonedLocalToUtcIso(dateStr, `${pad2(safeHour)}:00:00`, fromTz);
  const target = utcIsoToZonedParts(utcIso, toTz);
  const dayDelta = diffDateDays(dateStr, target.dateStr);
  return {
    timeLabel: target.timeStr,
    minuteOfDay: target.minuteOfDay,
    dateStr: target.dateStr,
    dayDelta,
    isMidnight: target.minuteOfDay < 60,
  };
}

export function getCompanionDayLabel(
  dateStr: string,
  fromTz: string,
  toTz: string,
): string {
  // Use 12:00 noon in `fromTz` to show the corresponding calendar date in `toTz`
  const utcIso = zonedLocalToUtcIso(dateStr, '12:00:00', fromTz);
  const target = utcIsoToZonedParts(utcIso, toTz);
  const parts = formatDayHeaderParts(target.dateStr);
  const opt = getTimezoneOption(toTz);
  return `${opt.shortLabel} ${parts.weekdayShort} ${parts.dayNumber}`;
}

export function formatFixedUtcInTimezone(
  timeMode: TimeMode,
  targetTz: string,
  referenceDateStr?: string,
): string | null {
  if (timeMode.kind !== 'fixedUtc') {
    return null;
  }
  try {
    const start = utcIsoToZonedParts(timeMode.startUtc, targetTz);
    const end = utcIsoToZonedParts(timeMode.endUtc, targetTz);
    const opt = getTimezoneOption(targetTz);
    const refDelta =
      referenceDateStr && referenceDateStr.length === 10
        ? diffDateDays(referenceDateStr, start.dateStr)
        : 0;
    const endDelta = diffDateDays(start.dateStr, end.dateStr);
    const deltaText = formatDayDeltaBadge(refDelta);
    const endSuffix = endDelta > 0 ? ` (+${endDelta}d)` : '';
    return `${formatClock(start.minuteOfDay)}–${formatClock(end.minuteOfDay)}${endSuffix} ${opt.shortLabel}${deltaText ? ` (${deltaText})` : ''}`;
  } catch {
    return null;
  }
}

export function formatFixedUtcStartShortInTimezone(
  timeMode: TimeMode,
  targetTz: string,
  referenceDateStr?: string,
): string | null {
  if (timeMode.kind !== 'fixedUtc') {
    return null;
  }
  try {
    const start = utcIsoToZonedParts(timeMode.startUtc, targetTz);
    const opt = getTimezoneOption(targetTz);
    const refDelta =
      referenceDateStr && referenceDateStr.length === 10
        ? diffDateDays(referenceDateStr, start.dateStr)
        : 0;
    const deltaShort = formatDayDeltaShort(refDelta);
    return `${formatClock(start.minuteOfDay)}${deltaShort ? `${deltaShort}` : ''} ${opt.shortLabel}`;
  } catch {
    return null;
  }
}
