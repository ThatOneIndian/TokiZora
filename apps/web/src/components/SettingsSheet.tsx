import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { isTauriRuntime } from '../bridge';
import type { EnginePreferences, RecurrenceTzMode, ThemeChoice, WeekStart } from '../bridge';
import type { BackupController, TravelController } from '../hooks/useTokizoraEngine';
import { DEMO_PROVIDER_LINE, TRAVEL_MODES } from '../travel';
import { TravelAddressField } from './TravelAddressField';
import { DesktopSettingsSection } from '../desktop/DesktopSettingsSection';
import { BackupSection } from './BackupSection';
import { TemplatesSection } from './TemplatesSection';
import { DamagedSection } from './DamagedSection';
import { ShortcutsSection } from './ShortcutsSection';
import { TrashSection } from './TrashSection';
import { useTheme } from '../theme/ThemeContext';
import { ChipButton, SectionLabel, Sheet, Toggle } from './SheetKit';
import { SkySection } from './SkySection';
import { ViewSwitchRow } from './ViewSwitchRow';

export interface SettingsSheetProps {
  visible: boolean;
  enginePreferences: EnginePreferences;
  /** What this device says, for "As on this device". */
  deviceWeekStart?: WeekStart;
  pendingSyncCount: number;
  viewTz: string;
  theme: ThemeChoice;
  /** Personal auto-travel settings; omitted in tests that do not exercise travel. */
  travel?: Pick<TravelController, 'settings' | 'setSettings'>;
  /** Backup and restore; omitted in tests that do not exercise them. */
  backup?: BackupController;
  onSetEnginePreferences: (patch: Partial<EnginePreferences>) => void;
  onSetTheme: (theme: ThemeChoice) => void;
  onClose: () => void;
}

export const THEMES: { value: ThemeChoice; label: string }[] = [
  { value: 'yozora', label: 'Yozora · night' },
  { value: 'asazora', label: 'Asazora · day' },
  { value: 'dynamic', label: 'Dynamic sky' },
];

export const WEEK_STARTS: { value: WeekStart | null; label: string }[] = [
  { value: null, label: 'As on this device' },
  { value: 'sunday', label: 'Sunday' },
  { value: 'monday', label: 'Monday' },
  { value: 'saturday', label: 'Saturday' },
];

export const WEEK_START_NAMES: Record<WeekStart, string> = { sunday: 'Sunday', monday: 'Monday', saturday: 'Saturday' };

const MODES: { mode: RecurrenceTzMode; label: string; hint: string }[] = [
  {
    mode: 'origin',
    label: 'Origin timezone',
    hint: 'Weekly 09:00 in Tokyo stays 09:00 Tokyo, wherever you view it from. This is the default.',
  },
  {
    mode: 'followCurrent',
    label: 'Current location',
    hint: 'Repeating events slide with the timezone you are viewing (fluid), so 09:00 stays 09:00 where you are.',
  },
];

