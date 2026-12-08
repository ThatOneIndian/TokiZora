import type { LayoutSpan, ProjectedTimedItem } from '../bridge';

export const MIN_CORE_CARD_HEIGHT_PX = 26;

export interface EventCardGeometry {
  outerTop: number;
  outerHeight: number;
  coreTopOffset: number;
  coreHeight: number;
  prepSpan: (LayoutSpan & { topOffset: number }) | null;
  travelSpan: (LayoutSpan & { topOffset: number }) | null;
  recoverySpan: (LayoutSpan & { topOffset: number }) | null;
}

export function computeEventCardGeometry(
  projected: Pick<
    ProjectedTimedItem,
    'coreSpan' | 'prepWing' | 'travelWing' | 'recoveryWing'
  >,
): EventCardGeometry {
  const { coreSpan, prepWing, travelWing, recoveryWing } = projected;
  const coreHeight = Math.max(coreSpan.heightPx, MIN_CORE_CARD_HEIGHT_PX);
  const renderedCoreBottom = coreSpan.topPx + coreHeight;

  const topCandidates = [coreSpan.topPx];
  if (prepWing && prepWing.heightPx > 0.5) topCandidates.push(prepWing.topPx);
  if (travelWing && travelWing.heightPx > 0.5) topCandidates.push(travelWing.topPx);
  const outerTop = Math.min(...topCandidates);

  const recoveryTopPx =
    recoveryWing && recoveryWing.heightPx > 0.5
      ? Math.max(recoveryWing.topPx, renderedCoreBottom)
      : null;

  const bottomCandidates = [renderedCoreBottom];
  if (recoveryWing && recoveryTopPx !== null) {
    bottomCandidates.push(recoveryTopPx + recoveryWing.heightPx);
  }
  const outerBottom = Math.max(...bottomCandidates);
  const outerHeight = Math.max(outerBottom - outerTop, MIN_CORE_CARD_HEIGHT_PX);

  return {
    outerTop,
    outerHeight,
    coreTopOffset: coreSpan.topPx - outerTop,
    coreHeight,
    prepSpan:
      prepWing && prepWing.heightPx > 0.5
        ? { ...prepWing, topOffset: prepWing.topPx - outerTop }
        : null,
    travelSpan:
      travelWing && travelWing.heightPx > 0.5
        ? { ...travelWing, topOffset: travelWing.topPx - outerTop }
        : null,
    recoverySpan:
      recoveryWing && recoveryTopPx !== null
        ? {
            ...recoveryWing,
            topPx: recoveryTopPx,
            topOffset: recoveryTopPx - outerTop,
          }
        : null,
  };
}
