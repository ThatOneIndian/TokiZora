import type { Page } from '@playwright/test';

/** What the stubbed Mac host answers. Everything else a calendar needs is canned and empty. */
export interface DesktopHostConfig {
  backup?: { folder: string | null; lastCopyMs: number | null; lastError: string | null };
  copies?: Array<{ name: string; date: string; minute: number }>;
  /** What `tokizora_replaced_backup` returns. */
  replaced?: { text: string; createdMs: number | null } | null;
  /** Items the calendar claims to hold (the reminder must still stay away). */
  itemCount?: number;
  /** What the host's saved preferences say; default `yozora`. */
  theme?: 'yozora' | 'asazora';
  /** What the Mac says about its clock and weeks; without it the host takes what the page sends. */
  locale?: { hour12: boolean; weekStart: string };
  /** A database nothing was saved to: first-run setup is offered. */
  newDatabase?: boolean;
  /** Calendars the host lists; `setLayerSubscription` changes them. */
  layers?: Array<Record<string, unknown>>;
  /** Templates the host lists. */
  templates?: Array<Record<string, unknown>>;
  /** The page is the floating Quick Add window, not the main one. */
  panel?: boolean;
  /** The system refuses notifications when alerts are turned on. */
  alertsRefused?: boolean;
}

/**
 * Makes the page believe it runs inside the Mac app: `window.isTauri`, `__TAURI_INTERNALS__.invoke`
 * with canned answers. Calls are recorded in `window.__hostCalls`. Install before `page.goto`.
 */
