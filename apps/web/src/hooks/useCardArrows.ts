import { useEffect } from 'react';
import { cardDaysOnPage, cardToward, isArrowKey } from '../utils/cardArrows';
import { layerCount } from '../utils/modalStack';

/** Arrow keys go from event to event; with nothing focused, left and right step into the calendar. */
export function useCardArrows(todayDateStr: string): void {
  useEffect(() => {
    if (typeof window === 'undefined' || !window.addEventListener) {
      return undefined;
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      const { key } = event;
      if (!isArrowKey(key) || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || layerCount() > 0) {
        return;
      }
      const focused = document.activeElement;
      const from = focused instanceof HTMLElement && focused.matches('[data-event-card]') ? focused : null;
      if (!from && focused && focused !== document.body) {
        return;
      }
      const target = cardToward(cardDaysOnPage(), from, key, todayDateStr);
      if (from || target) {
        event.preventDefault();
      }
      target?.focus();
      target?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [todayDateStr]);
}
