import type { CalendarItem } from '../bridge';

type Tentable = Pick<CalendarItem, 'isTentative' | 'timeMode'>;

/** Only plans with a day can be tentative; a flag left on an unscheduled item is not shown. */
export function isShownTentative(item: Tentable): boolean {
  return item.isTentative === true && item.timeMode.kind !== 'unscheduled';
}

/** Appended to what a screen reader says about an item. */
export function tentativeSpoken(item: Tentable): string {
  return isShownTentative(item) ? ', tentative' : '';
}

/** The same colour at half its strength: the fill of a tentative card. */
export function softFill(color: string): string {
  const rgba = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)$/.exec(color);
  if (rgba) {
    const alpha = rgba[4] === undefined ? 1 : Number(rgba[4]);
    return `rgba(${rgba[1]}, ${rgba[2]}, ${rgba[3]}, ${Number((alpha / 2).toFixed(3))})`;
  }
  const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
  return hex ? `rgba(${parseInt(hex[1], 16)}, ${parseInt(hex[2], 16)}, ${parseInt(hex[3], 16)}, 0.5)` : color;
}

/** Dashed edge in the item's own colour and a softer fill; nothing for an item that is certain. */
export function tentativeSurface(
  item: Tentable,
  fill: string,
  ownColor: string,
): { borderStyle: 'dashed'; borderColor: string; backgroundColor: string } | null {
  return isShownTentative(item) ? { borderStyle: 'dashed', borderColor: ownColor, backgroundColor: softFill(fill) } : null;
}
