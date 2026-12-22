import { useEffect, useRef } from 'react';
import { tabbableAfter } from '../utils/tabbable';

/**
 * Keys of a small menu under a button: up and down move through it, Escape closes it and returns to
 * the button. `testID` names the menu.
 */
export function useMenuKeys(open: boolean, testID: string, onClose: () => void): void {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open || typeof window === 'undefined' || !window.addEventListener) {
      return undefined;
    }
    const opener = document.activeElement;
    const onKeyDown = (event: KeyboardEvent): void => {
      const menu = document.querySelector(`[data-testid="${testID}"]`);
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close.current();
        if (opener instanceof HTMLElement) opener.focus();
      } else if (menu && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
        event.preventDefault();
        event.stopPropagation();
        tabbableAfter(menu, event.key === 'ArrowUp')?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, testID]);
}
