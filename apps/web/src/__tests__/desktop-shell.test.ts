import { describe, expect, it, vi } from 'vitest';
import type { ProjectedDay, ProjectedTimedItem } from '../bridge';
import { desktopSettingsError, quickAddShortcutLabel } from '../desktop/settingsText';
import { buildAgenda, panelDate } from '../desktop/panelModel';
import type { MenuAction } from '../desktop/shell';
import { runMenuAction } from '../desktop/useDesktopShell';

function timed(title: string, startMin: number, endMin: number, extra: object = {}, item: object = {}) {
  return {
    occurrenceId: title,
    date: '2026-12-12',
    startMin,
    endMin,
    startLabel: 's',
    endLabel: '11:00',
    busyOnly: false,
    ...extra,
    item: {
      id: title, title, location: '', isCompleted: false,
      buffers: { prepMin: 0, travelMin: 0, recoveryMin: 0 }, ...item,
    },
  } as unknown as ProjectedTimedItem;
}

const day = (timedItems: ProjectedTimedItem[]) =>
  ({ date: '2026-12-12', contextRibbons: [], allDayItems: [], timedItems }) as unknown as ProjectedDay;

describe('desktop panel agenda', () => {
  it('orders the day and marks past, current, next and later events', () => {
    const agenda = buildAgenda(
      day([
        timed('Dinner', 1140, 1200),
        timed('Standup', 510, 540),
        timed('Dentist', 660, 720, {}, { location: ' Main St ', buffers: { prepMin: 0, travelMin: 20, recoveryMin: 0 } }),
        timed('Review', 600, 660),
      ]),
      635,
    );
    expect(agenda.rows.map((r) => [r.title, r.phase])).toEqual([
      ['Standup', 'past'], ['Review', 'now'], ['Dentist', 'next'], ['Dinner', 'later'],
    ]);
    expect(agenda.rows[2].detail).toBe('20m travel · Main St');
    expect(agenda.headline).toBe('Next: Dentist in 25m');
  });

  it('writes the date in full', () => {
    expect(panelDate('2026-12-12')).toBe('Saturday, December 12');
  });

  it('never shows busy-only details, and names quiet days', () => {
    const agenda = buildAgenda(
      day([timed('Secret', 600, 660, { busyOnly: true }, { location: 'Room 9' })]), 500);
    expect(agenda.rows[0]).toMatchObject({ title: 'Busy', detail: '' });
    expect(agenda.headline).toContain('Busy');
    expect(buildAgenda(day([]), 500).headline).toBe('Room to breathe today');
    expect(buildAgenda(day([timed('Done', 540, 600)]), 700).headline).toBe('Nothing else today');
    expect(buildAgenda(day([timed('Review', 600, 660)]), 610).headline).toBe('Now: Review until 11:00');
  });
});

describe('native menu actions', () => {
  it('edits text first for Undo/Redo, otherwise changes the calendar', () => {
    const table = { undo: vi.fn(), redo: vi.fn(), today: vi.fn() } as unknown as Record<MenuAction, () => void>;
    runMenuAction('undo', table, () => true);
    expect(table.undo).not.toHaveBeenCalled();
    runMenuAction('undo', table, () => false);
    expect(table.undo).toHaveBeenCalledTimes(1);
    const editText = vi.fn(() => true);
    runMenuAction('today', table, editText);
    expect(table.today).toHaveBeenCalledTimes(1);
    expect(editText).not.toHaveBeenCalled();
  });

  it('ignores unknown actions', () => {
    expect(() => runMenuAction('toString', {} as Record<MenuAction, () => void>, () => false)).not.toThrow();
  });
});

describe('desktop settings text', () => {
  it('explains failures and names the shortcut per platform', () => {
    expect(desktopSettingsError('shortcutUnavailable')).toContain('Another app');
    expect(desktopSettingsError('notificationFailed')).toContain('notification settings');
    expect(desktopSettingsError(undefined)).toContain('try again');
    expect(quickAddShortcutLabel('MacIntel')).toBe('⌥⌘K');
    expect(quickAddShortcutLabel('Win32')).toBe('Ctrl+Alt+K');
  });
});
