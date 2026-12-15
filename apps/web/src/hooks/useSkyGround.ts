import { useMemo } from 'react';
import type { QuietHoursSummary } from '../bridge';
import { skyGround, type SkyGround } from '../utils/skyTheme';
import { useAnswer, useEngine } from './engineContext';

/** The sky to paint behind a day's column when "Dynamic sky" is chosen, else null. */
export function useSkyGround(date: string, quietHours: QuietHoursSummary, pxPerHour: number): SkyGround | null {
  const { preferences } = useEngine();
  const stops = useAnswer(preferences.theme === 'dynamic' ? { method: 'skyLight', date, viewTz: preferences.viewTz } : null);
  return useMemo(() => (stops ? skyGround(stops, quietHours, pxPerHour) : null), [stops, quietHours, pxPerHour]);
}
