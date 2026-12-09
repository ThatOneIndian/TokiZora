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

/** Viewports narrower than this overlay the TBD drawer instead of squeezing the calendar. */
export const DRAWER_OVERLAY_BREAKPOINT_PX = 720;
export const DRAWER_DOCKED_WIDTH_PX = 300;
const DRAWER_OVERLAY_GUTTER_PX = 40;

export interface DrawerLayoutPlan {
  overlay: boolean;
  width: number;
}

export function planDrawerLayout(viewportWidth: number): DrawerLayoutPlan {
  if (
    Number.isFinite(viewportWidth) &&
    viewportWidth > 0 &&
    viewportWidth < DRAWER_OVERLAY_BREAKPOINT_PX
  ) {
    return {
      overlay: true,
      width: Math.min(
        DRAWER_DOCKED_WIDTH_PX,
        // Prefer leaving a tap-away gutter; on sub-280px viewports keep 15% visible instead of
        // forcing a 240px floor that would cover the whole screen.
        Math.max(viewportWidth - DRAWER_OVERLAY_GUTTER_PX, Math.floor(viewportWidth * 0.85)),
      ),
    };
  }
  return { overlay: false, width: DRAWER_DOCKED_WIDTH_PX };
}
