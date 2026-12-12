import type {
  AsyncCoreBridgeTransport,
  TravelApplyResult,
  TravelEstimate,
  TravelRequest,
} from '../bridge';
import { isAbortError, type TravelTimeProvider } from './TravelTimeProvider';

/** The slice of the engine transport the runner needs (sync or async; web WASM or Tauri IPC). */
export type TravelRunnerTransport = Pick<
  AsyncCoreBridgeTransport,
  'planTravelRequests' | 'applyTravelEstimates'
>;

export interface TravelRange {
  startDate: string;
  endDate: string;
  viewTz: string;
}

export interface TravelRunnerState {
  status: 'idle' | 'running';
  /** Plan keys that could not be sent because no origin is known ("Add a home address"). */
  noOriginItemIds: string[];
  /** The last provider/engine failure; the previous estimates stay on screen, marked stale. */
  error: string | null;
  stale: boolean;
  /** When the next backoff retry fires (ms epoch), else null. */
  retryAtMs: number | null;
  consecutiveFailures: number;
  lastRunAtMs: number | null;
}

export interface TravelRunSummary {
  /** Run was superseded by a newer one (view change, unmount, Refresh) and did nothing. */
  aborted: boolean;
  requested: number;
  sentToProvider: number;
  accepted: string[];
  rejected: string[];
  error: string | null;
}

/** `mutation` is null when nothing was left to apply after an item vanished mid-flight. */
type ApplyOutcome = Omit<TravelApplyResult, 'mutation'> & {
  mutation: TravelApplyResult['mutation'] | null;
};

export type TravelRunReason =
  | 'load'
  | 'view'
  | 'revision'
  | 'interval'
  | 'visible'
  | 'retry'
  /** After Undo/Redo: re-plan, but never overwrite a restored estimate that is only `stale`. */
  | 'history'
  | 'user';

export interface TravelRunnerTimers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface TravelRunnerOptions {
  transport: TravelRunnerTransport;
  provider: TravelTimeProvider;
  getRange: () => TravelRange;
  /** Called after estimates were stored (`accepted` non-empty). */
  onApplied?: (result: TravelApplyResult, info: { recordHistory: boolean }) => void;
  onState?: (state: TravelRunnerState) => void;
  now?: () => number;
  timers?: TravelRunnerTimers;
  /** `document.visibilityState === 'visible'` on web; always true elsewhere. */
  isVisible?: () => boolean;
  intervalMs?: number;
  backoffBaseMs?: number;
  backoffMaxMs?: number;
}

export const DEFAULT_TRAVEL_INTERVAL_MS = 10 * 60_000;
export const DEFAULT_BACKOFF_BASE_MS = 5_000;
export const DEFAULT_BACKOFF_MAX_MS = 5 * 60_000;

const INITIAL_STATE: TravelRunnerState = {
  status: 'idle',
  noOriginItemIds: [],
  error: null,
  stale: false,
  retryAtMs: null,
  consecutiveFailures: 0,
  lastRunAtMs: null,
};

function isItemNotFound(err: unknown): boolean {
  return (
    !!err &&
    typeof err === 'object' &&
    (err as { kind?: unknown }).kind === 'itemNotFound'
  );
}

function errorMessage(err: unknown): string {
  const raw = err as { message?: unknown } | null | undefined;
  if (typeof raw?.message === 'string' && raw.message) {
    return raw.message;
  }
  return typeof err === 'string' ? err : 'Travel lookup failed';
}

/**
 * Host-side travel loop (docs/TRAVEL.md section 7): plan the visible range, drop requests with
 * no origin, dedupe by fingerprint, batch to the provider (abortable) and apply the answers.
 * Framework-free: the clock, timers and visibility are injected so it is unit-testable.
 *
 * Errors never throw out of `run`: the previous estimate stays, the runner is marked stale and a
 * backoff retry is scheduled.
 */
