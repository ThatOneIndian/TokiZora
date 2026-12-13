import { useEffect, useRef } from 'react';
import { isTauriRuntime } from '../bridge';
import {
  ENGINE_CHANGED_EVENT,
  FILES_OPENED_EVENT,
  MENU_EVENT,
  OPEN_ITEM_EVENT,
  desktopShell,
  editFocusedText,
  subscribe,
  type MenuAction,
  type OpenItemTarget,
  type OpenedFile,
} from './shell';

export interface DesktopShellHandlers {
  actions: Record<MenuAction, () => void>;
  onEngineChanged: () => void;
  onOpenItem: (target: OpenItemTarget) => void;
  /** Calendar files opened from Finder. */
  onFiles: (files: OpenedFile[]) => void;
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
    const collect = (): void => {
      void desktopShell.takeOpenedFiles().then((files) => {
        if (files.length > 0) {
          ref.current.onFiles(files);
        }
      });
    };
    collect(); // One may have started the app.
    const stops = [
      subscribe<unknown>(FILES_OPENED_EVENT, collect),
      subscribe<string>(MENU_EVENT, (action) => runMenuAction(action, ref.current.actions)),
      subscribe<unknown>(ENGINE_CHANGED_EVENT, () => ref.current.onEngineChanged()),
      subscribe<OpenItemTarget>(OPEN_ITEM_EVENT, (target) => ref.current.onOpenItem(target)),
    ];
    return () => stops.forEach((stop) => stop());
  }, []);
}
