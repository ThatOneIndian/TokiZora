import type { TravelAuto, TravelMode } from '../bridge';
import { isDemoProvider } from './TravelTimeProvider';

export const TRAVEL_MODES: { mode: TravelMode; label: string; phrase: string }[] = [
  { mode: 'driving', label: 'Drive', phrase: 'driving' },
  { mode: 'transit', label: 'Transit', phrase: 'by transit' },
  { mode: 'walking', label: 'Walk', phrase: 'on foot' },
  { mode: 'cycling', label: 'Cycle', phrase: 'by bike' },
];

export const DEMO_PROVIDER_LINE = 'Demo estimates — live maps coming soon';

export function modePhrase(mode: TravelMode): string {
  return TRAVEL_MODES.find((m) => m.mode === mode)?.phrase ?? mode;
}

/** "~24 min by transit · From Hoshizora Design Review · estimated (demo)". */
export function describeTravelEstimate(
  auto: Pick<TravelAuto, 'minutes' | 'provider' | 'originLabel' | 'stale'>,
  mode: TravelMode,
): string {
  const parts = [`~${auto.minutes} min ${modePhrase(mode)}`, auto.originLabel];
  parts.push(isDemoProvider(auto.provider) ? 'estimated (demo)' : 'estimated');
  if (auto.stale) {
    parts.push('out of date');
  }
  return parts.filter(Boolean).join(' · ');
}
