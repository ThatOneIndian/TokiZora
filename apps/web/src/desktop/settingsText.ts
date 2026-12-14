export const ALERT_LEADS: readonly { minutes: number; label: string }[] = [
  { minutes: 0, label: 'On time' },
  { minutes: 5, label: '5 min early' },
  { minutes: 10, label: '10 min early' },
  { minutes: 15, label: '15 min early' },
];

/** Notice for one event. Missing: the app's setting. The phone apps offer the same choices. */
export const ITEM_ALERTS: readonly { minutes: number | undefined; label: string }[] = [
  { minutes: undefined, label: 'As in Settings' },
  { minutes: -1, label: 'None' },
  { minutes: 0, label: 'On time' },
  { minutes: 5, label: '5 min early' },
  { minutes: 15, label: '15 min early' },
  { minutes: 30, label: '30 min early' },
  { minutes: 60, label: '1 hour early' },
  { minutes: 120, label: '2 hours early' },
  { minutes: 1440, label: '1 day early' },
  { minutes: 2880, label: '2 days early' },
  { minutes: 10080, label: '1 week early' },
];

/**
 * The choices for an item or a calendar, with the current value added when it is not one of them.
 * `fallback` replaces the wording of the first one ("As in Work: 30 min before").
 */
export function itemAlertChoices(current: number | undefined, fallback?: string): typeof ITEM_ALERTS {
  const all = fallback ? ITEM_ALERTS.map((a) => (a.minutes === undefined ? { ...a, label: fallback } : a)) : ITEM_ALERTS;
  return all.some((a) => a.minutes === current) ? all : [...all, { minutes: current, label: 'Custom' }];
}

/** How early, in words that follow "As in Work:". */
export function leadPhrase(minutes: number): string {
  if (minutes < 0) {
    return 'no alert';
  }
  if (minutes === 0) {
    return 'on time';
  }
  const unit = (size: number, name: string): string => {
    const n = minutes / size;
    return `${n} ${name}${n === 1 ? '' : 's'} before`;
  };
  if (minutes % 10080 === 0) {
    return unit(10080, 'week');
  }
  if (minutes % 1440 === 0) {
    return unit(1440, 'day');
  }
  if (minutes % 60 === 0) {
    return unit(60, 'hour');
  }
  return `${minutes} min before`;
}

/** What the first choice says: the calendar's own value when it has one, else the app's setting. */
export function fallbackAlertLabel(calendar: { name: string; alertLeadMin?: number | null } | undefined, settingMin: number): string {
  return calendar?.alertLeadMin != null
    ? `As in ${calendar.name}: ${leadPhrase(calendar.alertLeadMin)}`
    : `As in Settings: ${leadPhrase(settingMin)}`;
}

export function quickAddShortcutLabel(platform: string): string {
  return /mac/i.test(platform) ? '⌥⌘K' : 'Ctrl+Alt+K';
}

export function desktopSettingsError(kind: string | undefined): string {
  if (kind === 'shortcutUnavailable') {
    return 'Another app is already using this shortcut.';
  }
  if (kind === 'notificationFailed') {
    return 'Notifications are blocked. Allow Tokizora in your system’s notification settings.';
  }
  if (kind === 'loginItemFailed') {
    return 'macOS didn’t allow it. Check Login Items in System Settings.';
  }
  return 'That setting could not be saved. Please try again.';
}
