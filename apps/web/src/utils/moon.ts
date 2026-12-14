import type { SkyCity, SkyDay } from '../bridge';

const round = (n: number): number => Math.round(n * 100) / 100;

/** Which side of the disc is lit: the right while it waxes, mirrored south of the equator. */
export function moonLitOnRight(isWaxing: boolean, lat: number): boolean {
  return isWaxing !== lat < 0;
}

/**
 * The lit part of a disc of radius `r` around (`cx`, `cy`) as an SVG path: one half circle on the
 * lit side, closed by a half ellipse (the terminator) that bulges outwards for a crescent and
 * inwards for a gibbous moon. Empty for a new moon, the whole circle for a full one.
 */
export function moonLitPath(lit: number, litOnRight: boolean, r: number, cx = r, cy = r): string {
  const share = Math.min(1, Math.max(0, lit));
  if (share < 0.02) {
    return '';
  }
  if (share > 0.98) {
    return `M ${round(cx - r)} ${round(cy)} A ${r} ${r} 0 1 1 ${round(cx + r)} ${round(cy)} A ${r} ${r} 0 1 1 ${round(cx - r)} ${round(cy)} Z`;
  }
  const top = `${round(cx)} ${round(cy - r)}`;
  const bottom = `${round(cx)} ${round(cy + r)}`;
  const rx = round(r * Math.abs(1 - 2 * share));
  const outer = litOnRight ? 1 : 0;
  const inner = share < 0.5 === litOnRight ? 0 : 1;
  const edge = rx < 0.05 ? `L ${top}` : `A ${rx} ${r} 0 0 ${inner} ${top}`;
  return `M ${top} A ${r} ${r} 0 0 ${outer} ${bottom} ${edge} Z`;
}

const PRINCIPAL = new Set(['new', 'firstQuarter', 'full', 'lastQuarter']);

/** The name of the phase on a day that has one of the four principal phases, else null. */
export function principalPhaseName(day: SkyDay | undefined): string | null {
  return day && PRINCIPAL.has(day.moon.phase) ? day.moon.name : null;
}

/** "Waxing crescent, 14% lit. Sunrise 6:47, sunset 16:44." for a screen reader. */
export function skySentence(day: SkyDay): string {
  const sun = day.polar ? `${day.polar}.` : day.sunriseLabel && day.sunsetLabel ? `Sunrise ${day.sunriseLabel}, sunset ${day.sunsetLabel}.` : '';
  return [`${day.moon.name}, ${Math.round(day.moon.lit * 100)}% lit.`, sun].filter(Boolean).join(' ');
}

const plain = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

/** Cities whose name or country matches, ignoring accents and case; names that start with it come first. */
export function matchCities(cities: SkyCity[], query: string, limit: number): SkyCity[] {
  const needle = plain(query.trim());
  if (!needle) {
    return cities.slice(0, limit);
  }
  const rank = (city: SkyCity): number => {
    const name = plain(city.name);
    return name.startsWith(needle) ? 0 : name.includes(needle) ? 1 : plain(city.country).includes(needle) ? 2 : 3;
  };
  return cities
    .map((city) => ({ city, rank: rank(city) }))
    .filter((entry) => entry.rank < 3)
    .sort((a, b) => a.rank - b.rank)
    .slice(0, limit)
    .map((entry) => entry.city);
}
