import type { TravelEstimate, TravelRequest } from '../bridge';

/**
 * Pluggable source of travel-time answers (docs/TRAVEL.md section 6). Hosts only perform the
 * lookup; the Rust core decides what to ask and validates the answers.
 */
export interface TravelTimeProvider {
  /** `'mock'` | `'google_routes'` | `'apple_mapkit'` | ... Stored on each estimate. */
  readonly id: string;
  /** Resolves one estimate per answerable request. Must reject with an AbortError on abort. */
  estimate(
    requests: TravelRequest[],
    signal?: AbortSignal,
  ): Promise<TravelEstimate[]>;
}

/** Providers whose answers are demo data say so in the UI ("estimated (demo)"). */
export function isDemoProvider(providerId: string): boolean {
  return providerId === 'mock';
}

export function createAbortError(): Error {
  const err = new Error('The operation was aborted');
  err.name = 'AbortError';
  return err;
}

export function isAbortError(err: unknown): boolean {
  return (
    !!err &&
    typeof err === 'object' &&
    (err as { name?: unknown }).name === 'AbortError'
  );
}
