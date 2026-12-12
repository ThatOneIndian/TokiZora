export const ALERT_LEADS: readonly { minutes: number; label: string }[] = [
  { minutes: 0, label: 'On time' },
  { minutes: 5, label: '5 min early' },
  { minutes: 10, label: '10 min early' },
  { minutes: 15, label: '15 min early' },
];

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
  return 'That setting could not be saved. Please try again.';
}
