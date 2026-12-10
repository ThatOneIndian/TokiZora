/** Viewports narrower than this show panels as full-screen sheets (375px phones). */
export const SHEET_FULLSCREEN_BREAKPOINT_PX = 640;
export const SHEET_DESKTOP_WIDTH_PX = 480;

export interface SheetLayoutPlan {
  fullScreen: boolean;
  width: number | '100%';
}

export function planSheetLayout(viewportWidth: number): SheetLayoutPlan {
  if (
    Number.isFinite(viewportWidth) &&
    viewportWidth > 0 &&
    viewportWidth < SHEET_FULLSCREEN_BREAKPOINT_PX
  ) {
    return { fullScreen: true, width: '100%' };
  }
  return { fullScreen: false, width: SHEET_DESKTOP_WIDTH_PX };
}

/** Below the sheet breakpoint the TopBar folds secondary actions into a "More" menu. */
export function shouldCollapseTopBar(viewportWidth: number): boolean {
  return (
    Number.isFinite(viewportWidth) &&
    viewportWidth > 0 &&
    viewportWidth < SHEET_FULLSCREEN_BREAKPOINT_PX
  );
}
