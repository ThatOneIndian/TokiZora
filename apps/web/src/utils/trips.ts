import type { CalendarItem, Layer, TripEntry } from '../bridge';
import { isBuiltInItem } from './builtInItems';
import { diffDateDays, formatDayHeaderParts, utcIsoToZonedParts } from './dates';
import { isLayerReadOnly } from './layers';

/** A trip is a context item that lasts more than one day. */
export function isTripItem(item: CalendarItem): boolean {
  const { timeMode } = item;
  return item.kind === 'context' && timeMode.kind === 'allDay' && timeMode.startDate < timeMode.endDate;
}

/** The first day of an item in `viewTz`, or null while it has no day. */
export function itemStartDate(item: CalendarItem, viewTz: string): string | null {
  const { timeMode } = item;
  switch (timeMode.kind) {
    case 'allDay':
      return timeMode.startDate;
    case 'floatingLocal':
      return timeMode.startLocal.slice(0, 10);
    case 'fixedUtc':
      return utcIsoToZonedParts(timeMode.startUtc, viewTz).dateStr;
    default:
      return null;
  }
}

/** Trips to choose from in the form: those not over, and the one the item is on already. */
export function tripChoices(items: CalendarItem[], current: CalendarItem, today: string): CalendarItem[] {
  return items.filter(
    (item) =>
      isTripItem(item) &&
      item.id !== current.id &&
      (item.id === current.tripId || (item.timeMode.kind === 'allDay' && item.timeMode.endDate >= today)),
  );
}

const MAX_PICKS = 6;

/** Items that can be put on a trip, nearest to its days first, matching what was typed. */
export function tripPicks(
  items: CalendarItem[],
  layers: Layer[],
  trip: { id: string; startDate: string; endDate: string },
  viewTz: string,
  query: string,
): CalendarItem[] {
  const readOnly = new Set(layers.filter(isLayerReadOnly).map((layer) => layer.id));
  const wanted = query.trim().toLowerCase();
  return items
    .filter(
      (item) =>
        !isBuiltInItem(item) &&
        !readOnly.has(item.calendarId) &&
        !isTripItem(item) &&
        !item.isCancelled &&
        item.tripId !== trip.id &&
        (wanted === '' || `${item.title} ${item.location}`.toLowerCase().includes(wanted)),
    )
    .map((item) => {
      const date = itemStartDate(item, viewTz);
      const away = date === null ? Infinity : date < trip.startDate ? diffDateDays(date, trip.startDate) : Math.max(0, diffDateDays(trip.endDate, date));
      return { item, away, date: date ?? '' };
    })
    .sort((a, b) => a.away - b.away || a.date.localeCompare(b.date) || a.item.title.localeCompare(b.item.title))
    .slice(0, MAX_PICKS)
    .map(({ item }) => item);
}

/** Where the trip's new item starts: the first day with no plans (a stay does not count), else the first day. */
export function firstOpenDay(days: { date: string; entries: unknown[] }[]): string | null {
  return (days.find((day) => day.entries.length === 0) ?? days[0])?.date ?? null;
}

export const dayLabel = (date: string): string => {
  const { weekdayShort, dayNumber, monthShort } = formatDayHeaderParts(date);
  return `${weekdayShort} ${dayNumber} ${monthShort}`;
};

/** A journey says where and when it leaves and arrives in place of the times. */
export function describeEntryTime(entry: TripEntry): string {
  const time = entry.zoneLabel ?? (entry.startLabel ? `${entry.startLabel}–${entry.endLabel}` : 'All day');
  return entry.until ? `${time}, until ${dayLabel(entry.until)}` : time;
}

/** For something before or after the days: its own day, then the time. */
export function describeOutsideTime(entry: TripEntry): string {
  const time = entry.zoneLabel ?? (entry.startLabel ? `${entry.startLabel}–${entry.endLabel}` : 'All day');
  return entry.until ? `${dayLabel(entry.until)}, ${time}` : time;
}

