import type {
  AsyncCoreBridgeTransport,
  CalendarItem,
  CoreBridge,
  EngineMutationResult,
} from '../bridge';
import { createItemId, shiftTimeModeByMinutes } from './dates';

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

function findMatchingOverride(
  bridge: Pick<CoreBridge, 'listItems'>,
  masterId: string,
  originalStartUtc: string,
): CalendarItem | undefined {
  return bridge
    .listItems()
    .find(
      (candidate) =>
        candidate.recurrenceMasterId === masterId &&
        candidate.originalStartUtc === originalStartUtc,
    );
}

export function applyUpdateItemOp(
  bridge: EngineBridgeHandle,
  item: CalendarItem,
  nowMs: number,
): EngineMutationResult | null {
  const existing = bridge.getItem(item.id);
  if (existing) {
    return bridge.applyCommand({ kind: 'updateItem', item }, nowMs);
  }
  if (item.recurrenceMasterId) {
    const existingOverride = item.originalStartUtc
      ? findMatchingOverride(bridge, item.recurrenceMasterId, item.originalStartUtc)
      : undefined;
    if (existingOverride) {
      return bridge.applyCommand(
        {
          kind: 'updateItem',
          item: {
            ...item,
            id: existingOverride.id,
            rrule: null,
          },
        },
        nowMs,
      );
    }
    const overrideItem: CalendarItem = {
      ...item,
      id: createItemId('override'),
      rrule: null,
    };
    return bridge.applyCommand(
      { kind: 'createItem', item: overrideItem },
      nowMs,
    );
  }
  return null;
}

export function applyDeleteItemOp(
  bridge: EngineBridgeHandle,
  itemId: string,
  occurrenceFallback: CalendarItem | undefined,
  nowMs: number,
): EngineMutationResult | null {
  const existing = bridge.getItem(itemId);
  if (existing) {
    // Deleting an already-persisted override must cancel that occurrence rather
    // than removing the override (which would cause the master to re-expand it).
    if (existing.recurrenceMasterId && existing.originalStartUtc) {
      return bridge.applyCommand(
        {
          kind: 'updateItem',
          item: { ...existing, isCancelled: true },
        },
        nowMs,
      );
    }
    return bridge.applyCommand({ kind: 'deleteItem', itemId }, nowMs);
  }
  if (occurrenceFallback?.recurrenceMasterId) {
    const existingOverride = occurrenceFallback.originalStartUtc
      ? findMatchingOverride(
          bridge,
          occurrenceFallback.recurrenceMasterId,
          occurrenceFallback.originalStartUtc,
        )
      : undefined;
    if (existingOverride) {
      return bridge.applyCommand(
        {
          kind: 'updateItem',
          item: { ...existingOverride, isCancelled: true },
        },
        nowMs,
      );
    }
    const cancelledOverride: CalendarItem = {
      ...occurrenceFallback,
      id: createItemId('cancel'),
      rrule: null,
      isCancelled: true,
    };
    return bridge.applyCommand(
      { kind: 'createItem', item: cancelledOverride },
      nowMs,
    );
  }
  return null;
}

export function applyNudgeItemOp(
  bridge: EngineBridgeHandle,
  itemId: string,
  deltaMin: number,
  occurrenceFallback: CalendarItem | undefined,
  nowMs: number,
): EngineMutationResult | null {
  const existing = bridge.getItem(itemId);
  const source = existing ?? occurrenceFallback;
  if (!source) {
    return null;
  }
  const shiftedMode = shiftTimeModeByMinutes(source.timeMode, deltaMin);
  return applyUpdateItemOp(
    bridge,
    { ...source, timeMode: shiftedMode },
    nowMs,
  );
}

export function applyToggleCompleteOp(
  bridge: EngineBridgeHandle,
  itemId: string,
  occurrenceFallback: CalendarItem | undefined,
  nowMs: number,
): EngineMutationResult | null {
  const existing = bridge.getItem(itemId);
  const source = existing ?? occurrenceFallback;
  if (!source) {
    return null;
  }
  return applyUpdateItemOp(
    bridge,
    { ...source, isCompleted: !source.isCompleted },
    nowMs,
  );
}

