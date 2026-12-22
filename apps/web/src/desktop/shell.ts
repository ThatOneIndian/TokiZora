import { invoke } from '@tauri-apps/api/core';
import { emitTo, listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { isTauriRuntime, type IcsExport } from '../bridge';

/** Mirrors `apps/desktop/src-tauri/src/shell.rs` and `settings.rs`. */
export const MENU_EVENT = 'tokizora://menu';
export const PANEL_SHOWN_EVENT = 'tokizora://panel-shown';
export const OPEN_ITEM_EVENT = 'tokizora://open-item';
/** Calendar files were opened from Finder; collect them with `takeOpenedFiles`. */
export const FILES_OPENED_EVENT = 'tokizora://files-opened';
/** The browser answered a sign-in started with `openSignIn`; carries the link it opened the app with. */
export const SIGN_IN_EVENT = 'tokizora://sign-in';
/** Panel → main: the engine changed outside the main window, refresh. */
export const ENGINE_CHANGED_EVENT = 'tokizora://engine-changed';

export type MenuAction =
  | 'settings'
  | 'quickAdd'
  | 'search'
  | 'findTime'
  | 'importIcs'
  | 'exportIcs'
  | 'calendars'
  | 'undo'
  | 'redo'
  | 'viewDay'
  | 'viewWeek'
  | 'viewMonth'
  | 'viewYear'
  | 'today'
  | 'toggleDrawer'
  | 'toggleTheme';

export type PanelMode = 'agenda' | 'quickAdd';

export interface OpenItemTarget {
  itemId: string | null;
  date: string;
}

export interface OpenedFile {
  name: string;
  size: number;
  /** Missing when the file is too large or could not be read. */
  text: string | null;
}

export interface DesktopSettings {
  alertsEnabled: boolean;
  alertLeadMin: number;
  quickAddShortcut: boolean;
}

/** The Mac's backup copies (see `backup.rs`). */
export interface BackupStatus {
  /** The folder the user chose for a second copy, as a full path. */
  folder: string | null;
  lastCopyMs: number | null;
  /** Why the chosen folder could not be written, in words for the user. */
  lastError: string | null;
}

/** A daily copy in `backups/`; date and minute are as in its name (the view zone when it was made). */
export interface BackupCopy {
  name: string;
  date: string;
  minute: number;
}

/** Which surface this page renders: the floating panel is its own desktop window. */
export function isPanelWindow(): boolean {
  if (!isTauriRuntime()) {
    return false;
  }
  try {
    return getCurrentWindow().label === 'panel';
  } catch {
    return false;
  }
}

/** Rejects with the raw `{ kind, message }`: shell errors have kinds the engine does not know. */
const call = <T>(cmd: string, args?: Record<string, unknown>): Promise<T> => invoke<T>(cmd, args);

export const desktopShell = {
  panelMode: () => call<PanelMode>('tokizora_panel_mode'),
  dismissPanel: () => call<void>('tokizora_dismiss_panel'),
  openMain: (target: OpenItemTarget | null) => call<void>('tokizora_open_main', { target }),
  getSettings: () => call<DesktopSettings>('tokizora_get_desktop_settings'),
  updateSettings: (patch: Partial<DesktopSettings>) =>
    call<DesktopSettings>('tokizora_update_desktop_settings', { patch }),
  /** Null where macOS cannot do it. */
  getOpenAtLogin: () => call<boolean | null>('tokizora_get_open_at_login'),
  setOpenAtLogin: (on: boolean) => call<boolean | null>('tokizora_set_open_at_login', { on }),
  /** Writes an `.ics`, `.txt` or `.md` file to the Downloads folder; resolves with the name it got. */
  saveIcs: ({ fileName, text }: Pick<IcsExport, 'fileName' | 'text'>) => call<string>('tokizora_save_ics', { fileName, text }),
  /** Opens the account server's sign-in page in the browser; the host refuses any other address. */
  openSignIn: (url: string) => call<void>('tokizora_open_sign_in', { url }),
  backupStatus: () => call<BackupStatus>('tokizora_backup_status'),
  /** A copy in `backups/` and in the chosen folder. */
  backupNow: () => call<BackupStatus>('tokizora_backup_now'),
  /** Opens the system's folder window; null when cancelled. Makes a copy there at once. */
  chooseBackupFolder: () => call<BackupStatus | null>('tokizora_backup_choose_folder'),
  stopBackupFolder: () => call<BackupStatus>('tokizora_backup_stop_folder'),
  listBackups: () => call<BackupCopy[]>('tokizora_backup_list'),
  /** One daily copy by name; the host never takes a path from the page. */
  readBackup: (name: string) => call<string>('tokizora_backup_read', { name }),
  /** True for a database nothing was ever saved to: the only time first-run setup shows. */
  isNewDatabase: () => call<boolean>('tokizora_is_new_database'),
  takeOpenedFiles: () => call<OpenedFile[]>('tokizora_take_opened_files'),
  notifyEngineChanged: () => emitTo('main', ENGINE_CHANGED_EVENT),
};

/** Subscribes for an effect's lifetime, also when cleanup runs before `listen` resolves. */
export function subscribe<T>(event: string, handler: (payload: T) => void): () => void {
  let stopped = false;
  let stop: (() => void) | null = null;
  void listen<T>(event, (e) => {
    if (!stopped) {
      handler(e.payload);
    }
  }).then((unlisten) => {
    if (stopped) {
      unlisten();
    } else {
      stop = unlisten;
    }
  });
  return () => {
    stopped = true;
    stop?.();
  };
}

/** Undo/redo typing when a text field has focus. Returns false when the calendar should handle it. */
export function editFocusedText(action: 'undo' | 'redo'): boolean {
  const el = document.activeElement as HTMLElement | null;
  if (!el || !(el.isContentEditable || /^(INPUT|TEXTAREA)$/.test(el.tagName))) {
    return false;
  }
  document.execCommand(action);
  return true;
}