export class TravelRunner {
  private readonly transport: TravelRunnerTransport;
  private readonly provider: TravelTimeProvider;
  private readonly getRange: () => TravelRange;
  private readonly onApplied?: TravelRunnerOptions['onApplied'];
  private readonly onState?: TravelRunnerOptions['onState'];
  private readonly now: () => number;
  private readonly timers: TravelRunnerTimers;
  private readonly isVisible: () => boolean;
  private readonly intervalMs: number;
  private readonly backoffBaseMs: number;
  private readonly backoffMaxMs: number;

  private state: TravelRunnerState = INITIAL_STATE;
  private controller: AbortController | null = null;
  private generation = 0;
  private inFlight: Promise<TravelRunSummary> | null = null;
  private queued = false;
  private queuedReason: TravelRunReason = 'revision';
  private inFlightHistory = false;
  private inFlightForce: string | undefined;
  private started = false;
  private disposed = false;
  private intervalHandle: unknown = null;
  private retryHandle: unknown = null;

  constructor(options: TravelRunnerOptions) {
    this.transport = options.transport;
    this.provider = options.provider;
    this.getRange = options.getRange;
    this.onApplied = options.onApplied;
    this.onState = options.onState;
    this.now = options.now ?? (() => Date.now());
    this.timers = options.timers ?? {
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    };
    this.isVisible = options.isVisible ?? (() => true);
    this.intervalMs = options.intervalMs ?? DEFAULT_TRAVEL_INTERVAL_MS;
    this.backoffBaseMs = options.backoffBaseMs ?? DEFAULT_BACKOFF_BASE_MS;
    this.backoffMaxMs = options.backoffMaxMs ?? DEFAULT_BACKOFF_MAX_MS;
  }

  getState(): TravelRunnerState {
    return this.state;
  }

  /** Runs once now and then every `intervalMs` while the page is visible. */
  start(): void {
    if (this.started || this.disposed) {
      return;
    }
    this.started = true;
    this.scheduleInterval();
    void this.requestRun('load');
  }

  /** Aborts any in-flight lookup and cancels timers. Safe to call repeatedly. */
  stop(): void {
    this.disposed = true;
    this.started = false;
    this.generation += 1;
    this.controller?.abort();
    this.controller = null;
    this.clearTimers();
  }

  /** The page became visible again: catch up if the interval elapsed while hidden. */
  notifyVisible(): void {
    if (!this.started || !this.isVisible()) {
      return;
    }
    const last = this.state.lastRunAtMs;
    if (last === null || this.now() - last >= this.intervalMs) {
      void this.requestRun('visible');
    }
  }

  /**
   * Asks for a run. `view` supersedes (aborts) whatever is in flight because its answers belong
   * to another viewport; other background reasons queue behind an in-flight run so they never
   * cancel a user-initiated (undoable) one.
   */
  requestRun(reason: Exclude<TravelRunReason, 'user'>): Promise<TravelRunSummary> {
    if (this.disposed) {
      return Promise.resolve(emptySummary(true));
    }
    if (reason === 'interval' && !this.isVisible()) {
      return Promise.resolve(emptySummary(false));
    }
    if (this.inFlight && reason !== 'view') {
      // Queued runs keep the history filter only if every queued request asked for it.
      if (!this.queued) {
        this.queuedReason = reason;
      } else if (reason !== 'history') {
        this.queuedReason = reason;
      }
      this.queued = true;
      return this.inFlight;
    }
    return this.execute(false, reason);
  }

  /** User pressed Refresh, or travel was just enabled: the apply is one undoable step. */
  refreshNow(options: { forceItemId?: string } = {}): Promise<TravelRunSummary> {
    if (this.disposed) {
      return Promise.resolve(emptySummary(true));
    }
    return this.execute(true, 'user', options.forceItemId);
  }

  // ---- internals ---------------------------------------------------------------------------