export function SettingsSheet({
  visible,
  enginePreferences,
  deviceWeekStart = 'monday',
  pendingSyncCount,
  viewTz,
  theme,
  travel,
  backup,
  onSetEnginePreferences,
  onSetTheme,
  onClose,
}: SettingsSheetProps): React.ReactElement {
  const { tokens, typography } = useTheme();
  const body = [
    styles.body,
    { fontFamily: typography.uiFont, color: tokens.textSecondary },
  ];

  return (
    <Sheet
      visible={visible}
      title="Settings"
      subtitle="Your defaults. Every change can be undone."
      onClose={onClose}
      testID="settings-sheet"
    >
      <View style={styles.section}>
        <SectionLabel>Sync</SectionLabel>
        <View
          style={[
            styles.card,
            { backgroundColor: tokens.glass, borderColor: tokens.border },
          ]}
        >
          <View style={styles.row}>
            <View style={styles.rowText}>
              <Text
                style={[
                  styles.rowTitle,
                  { fontFamily: typography.uiFont, color: tokens.textPrimary },
                ]}
              >
                Sync local-only items
              </Text>
              <Text style={body}>
                Local-only items stay on this device unless you turn this on.
                Hoshizora sync is coming soon, so today nothing leaves your
                device either way.
              </Text>
            </View>
            <Toggle
              testID="toggle-sync-local-only"
              label="Sync local-only items"
              value={enginePreferences.syncLocalOnlyItems}
              onChange={(next) =>
                onSetEnginePreferences({ syncLocalOnlyItems: next })
              }
            />
          </View>
          <Text
            style={[
              styles.meta,
              typography.tabularNumsStyle,
              { fontFamily: typography.uiFont, color: tokens.textTertiary },
            ]}
          >
            {pendingSyncCount === 0
              ? 'Nothing waiting to sync'
              : `${pendingSyncCount} waiting in the 5 s undo window`}
          </Text>
        </View>
      </View>

      <View style={styles.section}>
        <SectionLabel>New repeating events follow</SectionLabel>
        <View
          style={[
            styles.card,
            { backgroundColor: tokens.glass, borderColor: tokens.border },
          ]}
        >
          <View
            style={styles.chipRow}
            accessibilityRole="radiogroup"
            accessibilityLabel="New repeating events follow"
          >
            {MODES.map((m) => (
              <ChipButton
                key={m.mode}
                testID={`recurrence-mode-${m.mode}`}
                label={m.label}
                active={enginePreferences.defaultRecurrenceTzMode === m.mode}
                tone={
                  enginePreferences.defaultRecurrenceTzMode !== m.mode
                    ? 'neutral'
                    : m.mode === 'followCurrent'
                      ? 'teal'
                      : 'gold'
                }
                accessibilityLabel={`New repeating events follow ${m.label}`}
                onPress={() =>
                  onSetEnginePreferences({ defaultRecurrenceTzMode: m.mode })
                }
              />
            ))}
          </View>
          <Text style={body}>
            {
              MODES.find(
                (m) => m.mode === enginePreferences.defaultRecurrenceTzMode,
              )?.hint
            }
          </Text>
          <Text
            style={[
              styles.meta,
              { fontFamily: typography.uiFont, color: tokens.textTertiary },
            ]}
          >
            Applies to new repeating events only. Existing series keep their
            setting; change one in its inspector. Viewing in {viewTz}.
          </Text>
        </View>
      </View>

      <View style={styles.section}>
        <SectionLabel>Week starts on</SectionLabel>
        <View
          style={[
            styles.card,
            { backgroundColor: tokens.glass, borderColor: tokens.border },
          ]}
        >
          <View
            style={styles.chipRow}
            accessibilityRole="radiogroup"
            accessibilityLabel="Week starts on"
          >
            {WEEK_STARTS.map((w) => {
              const active = (enginePreferences.weekStart ?? null) === w.value;
              return (
                <ChipButton
                  key={w.label}
                  testID={`week-start-${w.value ?? 'device'}`}
                  label={w.label}
                  active={active}
                  tone={active ? 'gold' : 'neutral'}
                  accessibilityLabel={`Week starts on ${w.label}`}
                  onPress={() => onSetEnginePreferences({ weekStart: w.value })}
                />
              );
            })}
          </View>
          <Text style={body}>
            {enginePreferences.weekStart
              ? `Month and week views begin on ${WEEK_START_NAMES[enginePreferences.weekStart]}.`
              : `This device starts the week on ${WEEK_START_NAMES[deviceWeekStart]}.`}
          </Text>
        </View>
      </View>

      <SkySection />

      {travel ? (
        <View style={styles.section} testID="settings-travel">
          <SectionLabel>Auto travel time</SectionLabel>
          <View
            style={[
              styles.card,
              { backgroundColor: tokens.glass, borderColor: tokens.border },
            ]}
          >
            <View style={styles.row}>
              <View style={styles.rowText}>
                <Text
                  style={[
                    styles.rowTitle,
                    { fontFamily: typography.uiFont, color: tokens.textPrimary },
                  ]}
                >
                  Auto travel time
                </Text>
                <Text style={body}>
                  Fills an event's travel block from where you will be coming
                  from. Locations are sent to the estimate provider only while
                  this is on, and stay personal: never shared or synced.
                </Text>
              </View>
              <Toggle
                testID="toggle-auto-travel"
                label="Auto travel time"
                value={travel.settings.enabled}
                onChange={(next) => void travel.setSettings({ enabled: next })}
              />
            </View>
            <Text
              testID="travel-provider-line"
              style={[
                styles.meta,
                { fontFamily: typography.uiFont, color: tokens.goldText },
              ]}
            >
              ✦ {DEMO_PROVIDER_LINE}
            </Text>
            <View
              style={styles.chipRow}
              accessibilityRole="radiogroup"
              accessibilityLabel="Default travel mode"
            >
              {TRAVEL_MODES.map((m) => (
                <ChipButton
                  key={m.mode}
                  testID={`travel-default-mode-${m.mode}`}
                  label={m.label}
                  active={travel.settings.defaultMode === m.mode}
                  tone={travel.settings.defaultMode === m.mode ? 'teal' : 'neutral'}
                  accessibilityLabel={`Default travel mode ${m.label}`}
                  onPress={() => void travel.setSettings({ defaultMode: m.mode })}
                />
              ))}
            </View>
            <TravelAddressField
              testID="travel-home-address"
              label="Home address"
              placeholder="Where you start your day"
              value={travel.settings.homeAddress}
              onCommit={(homeAddress) => void travel.setSettings({ homeAddress })}
            />
            <TravelAddressField
              testID="travel-work-address"
              label="Work address"
              placeholder="Optional"
              value={travel.settings.workAddress}
              onCommit={(workAddress) => void travel.setSettings({ workAddress })}
            />
          </View>
        </View>
      ) : null}

      <DamagedSection />

      <DesktopSettingsSection visible={visible} />

      <TemplatesSection />

      <TrashSection />

      {backup ? <BackupSection backup={backup} viewTz={viewTz} visible={visible} /> : null}

      <View style={styles.section}>
        <SectionLabel>Appearance</SectionLabel>
        <View
          style={[
            styles.card,
            { backgroundColor: tokens.glass, borderColor: tokens.border },
          ]}
        >
          <View style={styles.rowText}>
            <View style={styles.chipRow} accessibilityRole="radiogroup" accessibilityLabel="Theme">
              {THEMES.map((t) => (
                <ChipButton
                  key={t.value}
                  testID={`theme-${t.value}`}
                  label={t.label}
                  active={theme === t.value}
                  tone={theme === t.value ? 'gold' : 'neutral'}
                  onPress={() => onSetTheme(t.value)}
                />
              ))}
            </View>
            <Text style={body}>Dynamic sky: Asazora by day, Yozora by night, with the sky behind your day.</Text>
          </View>
          <ViewSwitchRow
            name="busyShading"
            title="Shade busy days"
            hint="Busier days in the month view get a soft golden tint."
          />
          <ViewSwitchRow name="softenRepeating" title="Soften repeating events" hint="One-off plans stand out more." />
          <ViewSwitchRow name="insights" title="Insights" hint="A quiet look at where the time went." />
        </View>
      </View>

      <ShortcutsSection />

      {isTauriRuntime() ? null : (
        <Text
          testID="privacy-link"
          accessibilityRole="link"
          // react-native-web renders a Text with href as a link.
          {...({ href: '/privacy', hrefAttrs: { target: '_blank', rel: 'noopener' } } as object)}
          style={[styles.meta, styles.footer, { fontFamily: typography.uiFont, color: tokens.textSecondary }]}
        >
          Privacy policy · your calendar stays in this browser
        </Text>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  section: { gap: 8 },
  card: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 14,
    gap: 10,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
  },
  rowText: { flex: 1, minWidth: 0, gap: 4 },
  rowTitle: { fontSize: 14, fontWeight: '600' },
  body: { fontSize: 12.5, lineHeight: 18 },
  meta: { fontSize: 11.5, lineHeight: 16 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  footer: { textAlign: 'center', textDecorationLine: 'underline', paddingVertical: 4 },
});
