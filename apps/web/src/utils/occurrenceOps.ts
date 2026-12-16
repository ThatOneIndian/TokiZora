import type {
  AsyncCoreBridgeTransport,
  CalendarItem,
  CoreBridge,
  EngineMutationResult,
} from '../bridge';

/**
 * Saving, deleting, nudging and completing an item as it is shown. One occurrence of a repeating
 * series is stored as an exception by the core (`saveItem`, `removeItem`, `nudgeItem`), the same
 * way on every app; this file only decides whether there is anything to change.
 */

export type EngineBridgeHandle = Pick<
  CoreBridge,
  'getItem' | 'listItems' | 'applyCommand'
>;

export type AsyncEngineBridgeHandle = Pick<
  AsyncCoreBridgeTransport,
  'getItem' | 'listItems' | 'applyCommand'
>;

export function resolveSelectedItem(
  bridge: Pick<CoreBridge, 'getItem'> | null | undefined,
  item: CalendarItem,
): CalendarItem {
  return bridge?.getItem(item.id) ?? item;
}

/** One occurrence of a series that is not stored yet. */
function shownOccurrence(occurrence: CalendarItem | undefined): CalendarItem | null {
  return occurrence?.recurrenceMasterId ? occurrence : null;
}

export function applyUpdateItemOp(
  bridge: EngineBridgeHandle,
  item: CalendarItem,
  nowMs: number,
  viewTz: string,
): EngineMutationResult | null {
  if (!bridge.getItem(item.id) && !item.recurrenceMasterId) {
    return null;
  }
  return bridge.applyCommand({ kind: 'saveItem', item, viewTz }, nowMs);
}

export function applyDeleteItemOp(
  bridge: EngineBridgeHandle,
  itemId: string,
  occurrenceFallback: CalendarItem | undefined,
  nowMs: number,
  viewTz: string,
): EngineMutationResult | null {
  const occurrence = shownOccurrence(occurrenceFallback);
  if (!bridge.getItem(itemId) && !occurrence) {
    return null;
  }
  return bridge.applyCommand({ kind: 'removeItem', itemId, occurrence, viewTz }, nowMs);
}

export function applyNudgeItemOp(
  bridge: EngineBridgeHandle,
  itemId: string,
  deltaMin: number,
  occurrenceFallback: CalendarItem | undefined,
  nowMs: number,
  viewTz: string,
): EngineMutationResult | null {
  const occurrence = shownOccurrence(occurrenceFallback);
  if (!bridge.getItem(itemId) && !occurrence) {
    return null;
  }
  return bridge.applyCommand({ kind: 'nudgeItem', itemId, occurrence, deltaMin, viewTz }, nowMs);
}

export function applyToggleCompleteOp(
  bridge: EngineBridgeHandle,
  itemId: string,
  occurrenceFallback: CalendarItem | undefined,
  nowMs: number,
  viewTz: string,
): EngineMutationResult | null {
  const source = bridge.getItem(itemId) ?? occurrenceFallback;
  if (!source) {
    return null;
  }
  return applyUpdateItemOp(bridge, { ...source, isCompleted: !source.isCompleted }, nowMs, viewTz);
}

export async function applyUpdateItemOpAsync(
  transport: AsyncEngineBridgeHandle,
  item: CalendarItem,
  nowMs: number,
  viewTz: string,
): Promise<EngineMutationResult | null> {
  if (!(await transport.getItem(item.id)) && !item.recurrenceMasterId) {
    return null;
  }
  return transport.applyCommand({ kind: 'saveItem', item, viewTz }, nowMs);
}

export async function applyDeleteItemOpAsync(
  transport: AsyncEngineBridgeHandle,
  itemId: string,
  occurrenceFallback: CalendarItem | undefined,
  nowMs: number,
  viewTz: string,
): Promise<EngineMutationResult | null> {
  const occurrence = shownOccurrence(occurrenceFallback);
  if (!(await transport.getItem(itemId)) && !occurrence) {
    return null;
  }
  return transport.applyCommand({ kind: 'removeItem', itemId, occurrence, viewTz }, nowMs);
}

export async function applyNudgeItemOpAsync(
  transport: AsyncEngineBridgeHandle,
  itemId: string,
  deltaMin: number,
  occurrenceFallback: CalendarItem | undefined,
  nowMs: number,
  viewTz: string,
): Promise<EngineMutationResult | null> {
  const occurrence = shownOccurrence(occurrenceFallback);
  if (!(await transport.getItem(itemId)) && !occurrence) {
    return null;
  }
  return transport.applyCommand({ kind: 'nudgeItem', itemId, occurrence, deltaMin, viewTz }, nowMs);
}

export async function applyToggleCompleteOpAsync(
  transport: AsyncEngineBridgeHandle,
  itemId: string,
  occurrenceFallback: CalendarItem | undefined,
  nowMs: number,
  viewTz: string,
): Promise<EngineMutationResult | null> {
  const source = (await transport.getItem(itemId)) ?? occurrenceFallback;
  if (!source) {
    return null;
  }
  return applyUpdateItemOpAsync(
    transport,
    { ...source, isCompleted: !source.isCompleted },
    nowMs,
    viewTz,
  );
}
