import { useEffect } from 'react';

export interface KeyboardShortcutHandlers {
  onToggleQuickAdd: () => void;
  /** The `/` key; ⌘F stays with the browser's own find. */
  onSearch: () => void;
  onUndo: () => void;
  onRedo: () => void;
  /** Optional: modals close themselves via the modal-layer stack, so most callers omit this. */
  onEscape?: () => void;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') {
    return false;
  }
  const el = target as {
    tagName?: string;
    isContentEditable?: boolean;
  };
  if (el.isContentEditable) {
    return true;
  }
  const tag = (el.tagName ?? '').toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

export function useKeyboardShortcuts(handlers: KeyboardShortcutHandlers): void {
  const { onToggleQuickAdd, onSearch, onUndo, onRedo, onEscape } = handlers;

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent): void => {
      const mod = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();

      if (mod && key === 'k') {
        event.preventDefault();
        onToggleQuickAdd();
        return;
      }

      if (event.key === 'Escape') {
        onEscape?.();
        return;
      }

      if (isEditableTarget(event.target)) {
        return;
      }

      if (!mod && !event.altKey && key === '/') {
        event.preventDefault();
        onSearch();
        return;
      }

      if (mod && key === 'z') {
        event.preventDefault();
        if (event.shiftKey) {
          onRedo();
        } else {
          onUndo();
        }
        return;
      }

      if (mod && key === 'y') {
        event.preventDefault();
        onRedo();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [onToggleQuickAdd, onSearch, onUndo, onRedo, onEscape]);
}
