import type { QuietHoursSummary } from '../bridge';
import { ASAZORA_TOKENS, YOZORA_TOKENS, type ThemeMode } from '../theme/tokens';
import { minuteToGridY } from './dates';

export interface LightStop {
  min: number;
  light: number;
}

/** Day is from 7:00 to 18:00 until the core has answered, or when it refuses. */
const FALLBACK_DAY = { from: 7 * 60, to: 18 * 60 };

/** Light from 0 (night) to 1 (day) at a minute of the day, between the two nearest stops. */
export function lightAt(stops: LightStop[], minute: number): number {
  const next = stops.findIndex((stop) => stop.min >= minute);
  if (next <= 0) {
    return stops[Math.max(next, 0)].light;
  }
  const [a, b] = [stops[next - 1], stops[next]];
  return b.min === a.min ? b.light : a.light + ((b.light - a.light) * (minute - a.min)) / (b.min - a.min);
}

/** Asazora from half light on, Yozora below. Without stops the day is 7:00 to 18:00. */
export function themeForLight(stops: LightStop[] | null, minute: number): ThemeMode {
  const day = stops?.length ? lightAt(stops, minute) >= 0.5 : minute >= FALLBACK_DAY.from && minute < FALLBACK_DAY.to;
  return day ? 'asazora' : 'yozora';
}

const channels = (hex: string): number[] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/**
 * The canvas between the two palettes for a light. Below half light it stays dark enough for
 * Yozora's text and from half light on light enough for Asazora's, where the theme itself flips.
 */
export function skyCanvas(light: number): string {
  const reach = light < 0.5 ? 0.36 * (light / 0.5) : 0.52 + 0.48 * ((light - 0.5) / 0.5);
  const [night, day] = [channels(YOZORA_TOKENS.sky), channels(ASAZORA_TOKENS.sky)];
  return `#${night.map((c, i) => Math.round(c + (day[i] - c) * Math.min(1, Math.max(0, reach))).toString(16).padStart(2, '0')).join('')}`;
}

/** A vertical CSS gradient with a stop per light stop, placed through the grid's own minute mapping. */
export function skyGradient(stops: LightStop[], quietHours: QuietHoursSummary, pxPerHour: number): string {
  const inside = (min: number): boolean => quietHours.collapsed && min > quietHours.startMin && min < quietHours.endMin;
  const parts = stops
    .filter((stop) => !inside(stop.min))
    .map((stop) => `${skyCanvas(stop.light)} ${Math.round(minuteToGridY(stop.min, quietHours, pxPerHour) * 100) / 100}px`);
  return `linear-gradient(to bottom, ${parts.join(', ')})`;
}

const WHITE_INK = '255, 255, 255';
const DARK_INK = '20, 22, 43';

/** Grid line colour that shows on the canvas of a light: light ink on the dark half, dark ink on the other. */
export function skyGridLine(light: number, half = false): string {
  const alpha = half ? 0.06 : 0.12;
  return `rgba(${light < 0.5 ? WHITE_INK : DARK_INK}, ${alpha})`;
}

/** The sky behind a day column: its gradient and the grid line colour at a minute of the day. */
export interface SkyGround {
  gradient: string;
  line: (minute: number, half?: boolean) => string;
}

export function skyGround(stops: LightStop[], quietHours: QuietHoursSummary, pxPerHour: number): SkyGround {
  return {
    gradient: skyGradient(stops, quietHours, pxPerHour),
    line: (minute, half) => skyGridLine(lightAt(stops, minute), half),
  };
}
