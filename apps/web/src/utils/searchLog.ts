import type { LifeLog, LogHit } from '../bridge';

export interface LogSection {
  key: 'last' | 'upcoming' | 'open';
  title: string;
  hits: LogHit[];
}

/** The sections that have hits, in the order they are shown. */
export function logSections(log: LifeLog | null): LogSection[] {
  if (!log) {
    return [];
  }
  return [
    { key: 'last' as const, title: 'Last time', hits: log.last },
    { key: 'upcoming' as const, title: 'Coming up', hits: log.upcoming },
    { key: 'open' as const, title: 'Open', hits: log.open },
  ].filter((section) => section.hits.length > 0);
}

/** What a screen reader says: "Dentist, 4 months ago, Aug 12, repeating". Open tasks have no day. */
export function hitSpoken(hit: LogHit): string {
  return [hit.item?.displayTitle ?? hit.title, hit.when, hit.dateLabel, hit.isRepeating ? 'repeating' : '']
    .filter(Boolean)
    .join(', ');
}
