import type { LightBand } from '../bridge';

const zones = new Map<string, Intl.DateTimeFormat>();

/** The date and minute of the day an instant has in a time zone. */
function localParts(iso: string, tz: string): { date: string; min: number } {
  let format = zones.get(tz);
  if (!format) {
    format = new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
    zones.set(tz, format);
  }
  const part = Object.fromEntries(format.formatToParts(new Date(iso)).map((p) => [p.type, p.value]));
  return { date: `${part.year}-${part.month}-${part.day}`, min: Number(part.hour) * 60 + Number(part.minute) };
}

/** The minutes of `date` in `tz` that a band covers, clipped at midnight; null when it misses the day. */
export function bandSpan(band: Pick<LightBand, 'startUtc' | 'endUtc'>, date: string, tz: string): { startMin: number; endMin: number } | null {
  const start = localParts(band.startUtc, tz);
  const end = localParts(band.endUtc, tz);
  if (start.date > date || end.date < date) {
    return null;
  }
  const startMin = start.date < date ? 0 : start.min;
  const endMin = end.date > date ? 1440 : end.min;
  return endMin > startMin ? { startMin, endMin } : null;
}

/** "Golden hour, 15:50 to 16:38" */
export function bandTitle(band: Pick<LightBand, 'name' | 'startLabel' | 'endLabel'>): string {
  return `${band.name}, ${band.startLabel} to ${band.endLabel}`;
}
