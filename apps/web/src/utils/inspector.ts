import type { Buffers, CalendarItem, TimeMode } from '../bridge';
import {
  addDays,
  buildTimeModeForSlot,
  diffDateDays,
  formatMinutes,
  parseDateParts,
  parseTimeToMinutes,
  utcIsoToZonedParts,
  zonedLocalToUtcIso,
} from './dates';

export type InspectorScheduleKind =
  | 'fixedUtc'
  | 'floatingLocal'
  | 'allDay'
  | 'unscheduled';

export interface InspectorTimeFields {
  scheduleKind: InspectorScheduleKind;
  dateStr: string;
  endDateStr: string;
  startTimeStr: string;
  endTimeStr: string;
  viewTz: string;
  fallbackDate: string;
}

export const MAX_BUFFER_MIN = 720;

export function extractEditableDates(
  timeMode: TimeMode,
  viewTz: string,
  fallbackDate: string,
): {
  scheduleKind: InspectorScheduleKind;
  dateStr: string;
  endDateStr: string;
  startTimeStr: string;
  endTimeStr: string;
} {
  if (timeMode.kind === 'fixedUtc') {
    const start = utcIsoToZonedParts(timeMode.startUtc, viewTz);
    const end = utcIsoToZonedParts(timeMode.endUtc, viewTz);
    return {
      scheduleKind: 'fixedUtc',
      dateStr: start.dateStr,
      endDateStr: end.dateStr,
      startTimeStr: start.timeStr,
      endTimeStr: end.timeStr,
    };
  }
  if (timeMode.kind === 'floatingLocal') {
    const [sd, st = '09:00:00'] = timeMode.startLocal.split('T');
    const [ed, et = '10:00:00'] = timeMode.endLocal.split('T');
    return {
      scheduleKind: 'floatingLocal',
      dateStr: sd,
      endDateStr: ed,
      startTimeStr: st.slice(0, 5),
      endTimeStr: et.slice(0, 5),
    };
  }
  if (timeMode.kind === 'allDay') {
    return {
      scheduleKind: 'allDay',
      dateStr: timeMode.startDate,
      endDateStr: timeMode.endDate,
      startTimeStr: '09:00',
      endTimeStr: '10:00',
    };
  }
  return {
    scheduleKind: 'unscheduled',
    dateStr: fallbackDate,
    endDateStr: fallbackDate,
    startTimeStr: '09:00',
    endTimeStr: '10:00',
  };
}

/** How a timed item's end relates to its start day; the form shows one date for both. */
export interface TimedSpan {
  days: number;
  /** Ends on the next day before the clock comes round again (23:00–01:30), as opposed to 24h+. */
  overnight: boolean;
}

export function timedSpanOf(
  fields: Pick<
    InspectorTimeFields,
    'scheduleKind' | 'dateStr' | 'endDateStr' | 'startTimeStr' | 'endTimeStr'
  >,
): TimedSpan {
  if (fields.scheduleKind !== 'fixedUtc' && fields.scheduleKind !== 'floatingLocal') {
    return { days: 0, overnight: false };
  }
  const days = Math.max(0, diffDateDays(fields.dateStr, fields.endDateStr));
  return { days, overnight: days === 1 && fields.endTimeStr <= fields.startTimeStr };
}

/** End date of a timed item after its date or clock times were edited. */
export function timedEndDate(
  dateStr: string,
  span: TimedSpan,
  startTimeStr: string,
  endTimeStr: string,
): string {
  if (span.days === 0 || !isValidDateStr(dateStr)) {
    return dateStr;
  }
  const start = parseTimeToMinutes(normalizeHhMm(startTimeStr, '09:00'));
  const end = parseTimeToMinutes(normalizeHhMm(endTimeStr, '10:00'));
  const days = span.overnight && end > start ? 0 : span.days;
  return addDays(dateStr.trim(), days);
}

/** Minutes from start to end by the clock; zero or less when the end comes first. */
function clockSpanMin(dateStr: string, endDateStr: string, startMin: number, endMin: number): number {
  return Math.max(0, diffDateDays(dateStr, endDateStr)) * 1440 + endMin - startMin;
}

export function normalizeHhMm(raw: string, fallback: string): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(raw.trim());
  if (!m) {
    return fallback;
  }
  const hh = Math.max(0, Math.min(23, Number(m[1])));
  const mm = Math.max(0, Math.min(59, Number(m[2])));
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function isValidDateStr(raw: string): boolean {
  try {
    parseDateParts(raw);
    return true;
  } catch {
    return false;
  }
}

export function sanitizeBufferMinutes(raw: number): number {
  if (!Number.isFinite(raw)) {
    return 0;
  }
  return Math.max(0, Math.min(MAX_BUFFER_MIN, Math.round(raw)));
}

