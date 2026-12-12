import type { TravelEstimate, TravelMode, TravelRequest } from '../bridge';
import {
  createAbortError,
  type TravelTimeProvider,
} from './TravelTimeProvider';

/** Stable 32-bit FNV-1a hash (same input, same output, on every platform). */
export function stableHash(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/** `base + perUnit * d` minutes for a pair "distance" d in 1..30. */
const MODE_CURVE: Record<TravelMode, { base: number; perUnit: number }> = {
  driving: { base: 4, perUnit: 1.5 },
  cycling: { base: 3, perUnit: 3 },
  transit: { base: 10, perUnit: 3.5 },
  walking: { base: 8, perUnit: 12 },
};

export const MAX_MOCK_MINUTES = 1440;

/**
 * Deterministic demo minutes for one origin/destination/mode. A stable hash of
 * `origin|destination` gives a pair "distance"; the mode curves then guarantee
 * walking > transit > cycling > driving for every pair. Never touches the network.
 */
export function mockTravelMinutes(
  origin: string,
  destination: string,
  mode: TravelMode,
): number {
  const distance =
    1 + (stableHash(`${origin.trim()}|${destination.trim()}`) % 30);
  const curve = MODE_CURVE[mode];
  return Math.min(
    MAX_MOCK_MINUTES,
    Math.max(1, Math.round(curve.base + curve.perUnit * distance)),
  );
}

export interface MockTravelProviderOptions {
  /** Simulated network latency per `estimate` call. Default 0 (answers on a microtask). */
  latencyMs?: number;
  now?: () => number;
  /** Injectable timer for tests. */
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export class MockTravelProvider implements TravelTimeProvider {
  readonly id = 'mock';
  /** Every batch received, for assertions. */
  readonly calls: TravelRequest[][] = [];
  private readonly latencyMs: number;
  private readonly now: () => number;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;

  constructor(options: MockTravelProviderOptions = {}) {
    this.latencyMs = options.latencyMs ?? 0;
    this.now = options.now ?? (() => Date.now());
    this.setTimer =
      options.setTimer ?? ((fn, ms) => setTimeout(fn, ms) as unknown);
    this.clearTimer =
      options.clearTimer ??
      ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  }

  async estimate(
    requests: TravelRequest[],
    signal?: AbortSignal,
  ): Promise<TravelEstimate[]> {
    this.calls.push(requests);
    if (signal?.aborted) {
      throw createAbortError();
    }
    if (this.latencyMs > 0) {
      await new Promise<void>((resolve, reject) => {
        const handle = this.setTimer(() => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        }, this.latencyMs);
        const onAbort = () => {
          this.clearTimer(handle);
          reject(createAbortError());
        };
        signal?.addEventListener('abort', onAbort, { once: true });
      });
    }
    const computedAtMs = this.now();
    return requests
      .filter((r) => r.originAddress !== null)
      .map((r) => ({
        itemId: r.itemId,
        minutes: mockTravelMinutes(r.originAddress ?? '', r.destination, r.mode),
        provider: this.id,
        originLabel: r.originLabel,
        inputFingerprint: r.inputFingerprint,
        computedAtMs,
      }));
  }
}
