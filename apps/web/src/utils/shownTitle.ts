import type { CalendarItem } from '../bridge';

/** The title to show: the core's own wording (a birthday with its number) when it made one. Never for the form's title field. */
export function shownTitle(item: Pick<CalendarItem, 'title' | 'displayTitle'>): string {
  return item.displayTitle ?? item.title;
}
