import type { CalendarItem } from '../bridge';
import type { UseTokizoraEngineResult } from '../hooks/useTokizoraEngine';
import { createItemId } from './dates';
import { dayMonth } from './doneNote';

/** Puts a copy of `item` on `date` (at `startMin` when given, else at its own time), with an undo note. */
export async function duplicateToDay(
  engine: Pick<UseTokizoraEngineResult, 'ask' | 'run' | 'preferences'>,
  item: CalendarItem,
  date: string,
  startMin: number | null,
): Promise<boolean> {
  const copy = await engine.ask({
    method: 'duplicateTo',
    item,
    newId: createItemId('item'),
    date,
    startMin,
    viewTz: engine.preferences.viewTz,
  });
  if (!copy) {
    return false;
  }
  return (await engine.run({ kind: 'createItem', item: copy }, `Duplicated to ${dayMonth(date)}`)) !== null;
}