export async function installDesktopHost(page: Page, config: DesktopHostConfig = {}): Promise<void> {
  await page.addInitScript((cfg) => {
    const w = window as unknown as Record<string, unknown>;
    const calls: Array<{ cmd: string; args: unknown }> = [];
    w.__hostCalls = calls;
    const prefs = { theme: cfg.theme ?? 'yozora', viewTz: 'UTC', secondaryTimeZones: [], viewMode: 'week', quietHoursCollapsed: true, tbdDrawerOpen: false, switches: {} };
    const status = { ...{ folder: null, lastCopyMs: null, lastError: null }, ...(cfg.backup ?? {}) };
    const summary = { createdMs: 1_796_750_400_000, eventCount: 3, taskCount: 0, calendarCount: 1, firstDate: '2026-12-01', lastDate: '2026-12-20' };
    const days = (start: string, end: string) => {
      const out = [];
      for (let d = new Date(`${start}T00:00:00Z`); d <= new Date(`${end}T00:00:00Z`); d = new Date(d.getTime() + 86_400_000)) {
        out.push({
          date: d.toISOString().slice(0, 10), viewTz: 'UTC', contextRibbons: [], allDayItems: [], timedItems: [],
          quietHours: { startMin: 0, endMin: 360, collapsed: true, seamPx: 28, gridStartMin: 360, totalGridPx: 1152, hiddenItemCount: 0, label: '✦ 6 quiet hours' },
        });
      }
      return out;
    };
    const item = (i: number) => ({
      id: `i${i}`, calendarId: 'local', externalId: null, icalUid: null, kind: 'event', title: `Item ${i}`, notes: '', location: '',
      timeMode: { kind: 'unscheduled' }, buffers: { prepMin: 0, travelMin: 0, recoveryMin: 0 }, rrule: null, recurrenceMasterId: null,
      originalStartUtc: null, isCancelled: false, isCompleted: false, checklist: [], colorHex: null, syncState: 'localOnly',
    });
    let enginePrefs: Record<string, unknown> = { syncLocalOnlyItems: false, defaultRecurrenceTzMode: 'origin' };
    const layers = [...(cfg.layers ?? [])];
    let desktopSettings = { alertsEnabled: false, alertLeadMin: 5, quickAddShortcut: true };
    const answers: Record<string, (a: Record<string, unknown>) => unknown> = {
      tokizora_is_new_database: () => cfg.newDatabase ?? false,
      tokizora_sync_device_locale: (a) => cfg.locale ?? a.pageLocale,
      tokizora_get_preferences: () => prefs,
      tokizora_update_preferences: (a) => ({ ...prefs, ...(a.patch as object) }),
      tokizora_project_range: (a) => ({ startDate: a.startDate, endDate: a.endDate, viewTz: 'UTC', days: days(a.startDate as string, a.endDate as string), contextRibbons: [] }),
      tokizora_project_day: (a) => days(a.dateStr as string, a.dateStr as string)[0],
      tokizora_list_unscheduled: () => [],
      tokizora_list_items: () => Array.from({ length: cfg.itemCount ?? 3 }, (_, i) => item(i)),
      tokizora_can_undo: () => false,
      tokizora_can_redo: () => false,
      tokizora_pending_sync_count: () => 0,
      tokizora_next_sync_deadline_ms: () => null,
      tokizora_list_layers: () => structuredClone(layers),
      tokizora_get_engine_preferences: () => enginePrefs,
      tokizora_apply_command: (a) => {
        const command = a.command as { kind: string; preferences: Record<string, unknown>; layerId: string; subscription: Record<string, unknown> };
        if (command.kind === 'setPreferences') enginePrefs = command.preferences;
        if (command.kind === 'setLayerSubscription') {
          // Like the host's JSON: a null leaves nothing behind.
          const kept = Object.fromEntries(Object.entries(command.subscription).filter(([, v]) => v !== null));
          const at = layers.findIndex((l) => l.id === command.layerId);
          layers[at] = { ...layers[at], subscription: kept };
        }
        return { changed: true, undoLabel: 'Change preferences', affectedIds: [] };
      },
      tokizora_reset_engine: () => [],
      tokizora_export_snapshot_json: () => JSON.stringify({ version: 1, items: [], preferences: enginePrefs }),
      tokizora_load_snapshot: () => null,
      tokizora_get_travel_state: () => ({ settings: { enabled: false, defaultMode: 'driving', homeAddress: null, workAddress: null }, plans: {} }),
      tokizora_panel_mode: () => 'quickAdd',
      tokizora_take_opened_files: () => [],
      tokizora_get_desktop_settings: () => desktopSettings,
      tokizora_update_desktop_settings: (a) => {
        const patch = a.patch as Partial<typeof desktopSettings>;
        if (patch.alertsEnabled && cfg.alertsRefused) throw { kind: 'notificationFailed', message: 'blocked' };
        desktopSettings = { ...desktopSettings, ...patch };
        return desktopSettings;
      },
      tokizora_get_open_at_login: () => null,
      tokizora_backup_status: () => status,
      tokizora_backup_now: () => status,
      tokizora_backup_choose_folder: () => null,
      tokizora_backup_stop_folder: () => ({ ...status, folder: null, lastError: null }),
      tokizora_backup_list: () => cfg.copies ?? [],
      tokizora_backup_read: (a) => `copy:${a.name}`,
      tokizora_replaced_backup: () => cfg.replaced ?? null,
      tokizora_restore_backup: () => ({ summary, replaced: null }),
      tokizora_dispatch_json: (a) => {
        const request = JSON.parse(a.requestJson as string);
        if (request.method === 'projectMonth') {
          // Whole weeks, Monday first, like the host would answer for a Monday device.
          const first = new Date(`${request.month}-01T00:00:00Z`);
          const start = new Date(first.getTime() - ((first.getUTCDay() + 6) % 7) * 86_400_000);
          const end = new Date(start.getTime() + 34 * 86_400_000);
          const iso = (d: Date) => d.toISOString().slice(0, 10);
          return JSON.stringify({ startDate: iso(start), endDate: iso(end), viewTz: 'UTC', days: days(iso(start), iso(end)), contextRibbons: [] });
        }
        if (request.method === 'listHolidayCalendars') {
          const on = (enginePrefs.holidays as string[] | undefined) ?? [];
          return JSON.stringify(
            [['jp', 'Japan'], ['us', 'United States']].map(([country, name]) => ({
              country, calendarId: `holidays:${country}`, name: `Holidays · ${name}`, colorHex: '#E684A7', isOn: on.includes(country),
            })),
          );
        }
        if (request.method === 'listTemplates') return JSON.stringify(cfg.templates ?? []);
        if (['countdowns', 'listCities', 'sky', 'skyLight', 'listTrash', 'listUnreadable'].includes(request.method)) return '[]';
        return JSON.stringify(request.method === 'inspectBackup' ? summary : {});
      },
      'plugin:event|listen': () => 1,
      'plugin:event|unlisten': () => null,
    };
    w.isTauri = true;
    w.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: cfg.panel ? 'panel' : 'main' }, currentWebview: { label: cfg.panel ? 'panel' : 'main', windowLabel: cfg.panel ? 'panel' : 'main' } },
      transformCallback: () => 1,
      unregisterCallback: () => undefined,
      convertFileSrc: (p: string) => p,
      invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
        calls.push({ cmd, args });
        const answer = answers[cmd];
        if (!answer) throw { kind: 'invalidArgument', message: `stub host: no answer for ${cmd}` };
        return answer(args);
      },
    };
  }, config);
}

export function hostCalls(page: Page): Promise<Array<{ cmd: string; args: Record<string, unknown> }>> {
  return page.evaluate(() => (window as unknown as { __hostCalls: never[] }).__hostCalls);
}