async function findMatchingOverrideAsync(
  transport: Pick<AsyncCoreBridgeTransport, 'listItems'>,
  masterId: string,
  originalStartUtc: string,
): Promise<CalendarItem | undefined> {
  const items = await transport.listItems();
  return items.find(
    (candidate) =>
      candidate.recurrenceMasterId === masterId &&
      candidate.originalStartUtc === originalStartUtc,
  );
}

export async function applyUpdateItemOpAsync(
  transport: AsyncEngineBridgeHandle,
  item: CalendarItem,
  nowMs: number,
): Promise<EngineMutationResult | null> {
  const existing = await transport.getItem(item.id);
  if (existing) {
    return transport.applyCommand({ kind: 'updateItem', item }, nowMs);
  }
  if (item.recurrenceMasterId) {
    const existingOverride = item.originalStartUtc
      ? await findMatchingOverrideAsync(
          transport,
          item.recurrenceMasterId,
          item.originalStartUtc,
        )
      : undefined;
    if (existingOverride) {
      return transport.applyCommand(
        {
          kind: 'updateItem',
          item: {
            ...item,
            id: existingOverride.id,
            rrule: null,
          },
        },
        nowMs,
      );
    }
    const overrideItem: CalendarItem = {
      ...item,
      id: createItemId('override'),
      rrule: null,
    };
    return transport.applyCommand(
      { kind: 'createItem', item: overrideItem },
      nowMs,
    );
  }
  return null;
}

export async function applyDeleteItemOpAsync(
  transport: AsyncEngineBridgeHandle,
  itemId: string,
  occurrenceFallback: CalendarItem | undefined,
  nowMs: number,
): Promise<EngineMutationResult | null> {
  const existing = await transport.getItem(itemId);
  if (existing) {
    if (existing.recurrenceMasterId && existing.originalStartUtc) {
      return transport.applyCommand(
        {
          kind: 'updateItem',
          item: { ...existing, isCancelled: true },
        },
        nowMs,
      );
    }
    return transport.applyCommand({ kind: 'deleteItem', itemId }, nowMs);
  }
  if (occurrenceFallback?.recurrenceMasterId) {
    const existingOverride = occurrenceFallback.originalStartUtc
      ? await findMatchingOverrideAsync(
          transport,
          occurrenceFallback.recurrenceMasterId,
          occurrenceFallback.originalStartUtc,
        )
      : undefined;
    if (existingOverride) {
      return transport.applyCommand(
        {
          kind: 'updateItem',
          item: { ...existingOverride, isCancelled: true },
        },
        nowMs,
      );
    }
    const cancelledOverride: CalendarItem = {
      ...occurrenceFallback,
      id: createItemId('cancel'),
      rrule: null,
      isCancelled: true,
    };
    return transport.applyCommand(
      { kind: 'createItem', item: cancelledOverride },
      nowMs,
    );
  }
  return null;
}

export async function applyNudgeItemOpAsync(
  transport: AsyncEngineBridgeHandle,
  itemId: string,
  deltaMin: number,
  occurrenceFallback: CalendarItem | undefined,
  nowMs: number,
): Promise<EngineMutationResult | null> {
  const existing = await transport.getItem(itemId);
  const source = existing ?? occurrenceFallback;
  if (!source) {
    return null;
  }
  const shiftedMode = shiftTimeModeByMinutes(source.timeMode, deltaMin);
  return applyUpdateItemOpAsync(
    transport,
    { ...source, timeMode: shiftedMode },
    nowMs,
  );
}

export async function applyToggleCompleteOpAsync(
  transport: AsyncEngineBridgeHandle,
  itemId: string,
  occurrenceFallback: CalendarItem | undefined,
  nowMs: number,
): Promise<EngineMutationResult | null> {
  const existing = await transport.getItem(itemId);
  const source = existing ?? occurrenceFallback;
  if (!source) {
    return null;
  }
  return applyUpdateItemOpAsync(
    transport,
    { ...source, isCompleted: !source.isCompleted },
    nowMs,
  );
}
