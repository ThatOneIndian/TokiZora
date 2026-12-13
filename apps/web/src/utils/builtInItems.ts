import type { CalendarItem } from '../bridge';

/**
 * Items the engine shows but does not own: public holidays (`holidays:`) and, on phones, the
 * device's own calendars (`device:`). They are never stored, so nothing here can edit, move,
 * delete, complete, duplicate or export them; they open a small read-only card instead.
 */
const PREFIXES = ['holidays:', 'device:'];

export function isBuiltInItem(item: Pick<CalendarItem, 'id' | 'calendarId'>): boolean {
  return PREFIXES.some((p) => item.id.startsWith(p) || item.calendarId.startsWith(p));
}

export function isHolidayItem(item: Pick<CalendarItem, 'id' | 'calendarId'>): boolean {
  return item.id.startsWith('holidays:') || item.calendarId.startsWith('holidays:');
}

/** The Japanese name of a Japanese holiday (the engine keeps it in `notes`), else null. */
export function holidayLocalName(item: Pick<CalendarItem, 'id' | 'calendarId' | 'notes'>): string | null {
  if (!isHolidayItem(item)) {
    return null;
  }
  const name = (item.notes ?? '').trim();
  return name.length > 0 ? name : null;
}
