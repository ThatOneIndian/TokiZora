import { useEffect, useRef } from 'react';
import type { CalendarItem } from '../bridge';
import { useEngine } from '../hooks/engineContext';
import { layerCount } from '../utils/modalStack';
import { itemOfCard, pasteSpotOf, type PasteSpot } from '../utils/copyPaste';
import { duplicateToDay } from '../utils/duplicateTo';
import { shownTitle } from '../utils/shownTitle';

function isTyping(target: EventTarget | null): boolean {
  const el = target as { tagName?: string; isContentEditable?: boolean } | null;
  return !!el && (el.isContentEditable === true || ['INPUT', 'TEXTAREA', 'SELECT'].includes((el.tagName ?? '').toUpperCase()));
}

/**
 * Cmd/Ctrl C on a focused card keeps its item in memory (the system clipboard is untouched); Cmd/Ctrl V
 * puts a copy on the focused day or slot, else the one last pressed, else the day shown.
 */
export function CopyPaste(): null {
  const engine = useEngine();
  const latest = useRef(engine);
  latest.current = engine;
  const copied = useRef<CalendarItem | null>(null);
  const lastPressed = useRef<PasteSpot | null>(null);

  useEffect(() => {
    const press = (event: Event): void => {
      lastPressed.current = pasteSpotOf(event.target as Element | null) ?? lastPressed.current;
    };
    const keydown = (event: KeyboardEvent): void => {
      const key = event.key.toLowerCase();
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || (key !== 'c' && key !== 'v')) {
        return;
      }
      if (isTyping(event.target) || window.getSelection()?.toString() || layerCount() > 0) {
        return;
      }
      const now = latest.current;
      if (key === 'c') {
        const id = document.activeElement?.closest<HTMLElement>('[data-event-card]')?.dataset.eventCard;
        const item = id ? itemOfCard(now.projectedRange, id) : null;
        if (item) {
          event.preventDefault();
          copied.current = item;
          now.showInfo('Copied', shownTitle(item));
        }
        return;
      }
      if (copied.current) {
        event.preventDefault();
        const spot = pasteSpotOf(document.activeElement) ?? lastPressed.current ?? { date: now.anchorDate, startMin: null };
        void duplicateToDay(now, copied.current, spot.date, spot.startMin);
      }
    };
    document.addEventListener('pointerdown', press, true);
    document.addEventListener('focusin', press, true);
    window.addEventListener('keydown', keydown);
    return () => {
      document.removeEventListener('pointerdown', press, true);
      document.removeEventListener('focusin', press, true);
      window.removeEventListener('keydown', keydown);
    };
  }, []);
  return null;
}
