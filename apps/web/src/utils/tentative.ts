import type { CalendarItem } from '../bridge';
import { fade } from './soften';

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
export const softFill = (color: string): string => fade(color, 0.5);

/** Dashed edge in the item's own colour and a softer fill; nothing for an item that is certain. */
export function tentativeSurface(
  item: Tentable,
  fill: string,
  ownColor: string,
): { borderStyle: 'dashed'; borderColor: string; backgroundColor: string } | null {
  return isShownTentative(item) ? { borderStyle: 'dashed', borderColor: ownColor, backgroundColor: softFill(fill) } : null;
}
