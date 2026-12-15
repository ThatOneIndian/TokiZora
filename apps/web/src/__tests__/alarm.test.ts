import { afterEach, describe, expect, it } from 'vitest';
import { WasmCoreTransport, createMemoryStorage, type CalendarItem, type UpcomingAlert } from '../bridge';
import { RING_LIMIT_MS, SNOOZE_MS, alarmToRing, dismissAlarm, keepStarted, newAlarmMemory, snoozeAlarm } from '../utils/alarm';
import { MONDAY_24H } from './fixtures/locale';
import { wasmBytes } from './fixtures/wasm';

const MIN = 60_000;
const alert = (key: string, fireAtMs: number, startMs: number, isUrgent = true): UpcomingAlert => ({
  key, occurrenceId: key, title: key, location: '', startsAt: '10:00', isUrgent, isFloating: false, fireAtMs, startMs,
});

describe('alarmToRing', () => {
  const a = alert('a', 100 * MIN, 110 * MIN);

  it('rings only urgent alerts, from their moment until 5 minutes past the start', () => {
    const m = newAlarmMemory();
    expect(alarmToRing([a], m, 99 * MIN)).toBeNull();
    expect(alarmToRing([a], m, 105 * MIN)?.key).toBe('a');
    expect(alarmToRing([a], m, 110 * MIN)?.key).toBe('a');
    expect(alarmToRing([a], m, 115 * MIN)).toBeNull();
    expect(alarmToRing([alert('b', 100 * MIN, 110 * MIN, false)], m, 105 * MIN)).toBeNull();
  });

  it('rings after a snooze that lasts past the start, though the core no longer names it', () => {
    const m = newAlarmMemory();
    snoozeAlarm(m, 'a', 108 * MIN);
    const kept = keepStarted([a], [], m, 112 * MIN);
    expect(alarmToRing(kept, m, 112 * MIN)).toBeNull();
    expect(alarmToRing(kept, m, 113 * MIN)?.key).toBe('a');
    expect(keepStarted([a], [], m, 118 * MIN)).toEqual([]);
    expect(keepStarted([a], [], m, 109 * MIN)).toEqual([]); // deleted or moved before it began
  });

  it('stops for good when dismissed', () => {
    const m = newAlarmMemory();
    dismissAlarm(m, 'a');
    expect(alarmToRing([a], m, 105 * MIN)).toBeNull();
  });

  it('is quiet for 5 minutes after a snooze, then rings again', () => {
    const m = newAlarmMemory();
    const b = alert('a', 100 * MIN, 200 * MIN);
    snoozeAlarm(m, 'a', 101 * MIN);
    expect(alarmToRing([b], m, 101 * MIN + SNOOZE_MS - 1)).toBeNull();
    expect(alarmToRing([b], m, 101 * MIN + SNOOZE_MS)?.key).toBe('a');
  });

  it('rings at most 5 minutes by itself', () => {
    const m = newAlarmMemory();
    const b = alert('a', 100 * MIN, 200 * MIN);
    m.rangSince.set('a', 101 * MIN);
    expect(alarmToRing([b], m, 101 * MIN + RING_LIMIT_MS - 1)?.key).toBe('a');
    expect(alarmToRing([b], m, 101 * MIN + RING_LIMIT_MS)).toBeNull();
  });
});

describe('upcomingAlerts', () => {
  const open: WasmCoreTransport[] = [];
  afterEach(() => open.splice(0).forEach((t) => t.dispose()));

  it('carries isUrgent from the item, and fires 5 minutes early by default', async () => {
    const item = {
      id: 'wake', calendarId: 'local', kind: 'event', title: 'Wake', notes: '', location: 'Home',
      timeMode: { kind: 'fixedUtc', startUtc: '2026-12-08T17:30:00Z', endUtc: '2026-12-08T18:00:00Z' },
      buffers: { prepMin: 0, travelMin: 0, recoveryMin: 0 }, isCancelled: false, isCompleted: false, checklist: [],
      syncState: 'localOnly', isUrgent: true,
    } as CalendarItem;
    const transport = await WasmCoreTransport.create({
      wasmBytes, storage: createMemoryStorage(), readLocale: MONDAY_24H, seedItems: [item],
    });
    open.push(transport);
    const alerts = transport.ask(
      { method: 'upcomingAlerts', viewTz: 'UTC', leadMin: 5, days: 2 },
      Date.parse('2026-12-08T17:00:00Z'),
    );
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ isUrgent: true, location: 'Home', fireAtMs: Date.parse('2026-12-08T17:25:00Z') });
  });
});
