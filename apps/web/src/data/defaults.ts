import { browserTimeZone } from '../utils/deviceLocale';

/** Used when no valid zone is known at all. */
export const FALLBACK_TZ = 'UTC';

/** A new calendar opens in the device's own zone. */
export function deviceDefaultTimeZone(): string {
  try {
    return browserTimeZone() ?? FALLBACK_TZ;
  } catch {
    return FALLBACK_TZ;
  }
}

/** Zones offered in the top bar's quick switcher. */
export const PREVIEW_TIMEZONES = [
  'America/Los_Angeles',
  'Asia/Tokyo',
  'America/New_York',
  'America/Chicago',
  'Europe/London',
  'Europe/Paris',
  'Asia/Seoul',
  'Australia/Sydney',
  'UTC',
] as const;

export type PreviewTimezone = (typeof PREVIEW_TIMEZONES)[number];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** Today on the device, as `YYYY-MM-DD`. */
export function getAnchorDateString(now: Date = new Date()): string {
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}