export function sanitizeBuffers(buffers: Buffers): Buffers {
  return {
    prepMin: sanitizeBufferMinutes(buffers.prepMin),
    travelMin: sanitizeBufferMinutes(buffers.travelMin),
    recoveryMin: sanitizeBufferMinutes(buffers.recoveryMin),
  };
}

export function validateInspectorFields(
  fields: Pick<
    InspectorTimeFields,
    'scheduleKind' | 'dateStr' | 'endDateStr' | 'startTimeStr' | 'endTimeStr'
  >,
): string | null {
  if (fields.scheduleKind === 'unscheduled') {
    return null;
  }
  if (!isValidDateStr(fields.dateStr)) {
    return 'Invalid start date (expected valid YYYY-MM-DD); saving will use the active view date.';
  }
  if (fields.scheduleKind === 'allDay') {
    if (!isValidDateStr(fields.endDateStr)) {
      return 'Invalid end date (expected valid YYYY-MM-DD); saving will clamp to start date.';
    }
    if (fields.endDateStr.trim() < fields.dateStr.trim()) {
      return 'End date precedes start date; saving will clamp end date to start date.';
    }
    return null;
  }
  const startNorm = normalizeHhMm(fields.startTimeStr, '');
  const endNorm = normalizeHhMm(fields.endTimeStr, '');
  if (!startNorm || !endNorm) {
    return 'Time must use HH:MM (00:00–23:59); invalid values fall back cleanly on save.';
  }
  const startMin = parseTimeToMinutes(startNorm);
  const endMin = parseTimeToMinutes(endNorm);
  const endDateStr = isValidDateStr(fields.endDateStr) ? fields.endDateStr : fields.dateStr;
  if (clockSpanMin(fields.dateStr, endDateStr, startMin, endMin) <= 0) {
    return 'End time must be after start time; saving will default to a 1h duration.';
  }
  return null;
}

export function buildTimeModeFromInspectorFields(
  fields: InspectorTimeFields,
): TimeMode {
  const safeFallback = isValidDateStr(fields.fallbackDate)
    ? fields.fallbackDate.trim()
    : '2026-01-01';
  const validStartDate = isValidDateStr(fields.dateStr)
    ? fields.dateStr.trim()
    : safeFallback;
  const validEndDate = isValidDateStr(fields.endDateStr)
    ? fields.endDateStr.trim()
    : validStartDate;

  if (fields.scheduleKind === 'unscheduled') {
    return { kind: 'unscheduled' };
  }
  if (fields.scheduleKind === 'allDay') {
    return {
      kind: 'allDay',
      startDate: validStartDate,
      endDate: validEndDate >= validStartDate ? validEndDate : validStartDate,
    };
  }

  const startMin = parseTimeToMinutes(normalizeHhMm(fields.startTimeStr, '09:00'));
  const rawEndMin = parseTimeToMinutes(normalizeHhMm(fields.endTimeStr, '10:00'));
  const spanMin = clockSpanMin(validStartDate, validEndDate, startMin, rawEndMin);
  const durationMin = spanMin > 0 ? spanMin : 60;

  if (fields.scheduleKind === 'floatingLocal') {
    return buildTimeModeForSlot(
      validStartDate,
      startMin,
      durationMin,
      'floatingLocal',
      fields.viewTz,
    );
  }

  const endMin = startMin + durationMin;
  if (endMin >= 1440) {
    return buildTimeModeForSlot(
      validStartDate,
      startMin,
      durationMin,
      'fixedUtc',
      fields.viewTz,
    );
  }
  const startSec = `${formatMinutes(startMin)}:00`;
  const endSec = `${formatMinutes(endMin)}:00`;
  const startUtc = zonedLocalToUtcIso(validStartDate, startSec, fields.viewTz);
  let endUtc = zonedLocalToUtcIso(validStartDate, endSec, fields.viewTz);
  const startMs = Date.parse(startUtc);
  const endMs = Date.parse(endUtc);
  if (Number.isFinite(startMs) && (!Number.isFinite(endMs) || endMs <= startMs)) {
    endUtc = new Date(startMs + durationMin * 60_000)
      .toISOString()
      .replace('.000Z', 'Z');
  }
  return {
    kind: 'fixedUtc',
    startUtc,
    endUtc,
  };
}

export function prepareInspectorSaveItem(
  draft: CalendarItem,
  fields: InspectorTimeFields,
): CalendarItem {
  const trimmedTitle = draft.title.trim() || 'Untitled item';
  const nextTimeMode = buildTimeModeFromInspectorFields(fields);
  return {
    ...draft,
    title: trimmedTitle,
    buffers: sanitizeBuffers(draft.buffers),
    timeMode: nextTimeMode,
    rrule: nextTimeMode.kind === 'unscheduled' ? null : draft.rrule,
    bucket: nextTimeMode.kind === 'unscheduled' ? draft.bucket : undefined,
  };
}
