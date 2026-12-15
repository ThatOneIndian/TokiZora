import type { CalendarItem } from '../bridge';

/** How much of its fill a softened repeating item keeps, and of its edge. */
const FILL = 0.6;
const EDGE = 0.5;

/** The colour with its opacity multiplied; colours that are not `#rgb[a]` or `rgb[a](...)` come back as they were. */
export function fade(color: string, factor: number): string {
  const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})?$/i.exec(color.trim());
  const channels = hex
    ? [hex[1], hex[2], hex[3]].map((part) => parseInt(part, 16)).concat(hex[4] ? parseInt(hex[4], 16) / 255 : 1)
    : (/^rgba?\(([^)]+)\)$/i.exec(color.trim())?.[1].split(',').map((part) => Number(part.trim())) ?? []);
  if (channels.length < 3 || channels.some(Number.isNaN)) {
    return color;
  }
  const alpha = Math.round((channels[3] ?? 1) * factor * 1000) / 1000;
  return `rgba(${channels[0]}, ${channels[1]}, ${channels[2]}, ${alpha})`;
}

export const softFill = (color: string): string => fade(color, FILL);
export const softEdge = (color: string): string => fade(color, EDGE);

/** Items of a series: its occurrences, and the master that carries the rule. */
export function isRepeating(item: Pick<CalendarItem, 'recurrenceMasterId' | 'rrule'>, isRecurring = false): boolean {
  return isRecurring || !!item.recurrenceMasterId || !!item.rrule;
}
