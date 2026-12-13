import type { DeviceLocale } from '../../bridge';

/** The device the older tests were written for: Monday-first weeks, a 24-hour clock. */
export const MONDAY_24H = (): DeviceLocale => ({ hour12: false, weekStart: 'monday' });
export const SUNDAY_12H = (): DeviceLocale => ({ hour12: true, weekStart: 'sunday' });
export const SATURDAY_24H = (): DeviceLocale => ({ hour12: false, weekStart: 'saturday' });
