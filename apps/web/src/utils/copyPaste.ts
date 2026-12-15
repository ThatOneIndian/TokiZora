import type { CalendarItem, ProjectedRange } from '../bridge';
import { isBuiltInItem } from './builtInItems';

/** The item a card on screen stands for: by the id the card carries (an occurrence's, or the item's own). Busy blocks, holidays and the device's own events are none. */
export function itemOfCard(range: ProjectedRange | null, id: string): CalendarItem | null {
  for (const day of range?.days ?? []) {
    const timed = day.timedItems.find((t) => (t.occurrenceId === id || t.item.id === id) && !t.busyOnly);
    const item = timed?.item ?? day.allDayItems.find((allDay) => allDay.id === id);
    if (item) {
      return isBuiltInItem(item) ? null : item;
    }
  }
  return null;
}

export interface PasteSpot {
  date: string;
  /** Minutes past midnight of the slot; null on a day as a whole (Month), which keeps the time. */
  startMin: number | null;
}

/** Where a pasted item goes, from the `data-paste-*` marks of the element it was asked from. */
export function pasteSpotOf(el: Element | null): PasteSpot | null {
  const mark = el?.closest<HTMLElement>('[data-paste-date]');
  if (!mark?.dataset.pasteDate) {
    return null;
  }
  const min = mark.dataset.pasteMin;
  return { date: mark.dataset.pasteDate, startMin: min === undefined ? null : Number(min) };
}
