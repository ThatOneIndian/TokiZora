import type { DeviceLocale, WeekStart } from '../bridge';

/** What the browser says before it is turned into a `DeviceLocale`. */
export interface LocaleFacts {
  /** Clock shows AM/PM. */
  hour12: boolean;
  /** `Intl` week info: 1 Monday ... 7 Sunday; missing when the browser has none. */
  firstDay?: number;
}

/** Sunday, Saturday or Monday; every other first day counts as Monday. */
export function weekStartFromFirstDay(firstDay: number | undefined): WeekStart {
  return firstDay === 7 ? 'sunday' : firstDay === 6 ? 'saturday' : 'monday';
}

export function browserLocaleFacts(): LocaleFacts {
  const resolved = new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions();
  const hour12 = resolved.hour12 ?? (resolved.hourCycle === 'h12' || resolved.hourCycle === 'h11');
  let firstDay: number | undefined;
  try {
    const locale = new Intl.Locale(resolved.locale) as Intl.Locale & {
      getWeekInfo?: () => { firstDay: number };
      weekInfo?: { firstDay: number };
    };
    firstDay = (locale.getWeekInfo?.() ?? locale.weekInfo)?.firstDay;
  } catch {
    firstDay = undefined;
  }
  return { hour12, firstDay };
}

/** Where the browser is (IANA); absent when it does not say. */
export function browserTimeZone(): string | undefined {
  return new Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
}

/** The device's weeks and clock; `read` is replaceable for tests. */
export function readDeviceLocale(read: () => LocaleFacts = browserLocaleFacts): DeviceLocale {
  const { hour12, firstDay } = read();
  return { hour12, weekStart: weekStartFromFirstDay(firstDay) };
}

export function sameLocale(a: DeviceLocale, b: DeviceLocale): boolean {
  return a.hour12 === b.hour12 && a.weekStart === b.weekStart;
}
