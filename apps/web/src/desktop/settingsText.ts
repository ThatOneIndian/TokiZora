export const ALERT_LEADS: readonly { minutes: number; label: string }[] = [
  { minutes: 0, label: 'On time' },
  { minutes: 5, label: '5 min early' },
  { minutes: 10, label: '10 min early' },
  { minutes: 15, label: '15 min early' },
];

/** Notice for one event. Missing: the app's setting. The phone apps offer the same choices. */
export const ITEM_ALERTS: readonly { minutes: number | undefined; label: string }[] = [
  { minutes: undefined, label: 'Automatic' },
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

/** The choices for an item, with its own value added when it is not one of them. */
export function itemAlertChoices(current: number | undefined): typeof ITEM_ALERTS {
  return ITEM_ALERTS.some((a) => a.minutes === current)
    ? ITEM_ALERTS
    : [...ITEM_ALERTS, { minutes: current, label: 'Custom' }];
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
