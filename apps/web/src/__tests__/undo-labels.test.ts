import { describe, expect, it } from 'vitest';
import { friendlyUndoLabel } from '../utils/layers';

describe('friendlyUndoLabel', () => {
  const layers = [
    { id: 'tokizora-local', name: 'tokizora-local', sharing: null },
    { id: 'japan', name: 'Japan Trip', sharing: null },
    { id: 'work-ics', name: 'work-ics', sharing: null },
  ];

  it('replaces the raw default-layer id with "Personal"', () => {
    expect(friendlyUndoLabel('Update calendar "tokizora-local" display', layers)).toBe(
      'Update calendar "Personal" display',
    );
  });

  it('title-cases other implicit ids and leaves named layers alone', () => {
    expect(friendlyUndoLabel('Delete calendar "work-ics"', layers)).toBe('Delete calendar "Work ics"');
    expect(friendlyUndoLabel('Create calendar "Japan Trip"', layers)).toBe('Create calendar "Japan Trip"');
  });

  it('does not touch unquoted text', () => {
    expect(friendlyUndoLabel('Shift 2 items by +15m', layers)).toBe('Shift 2 items by +15m');
  });
});
