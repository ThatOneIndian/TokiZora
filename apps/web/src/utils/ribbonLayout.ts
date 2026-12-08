import type { CalendarItem, ProjectedDay } from '../bridge';

export interface RibbonSpan {
  key: string;
  item: CalendarItem;
  startIndex: number;
  spanCount: number;
}

export function computeContextRibbonSpans(
  days: ProjectedDay[],
  contextRibbons: CalendarItem[],
): RibbonSpan[] {
  const spans: RibbonSpan[] = [];
  if (days.length === 0) {
    return spans;
  }

  for (const item of contextRibbons) {
    let runStart = -1;
    for (let i = 0; i <= days.length; i += 1) {
      const activeHere =
        i < days.length &&
        days[i].contextRibbons.some((ctx) => ctx.id === item.id);
      if (activeHere && runStart === -1) {
        runStart = i;
      } else if (!activeHere && runStart !== -1) {
        spans.push({
          key: `${item.id}-${runStart}`,
          item,
          startIndex: runStart,
          spanCount: i - runStart,
        });
        runStart = -1;
      }
    }
  }

  return spans;
}
