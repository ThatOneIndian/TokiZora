import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { isTauriRuntime } from '../bridge';
import { ChipButton, SectionLabel, Toggle } from '../components/SheetKit';
import { useTheme } from '../theme/ThemeContext';
import { ALERT_LEADS, desktopSettingsError, quickAddShortcutLabel } from './settingsText';
import { desktopShell, type DesktopSettings } from './shell';

/** Desktop-only settings. Renders nothing on the web. */
export function DesktopSettingsSection({ visible }: { visible: boolean }): React.ReactElement | null {
  const { tokens, typography } = useTheme();
  const [settings, setSettings] = useState<DesktopSettings | null>(null);
  const [openAtLogin, setOpenAtLogin] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible || !isTauriRuntime()) {
      return;
    }
    setError(null);
    desktopShell.getOpenAtLogin().then(setOpenAtLogin, () => setOpenAtLogin(null));
    desktopShell.getSettings().then(setSettings, () => setSettings(null));
  }, [visible]);

  if (!settings) {
    return null;
  }

  const update = (patch: Partial<DesktopSettings>): void => {
    setError(null);
    desktopShell
      .updateSettings(patch)
      .then(setSettings)
      .catch((err: { kind?: string }) => setError(desktopSettingsError(err.kind)));
  };
  const title = [styles.title, { fontFamily: typography.uiFont, color: tokens.textPrimary }];
  const body = [styles.body, { fontFamily: typography.uiFont, color: tokens.textSecondary }];

  return (
    <View style={styles.section} testID="desktop-settings">
      <SectionLabel>Desktop</SectionLabel>
      <View style={[styles.card, { backgroundColor: tokens.glass, borderColor: tokens.border }]}>
        <View style={styles.row}>
          <View style={styles.text}>
            <Text style={title}>Event alerts</Text>
            <Text style={body}>
              A notification when it’s time to leave or get ready, counting prep and travel time.
              Muted calendars stay quiet.
            </Text>
          </View>
          <Toggle
            testID="toggle-desktop-alerts"
            label="Event alerts"
            value={settings.alertsEnabled}
            onChange={(alertsEnabled) => update({ alertsEnabled })}
          />
        </View>
        {settings.alertsEnabled ? (
          <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel="Alert timing">
            {ALERT_LEADS.map(({ minutes, label }) => (
              <ChipButton
                key={minutes}
                label={label}
                tone="neutral"
                active={settings.alertLeadMin === minutes}
                onPress={() => update({ alertLeadMin: minutes })}
              />
            ))}
          </View>
        ) : null}
        <View style={styles.row}>
          <View style={styles.text}>
            <Text style={title}>
              Quick Add from any app ({quickAddShortcutLabel(navigator.platform)})
            </Text>
            <Text style={body}>Opens a small window over whatever you’re doing.</Text>
          </View>
          <Toggle
            testID="toggle-desktop-shortcut"
            label="Quick Add from any app"
            value={settings.quickAddShortcut}
            onChange={(quickAddShortcut) => update({ quickAddShortcut })}
          />
        </View>
        {openAtLogin !== null ? (
          <View style={styles.row}>
            <View style={styles.text}>
              <Text style={title}>Open at login</Text>
              <Text style={body}>Starts in the menu bar, so alerts work without opening the app.</Text>
            </View>
            <Toggle
              testID="toggle-desktop-login"
              label="Open at login"
              value={openAtLogin}
              onChange={(on) => {
                setError(null);
                desktopShell
                  .setOpenAtLogin(on)
                  .then(setOpenAtLogin)
                  .catch((err: { kind?: string }) => setError(desktopSettingsError(err.kind)));
              }}
            />
          </View>
        ) : null}
        {error ? (
          <Text accessibilityLiveRegion="polite" style={[styles.body, { fontFamily: typography.uiFont, color: tokens.coralText }]}>
            {error}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: 8 },
  card: { borderWidth: 1, borderRadius: 14, padding: 14, gap: 14 },
  row: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 },
  text: { flex: 1, minWidth: 0, gap: 4 },
  title: { fontSize: 14, fontWeight: '600' },
  body: { fontSize: 12.5, lineHeight: 18 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
