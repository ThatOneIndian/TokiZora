export const TOAST_MIN_VISIBLE_MS = 5000;
export const TOAST_POST_DEADLINE_MS = 400;

export interface ToastTiming {
  deadlineMs: number | null;
  createdAtMs: number;
}

/**
 * Absolute time at which a toast should auto-dismiss.
 *
 * Toasts that carry a sync-grace deadline stay up until that window closes (plus a short
 * tail so the countdown bar finishes), and always at least TOAST_MIN_VISIBLE_MS. Toasts with
 * no pending sync (for example after undoing a local-only create) previously never
 * expired because the flush timer only runs when sync operations are pending.
 */
export function computeToastExpiryMs(toast: ToastTiming): number {
  const minimum = toast.createdAtMs + TOAST_MIN_VISIBLE_MS;
  if (toast.deadlineMs === null || !Number.isFinite(toast.deadlineMs)) {
    return minimum;
  }
  return Math.max(minimum, toast.deadlineMs + TOAST_POST_DEADLINE_MS);
}