  private execute(
    recordHistory: boolean,
    reason: TravelRunReason,
    forceItemId?: string,
  ): Promise<TravelRunSummary> {
    // A superseded user-initiated run hands its "undoable" intent to its replacement.
    const handedOn = this.inFlight !== null && this.inFlightHistory;
    recordHistory = recordHistory || handedOn;
    // The force of a superseded user Refresh travels with its undoable intent.
    forceItemId = forceItemId ?? (handedOn ? this.inFlightForce : undefined);
    this.controller?.abort();
    const controller = new AbortController();
    this.controller = controller;
    const gen = (this.generation += 1);
    this.inFlightHistory = recordHistory;
    this.inFlightForce = forceItemId;
    this.clearRetry();
    this.queued = false;
    this.setState({ status: 'running' });

    const promise = this.runOnce(recordHistory, reason, controller, gen, forceItemId).finally(
      () => {
        if (this.inFlight === promise) {
          this.inFlight = null;
          if (this.controller === controller) {
            this.controller = null;
          }
          this.inFlightHistory = false;
          this.inFlightForce = undefined;
          if (this.queued && !this.disposed) {
            this.queued = false;
            void this.execute(false, this.queuedReason);
          }
        }
      },
    );
    this.inFlight = promise;
    return promise;
  }

  private superseded(gen: number, controller: AbortController): boolean {
    return this.disposed || gen !== this.generation || controller.signal.aborted;
  }

  private async plan(forceItemId?: string): Promise<TravelRequest[]> {
    const range = this.getRange();
    return this.transport.planTravelRequests(
      range.startDate,
      range.endDate,
      range.viewTz,
      this.now(),
      forceItemId,
    );
  }

  private async runOnce(
    recordHistory: boolean,
    reason: TravelRunReason,
    controller: AbortController,
    gen: number,
    forceItemId?: string,
  ): Promise<TravelRunSummary> {
    const summary = emptySummary(false);
    let unusableAnswers = 0;
    try {
      let requests = await this.plan(forceItemId);
      if (this.superseded(gen, controller)) {
        return emptySummary(true);
      }
      if (reason === 'history') {
        // Undo/Redo restored a coherent estimate; only fill gaps and fix changed inputs.
        requests = requests.filter((r) => r.reason !== 'stale');
      }
      summary.requested = requests.length;

      const noOrigin = requests.filter((r) => r.originAddress === null);
      const sendable = requests.filter((r) => r.originAddress !== null);
      this.setState({ noOriginItemIds: noOrigin.map((r) => r.itemId) });

      if (sendable.length > 0) {
        // One provider request per distinct fingerprint; answers fan back out to every item.
        const unique = new Map<string, TravelRequest>();
        for (const r of sendable) {
          if (!unique.has(r.inputFingerprint)) {
            unique.set(r.inputFingerprint, r);
          }
        }
        summary.sentToProvider = unique.size;
        const answers = await this.provider.estimate(
          [...unique.values()],
          controller.signal,
        );
        if (this.superseded(gen, controller)) {
          return emptySummary(true);
        }
        const byFingerprint = new Map<string, TravelEstimate>();
        let unusable = 0;
        for (const raw of answers) {
          const a = sanitizeAnswer(raw);
          if (a) {
            byFingerprint.set(a.inputFingerprint, a);
          } else {
            unusable += 1;
          }
        }
        unusableAnswers = unusable;
        const estimates = fanOut(sendable, byFingerprint);
        if (estimates.length > 0) {
          const result = await this.applyWithRecovery(
            estimates,
            recordHistory,
            controller,
            gen,
            forceItemId,
          );
          if (!result) {
            return emptySummary(true);
          }
          summary.accepted = result.accepted;
          summary.rejected = result.rejected;
          if (result.mutation && result.accepted.length > 0) {
            this.onApplied?.(result as TravelApplyResult, { recordHistory });
          }
        }
      }

      if (unusableAnswers > 0) {
        // One malformed answer must not starve the valid ones (they were applied above); the
        // run still counts as a failure so the missing estimates are retried with backoff.
        return this.fail(new Error('The travel provider returned an unusable answer'), summary);
      }
      this.setState({
        status: 'idle',
        error: null,
        stale: false,
        retryAtMs: null,
        consecutiveFailures: 0,
        lastRunAtMs: this.now(),
      });
      return summary;
    } catch (err) {
      if (isAbortError(err) || this.superseded(gen, controller)) {
        return emptySummary(true);
      }
      return this.fail(err, summary);
    }
  }

