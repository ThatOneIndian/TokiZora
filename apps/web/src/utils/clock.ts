/**
 * How the app writes a time of day. One module-level setting, set by the engine hook before each
 * render from what the device says (`DeviceLocale.hour12`). Times that are stored or parsed stay
 * `HH:MM` (`formatMinutes`); everything shown goes through here.
 */
let hour12 = false;

export function setClock(next: boolean): void {
  hour12 = next;
}

export function isHour12(): boolean {
  return hour12;
}

const clamp = (min: number): number => Math.max(0, Math.min(1440, Math.round(min)));
const pad2 = (n: number): string => String(n).padStart(2, '0');

function parts(min: number): { hour: number; minute: number; half: 'AM' | 'PM' } {
  const m = clamp(min) % 1440;
  const hour = Math.floor(m / 60);
  return { hour, minute: m % 60, half: hour < 12 ? 'AM' : 'PM' };
}

/** `2:30 PM` or `14:30`; the end of the day is `24:00`, or 12:00 AM. */
export function formatClock(min: number, twelve: boolean = hour12): string {
  if (!twelve && clamp(min) === 1440) {
    return '24:00';
  }
  const { hour, minute, half } = parts(min);
  return twelve ? `${hour % 12 === 0 ? 12 : hour % 12}:${pad2(minute)} ${half}` : `${pad2(hour)}:${pad2(minute)}`;
}

/** For hour gutters and narrow cells: `2 PM` on the hour, else the full time; `14:00` in 24-hour. */
export function formatClockShort(min: number, twelve: boolean = hour12): string {
  const { hour, minute, half } = parts(min);
  return twelve && minute === 0 ? `${hour % 12 === 0 ? 12 : hour % 12} ${half}` : formatClock(min, twelve);
}

/** `HH:MM` for what a person typed (`2:30 pm`, `2pm`, `14:30`, `0930`), or null when it is not a time. */
export function parseClockInput(raw: string): string | null {
  const text = raw.trim().toLowerCase().replace(/\./g, '');
  const m = /^(\d{1,2})(?::?(\d{2}))?\s*(am|pm|a|p)?$/.exec(text);
  if (!m) {
    return null;
  }
  let hour = Number(m[1]);
  const minute = m[2] === undefined ? 0 : Number(m[2]);
  const half = m[3]?.[0];
  if (minute > 59) {
    return null;
  }
  if (half) {
    if (hour < 1 || hour > 12) {
      return null;
    }
    hour = (hour % 12) + (half === 'p' ? 12 : 0);
  } else if (hour > 23) {
    return null;
  }
  return `${pad2(hour)}:${pad2(minute)}`;
}

/** An `HH:MM` value as shown; anything else (a half-typed time) as it is. */
export function clockText(value: string): string {
  const m = /^(\d{2}):(\d{2})$/.exec(value);
  return m ? formatClock(Number(m[1]) * 60 + Number(m[2])) : value;
}

/** `2:30–3:30 PM`: one AM/PM when both ends share it; the full pair otherwise. */
export function formatClockRange(startMin: number, endMin: number, twelve: boolean = hour12): string {
  const [from, to] = [formatClock(startMin, twelve), formatClock(endMin, twelve)];
  const half = (text: string): string => text.slice(-2);
  return twelve && half(from) === half(to) ? `${from.slice(0, -3)}–${to}` : `${from}–${to}`;
}
