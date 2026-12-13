import type { BackupSummary } from '../bridge';
import { formatClock } from './clock';
import { formatFullDate, getNowInTimeZone } from './dates';

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** `13 Dec 2026`, or empty when the date is damaged (`2026-02-31`): a bad file must not break a screen. */
export function safeDate(date: string): string {
  try {
    return formatFullDate(date);
  } catch {
    return '';
  }
}

/** `13 Dec 2026, 18:30` (or `6:30 PM`) in the zone the calendar is viewed in; empty for a time that cannot be shown. */
export function formatStamp(ms: number, viewTz: string): string {
  try {
    const at = getNowInTimeZone(viewTz, new Date(ms));
    return `${formatFullDate(at.dateStr)}, ${formatClock(at.minuteOfDay)}`;
  } catch {
    return '';
  }
}

/** The label of a daily copy in the Restore list: its own date and time, or its file name when damaged. */
export function copyLabel(copy: { name: string; date: string; minute: number }): string {
  const date = safeDate(copy.date);
  return date ? `${date}, ${formatClock(copy.minute)}` : copy.name;
}

/** What a backup holds, in one line: parts that are missing or zero are left out. */
export function describeBackup(summary: BackupSummary, viewTz: string): string {
  const parts: string[] = [];
  const made = summary.createdMs !== null ? formatStamp(summary.createdMs, viewTz).split(',')[0] : '';
  if (made) {
    parts.push(`Made ${made}`);
  }
  const counts = [
    summary.eventCount > 0 ? count(summary.eventCount, 'event', 'events') : '',
    summary.taskCount > 0 ? count(summary.taskCount, 'task', 'tasks') : '',
    summary.calendarCount > 0 ? count(summary.calendarCount, 'calendar', 'calendars') : '',
  ].filter(Boolean);
  parts.push(counts.length > 0 ? counts.join(', ') : 'An empty calendar');
  const { firstDate, lastDate } = summary;
  const [from, to] = [safeDate(firstDate ?? ''), safeDate(lastDate ?? '')];
  if (from && to) {
    parts.push(firstDate === lastDate ? from : `${from} to ${to}`);
  }
  return `${parts.join(' · ')}.`;
}

/** The sentence under the Restore question. */
export function restoreQuestionText(summary: BackupSummary, viewTz: string): string {
  return `${describeBackup(summary, viewTz)} What you have now is kept first.`;
}