  /** Applies; if an item vanished mid-flight the whole batch fails, so re-plan and retry once. */
  private async applyWithRecovery(
    estimates: TravelEstimate[],
    recordHistory: boolean,
    controller: AbortController,
    gen: number,
    forceItemId?: string,
  ): Promise<ApplyOutcome | null> {
    try {
      return await this.transport.applyTravelEstimates(
        estimates,
        recordHistory,
        this.now(),
      );
    } catch (err) {
      if (!isItemNotFound(err)) {
        throw err;
      }
    }
    const fresh = await this.plan(forceItemId);
    if (this.superseded(gen, controller)) {
      return null;
    }
    const live = new Set(fresh.map((r) => `${r.itemId}|${r.inputFingerprint}`));
    const retained = estimates.filter((e) =>
      live.has(`${e.itemId}|${e.inputFingerprint}`),
    );
    if (retained.length === 0) {
      return { accepted: [], rejected: [], mutation: null };
    }
    return this.transport.applyTravelEstimates(
      retained,
      recordHistory,
      this.now(),
    );
  }

  private fail(err: unknown, summary: TravelRunSummary): TravelRunSummary {
    const failures = this.state.consecutiveFailures + 1;
    const delay = Math.min(
      this.backoffMaxMs,
      this.backoffBaseMs * 2 ** (failures - 1),
    );
    const message = errorMessage(err);
    this.setState({
      status: 'idle',
      error: message,
      stale: true,
      consecutiveFailures: failures,
      retryAtMs: this.now() + delay,
      lastRunAtMs: this.now(),
    });
    this.clearRetry();
    this.retryHandle = this.timers.setTimeout(() => {
      this.retryHandle = null;
      void this.requestRun('retry');
    }, delay);
    return { ...summary, error: message };
  }

  private scheduleInterval(): void {
    this.intervalHandle = this.timers.setTimeout(() => {
      this.intervalHandle = null;
      if (this.disposed) {
        return;
      }
      void this.requestRun('interval');
      this.scheduleInterval();
    }, this.intervalMs);
  }

  private clearRetry(): void {
    if (this.retryHandle !== null) {
      this.timers.clearTimeout(this.retryHandle);
      this.retryHandle = null;
    }
  }

  private clearTimers(): void {
    this.clearRetry();
    if (this.intervalHandle !== null) {
      this.timers.clearTimeout(this.intervalHandle);
      this.intervalHandle = null;
    }
  }

  private setState(patch: Partial<TravelRunnerState>): void {
    this.state = { ...this.state, ...patch };
    this.onState?.(this.state);
  }
}

function emptySummary(aborted: boolean): TravelRunSummary {
  return {
    aborted,
    requested: 0,
    sentToProvider: 0,
    accepted: [],
    rejected: [],
    error: null,
  };
}

/**
 * A provider answer the engine could safely store, or null. Finite, non-negative minutes
 * (fractions are rounded) and a finite timestamp; anything else would make the engine reject
 * the whole batch, so it is dropped here instead.
 */
function sanitizeAnswer(raw: unknown): TravelEstimate | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const a = raw as Partial<TravelEstimate>;
  if (
    typeof a.inputFingerprint !== 'string' ||
    typeof a.itemId !== 'string' ||
    typeof a.minutes !== 'number' ||
    !Number.isFinite(a.minutes) ||
    a.minutes < 0 ||
    typeof a.computedAtMs !== 'number' ||
    !Number.isFinite(a.computedAtMs)
  ) {
    return null;
  }
  return {
    ...(a as TravelEstimate),
    minutes: Math.min(Math.round(a.minutes), 1_000_000),
  };
}

/** One estimate per sendable request, copied from the answer for its fingerprint. */
function fanOut(
  sendable: TravelRequest[],
  byFingerprint: Map<string, TravelEstimate>,
): TravelEstimate[] {
  const out: TravelEstimate[] = [];
  for (const r of sendable) {
    const answer = byFingerprint.get(r.inputFingerprint);
    if (answer) {
      out.push({ ...answer, itemId: r.itemId, originLabel: r.originLabel });
    }
  }
  return out;
}
