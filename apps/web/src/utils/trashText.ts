import type { CalendarItem, TrashLine, WeekStart } from '../bridge';
import { dayMonth, nextWhen } from './doneNote';

/** What a trashed line was, in words. */
export function trashKindWords(line: TrashLine): string {
  const task = line.item?.kind === 'task';
  switch (line.kind) {
    case 'series':
      return task ? 'Repeating task' : 'Repeating event';
    case 'occurrence':
      return 'One date of a repeat';
    case 'following':
      return 'This and later dates of a repeat';
    case 'calendar':
      return 'Calendar';
    case 'dayNote':
      return 'Day note';
    default:
      return line.item?.kind === 'task' ? 'Task' : 'Event';
  }
}

/** The date it had, when it had one: "27 Dec", "week of 11 Jan"; null for a calendar or an undated item. */
export function trashWhen(line: TrashLine, viewTz: string, weekStart: WeekStart): string | null {
  if (line.note) {
    return dayMonth(line.note.date);
  }
  return line.item ? nextWhen(line.item as CalendarItem, viewTz, weekStart) : null;
}

export function daysLeftText(daysLeft: number): string {
  if (daysLeft <= 0) {
    return 'Goes today';
  }
  return daysLeft === 1 ? '1 day left' : `${daysLeft} days left`;
}

/** "Calendar · 12 items · 12 days left" */
export function trashDetail(line: TrashLine, viewTz: string, weekStart: WeekStart): string {
  const parts = [trashKindWords(line), trashWhen(line, viewTz, weekStart)];
  if (line.kind === 'calendar') {
    parts.push(line.count === 1 ? '1 item' : `${line.count} items`);
  }
  parts.push(daysLeftText(line.daysLeft));
  return parts.filter(Boolean).join(' · ');
}
