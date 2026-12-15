import { afterEach, describe, expect, it } from 'vitest';
import { WasmCoreTransport, createMemoryStorage, type DayNote } from '../bridge';
import { noteEdit, noteWords, spokenDay } from '../utils/dayNotes';
import { MONDAY_24H } from './fixtures/locale';
import { wasmBytes } from './fixtures/wasm';

const open: WasmCoreTransport[] = [];
afterEach(() => open.splice(0).forEach((t) => t.dispose()));

async function start() {
  const transport = await WasmCoreTransport.create({ wasmBytes, storage: createMemoryStorage(), seedItems: [], readLocale: MONDAY_24H });
  open.push(transport);
  return transport;
}

describe('day notes', () => {
  it('words a day and a count the way a screen reader says them', () => {
    expect(spokenDay('2026-12-08')).toBe('Tuesday 8 December');
    expect([0, 1, 3].map(noteWords)).toEqual(['', '1 note', '3 notes']);
  });

  it('adds, changes and removes a note, each as one undo step, and the day and month show it', async () => {
    const transport = await start();
    const notes = (date = '2026-12-08'): DayNote[] => transport.projectDay(date, 'UTC').dayNotes ?? [];
    const run = (edit: ReturnType<typeof noteEdit>) => transport.applyCommand(edit!.command);

    run(noteEdit(null, '2026-12-08', '  car battery replaced ', () => 'n1'));
    expect(notes()).toEqual([{ id: 'n1', date: '2026-12-08', text: 'car battery replaced' }]);
    const month = transport.projectMonth('2026-12', 'UTC');
    expect(month.days.find((d) => d.date === '2026-12-08')?.dayNotes).toHaveLength(1);

    run(noteEdit(notes()[0], '2026-12-08', 'car battery replaced at the garage', () => 'x'));
    expect(notes()[0].text).toBe('car battery replaced at the garage');
    transport.undo();
    expect(notes()[0].text).toBe('car battery replaced');

    run(noteEdit(notes()[0], '2026-12-08', '   ', () => 'x'));
    expect(notes()).toEqual([]);
    transport.undo();
    expect(notes()).toHaveLength(1);
  });

  it('does nothing for an empty new note or an unchanged one', () => {
    const note = { id: 'n', date: '2026-12-08', text: 'cold' };
    expect(noteEdit(null, note.date, ' ', () => 'x')).toBeNull();
    expect(noteEdit(note, note.date, ' cold ', () => 'x')).toBeNull();
  });
});
