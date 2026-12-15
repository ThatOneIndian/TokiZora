import type { CalendarItem } from '../bridge';

/** What the core does when an item does not say: tasks move, appointments stay. */
export function movesByDefault(item: Pick<CalendarItem, 'kind'>): boolean {
  return item.kind === 'task' || item.kind === 'tbdDraft';
}

/** The core's summary as a note: what moved is the title, "Stopped before ..." the detail (a title may hold "Dr."). */
export function lateNote(summary: string): { title: string; detail?: string } {
  const text = summary.trim();
  const match = /^(.+?)\.\s+(Stopped before[\s\S]*)$/.exec(text);
  return match ? { title: match[1], detail: match[2] } : { title: text.replace(/\.$/, '') };
}
