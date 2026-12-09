/** Minimum readable day-column width before the time grid scrolls horizontally. */
export const MIN_DAY_COLUMN_PX = 96;

export interface GridWidthPlan {
  minContentWidth: number;
  needsHorizontalScroll: boolean;
}

/**
 * Decides whether the day/week grid keeps its fluid columns or switches to fixed-width
 * columns inside a horizontal scroller. A zero (not yet measured) container never scrolls.
 */
export function planGridWidth(
  containerWidth: number,
  gutterWidth: number,
  dayCount: number,
): GridWidthPlan {
  const minContentWidth = gutterWidth + Math.max(0, dayCount) * MIN_DAY_COLUMN_PX;
  return {
    minContentWidth,
    needsHorizontalScroll: containerWidth > 0 && containerWidth < minContentWidth,
  };
}
