import type { CalendarItem, RecurrenceTzMode } from '../bridge';

/** A repeating FixedUtc master (not an occurrence override): the only items the fluid toggle applies to. */
export function isRecurringFixedUtcMaster(item: CalendarItem): boolean {
  return (
    !!item.rrule &&
    !item.recurrenceMasterId &&
    item.timeMode.kind === 'fixedUtc'
  );
}

/**
 * Hosts must supply the origin zone when a recurring FixedUtc master is created: "weekly 09:00
 * Tokyo" is anchored to the zone the user was viewing. Never overwrites an existing originTz and
 * leaves non-recurring / floating / occurrence items untouched. The engine stamps
 * `recurrenceTzMode` itself from the user's default.
 */
export function stampOriginTz(item: CalendarItem, viewTz: string): CalendarItem {
  if (!isRecurringFixedUtcMaster(item) || item.originTz) {
    return item;
  }
  return { ...item, originTz: viewTz };
}

/** Effective mode: the series' own setting, else Origin (the engine default is only stamped on new series). */
export function effectiveRecurrenceMode(item: CalendarItem): RecurrenceTzMode {
  return item.recurrenceTzMode ?? 'origin';
}

export function isFluidTimezone(item: CalendarItem): boolean {
  return item.recurrenceTzMode === 'followCurrent';
}

/** Per-item "Fluid timezone (follow current location)" toggle. Origin is anchored if missing. */
export function withFluidTimezone(
  item: CalendarItem,
  fluid: boolean,
  viewTz: string,
): CalendarItem {
  if (!isRecurringFixedUtcMaster(item)) {
    return item;
  }
  return {
    ...item,
    recurrenceTzMode: fluid ? 'followCurrent' : 'origin',
    originTz: item.originTz ?? viewTz,
  };
}
