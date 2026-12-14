import { useMemo } from 'react';
import type { SkyDay } from '../bridge';
import { useAnswer, useEngine } from './engineContext';

export interface SkyRange {
  byDate: Record<string, SkyDay>;
  /** The city lies south of the equator, so the moon is drawn the other way round. */
  lat: number;
}

/** Sun and moon for the days shown, or null while no city is chosen. */
export function useSky(startDate: string, endDate: string): SkyRange | null {
  const { enginePreferences } = useEngine();
  const cityId = enginePreferences.skyCity ?? null;
  const days = useAnswer(cityId ? { method: 'sky', startDate, endDate, cityId } : null);
  const cities = useAnswer(cityId ? { method: 'listCities' } : null);
  return useMemo(() => {
    const city = cities?.find((c) => c.id === cityId);
    return days && city ? { byDate: Object.fromEntries(days.map((day) => [day.date, day])), lat: city.lat } : null;
  }, [days, cities, cityId]);
}
