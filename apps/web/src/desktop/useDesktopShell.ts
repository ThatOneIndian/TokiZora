import { useEffect, useRef } from 'react';
import { isTauriRuntime } from '../bridge';
import {
  ENGINE_CHANGED_EVENT,
  MENU_EVENT,
  OPEN_ITEM_EVENT,
  editFocusedText,
  subscribe,
  type MenuAction,
  type OpenItemTarget,
} from './shell';

export interface DesktopShellHandlers {
  actions: Record<MenuAction, () => void>;
  onEngineChanged: () => void;
  onOpenItem: (target: OpenItemTarget) => void;
}

/** Runs a native menu item; Undo/Redo edit text first when a field has focus. */
export function runMenuAction(
  action: string,
  actions: Record<MenuAction, () => void>,
  editText: (action: 'undo' | 'redo') => boolean = editFocusedText,
): void {
  if (!Object.prototype.hasOwnProperty.call(actions, action)) {
    return;
  }
  if ((action === 'undo' || action === 'redo') && editText(action)) {
    return;
  }
  actions[action as MenuAction]();
}

/** Connects the native menu bar, tray and panel to the main window. Does nothing on the web. */
export function useDesktopShell(handlers: DesktopShellHandlers): void {
  const ref = useRef(handlers);
  ref.current = handlers;

  useEffect(() => {
    if (!isTauriRuntime()) {
      return;
    }
    const stops = [
      subscribe<string>(MENU_EVENT, (action) => runMenuAction(action, ref.current.actions)),
      subscribe<unknown>(ENGINE_CHANGED_EVENT, () => ref.current.onEngineChanged()),
      subscribe<OpenItemTarget>(OPEN_ITEM_EVENT, (target) => ref.current.onOpenItem(target)),
    ];
    return () => stops.forEach((stop) => stop());
  }, []);
}
