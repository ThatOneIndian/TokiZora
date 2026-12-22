import type { CalendarItem } from '../bridge';
import { formatClock } from './clock';
import { dayMonth } from './doneNote';
import { utcIsoToZonedParts } from './dates';

export interface ConflictLine {
  label: string;
  mine: string;
  theirs: string;
}

/** `27 Dec, 09:00–10:00`; the whole days of an all-day item; "No date" for an unscheduled one. */
export function itemWhen(item: CalendarItem, viewTz: string): string {
  const mode = item.timeMode;
  const range = (from: string, fromMin: number, to: string, toMin: number): string =>
    `${dayMonth(from)}, ${formatClock(fromMin)}–${from === to ? '' : `${dayMonth(to)}, `}${formatClock(toMin)}`;
  const minute = (local: string): number => Number(local.slice(11, 13)) * 60 + Number(local.slice(14, 16));
  switch (mode.kind) {
    case 'fixedUtc': {
      const [from, to] = [utcIsoToZonedParts(mode.startUtc, viewTz), utcIsoToZonedParts(mode.endUtc, viewTz)];
      return range(from.dateStr, from.minuteOfDay, to.dateStr, to.minuteOfDay);
    }
    case 'floatingLocal':
      return range(mode.startLocal.slice(0, 10), minute(mode.startLocal), mode.endLocal.slice(0, 10), minute(mode.endLocal));
    case 'allDay':
      return mode.startDate === mode.endDate ? dayMonth(mode.startDate) : `${dayMonth(mode.startDate)}–${dayMonth(mode.endDate)}`;
    case 'unscheduled':
      return 'No date';
  }
}

/** What is different between the two versions. Without `theirs` it was deleted on the other device. */
export function conflictLines(mine: CalendarItem, theirs: CalendarItem | null, viewTz: string): ConflictLine[] {
  if (!theirs) {
    return [{ label: 'Item', mine: itemWhen(mine, viewTz), theirs: 'Deleted' }];
  }
  const parts: Array<[string, (item: CalendarItem) => string]> = [
    ['Title', (i) => i.title || 'Untitled'],
    ['When', (i) => itemWhen(i, viewTz)],
    ['Where', (i) => i.location || 'Nowhere'],
    ['Notes', (i) => i.notes || 'None'],
    ['Done', (i) => (i.isCompleted ? 'Yes' : 'No')],
  ];
  const lines = parts
    .map(([label, text]) => ({ label, mine: text(mine), theirs: text(theirs) }))
    .filter((line) => line.mine !== line.theirs);
  return lines.length > 0 ? lines : [{ label: 'Details', mine: 'Changed here', theirs: 'Changed there' }];
}
