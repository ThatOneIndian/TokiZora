import type { CalendarItem, ProjectedDay, ProjectedTimedItem } from '../bridge';
import { formatDuration, parseDateParts } from '../utils/dates';
import { shownTitle } from '../utils/shownTitle';

export type AgendaPhase = 'past' | 'now' | 'next' | 'later';

export interface AgendaRow {
  key: string;
  projected: ProjectedTimedItem;
  title: string;
  phase: AgendaPhase;
  /** "20m travel · Main St", empty when there is nothing to add. */
  detail: string;
}

export interface Agenda {
  ribbons: CalendarItem[];
  allDay: CalendarItem[];
  rows: AgendaRow[];
  /** Short line under the date, e.g. "Next: Dentist in 25m". */
  headline: string;
}

/** "Saturday, December 12" for a plain calendar date. */
export function panelDate(dateStr: string): string {
  const [year, month, day] = parseDateParts(dateStr);
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, day)));
}

export function itemTitle(item: CalendarItem): string {
  return shownTitle(item).trim() || 'Untitled';
}

export function buildAgenda(day: ProjectedDay, nowMin: number): Agenda {
  const sorted = [...day.timedItems].sort(
    (a, b) => a.startMin - b.startMin || a.endMin - b.endMin,
  );
  const next = sorted.find((t) => t.startMin > nowMin && !t.item.isCompleted);
  const rows = sorted.map((t): AgendaRow => {
    const ended = t.endMin <= nowMin && t.startMin < nowMin;
    const phase: AgendaPhase =
      t.item.isCompleted || ended
        ? 'past'
        : t.startMin <= nowMin
          ? 'now'
          : t === next
            ? 'next'
            : 'later';
    const details = [
      t.item.buffers.travelMin > 0 ? `${t.item.buffers.travelMin}m travel` : '',
      t.busyOnly ? '' : t.item.location.trim(),
    ].filter(Boolean);
    return {
      key: t.occurrenceId,
      projected: t,
      title: t.busyOnly ? 'Busy' : itemTitle(t.item),
      phase,
      detail: details.join(' · '),
    };
  });

  const current = rows.find((r) => r.phase === 'now');
  const upcoming = rows.find((r) => r.phase === 'next');
  const headline = upcoming
    ? `Next: ${upcoming.title} in ${formatDuration(upcoming.projected.startMin - nowMin)}`
    : current
      ? `Now: ${current.title} until ${current.projected.endLabel}`
      : rows.length > 0
        ? 'Nothing else today'
        : 'Room to breathe today';

  return { ribbons: day.contextRibbons, allDay: day.allDayItems, rows, headline };
}
