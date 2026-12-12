import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type {
  TravelAuto,
  TravelMode,
  TravelOrigin,
  TravelPlan,
  TravelSettings,
} from '../bridge';
import type { TravelRunnerState } from '../travel';
import { TRAVEL_MODES, describeTravelEstimate } from '../travel';
import { useTheme } from '../theme/ThemeContext';
import { webViewStyle } from '../utils/webStyle';
import { ChipButton, Toggle } from './SheetKit';
import { TravelAddressField } from './TravelAddressField';

/** Everything the Inspector needs about one item's personal travel plan (App builds this). */
export interface InspectorTravel {
  settings: TravelSettings;
  /** Key the plan is stored under: the item id, or its series master id. */
  planKey: string;
  plan: TravelPlan | null;
  /** The projected occurrence's effective estimate, when one is applied. */
  auto: TravelAuto | null;
  runner: TravelRunnerState;
  onSetPlan: (planKey: string, plan: TravelPlan | null) => void;
  onRefresh: (planKey: string) => void;
}

export interface TravelInspectorSectionProps {
  travel: InspectorTravel;
  /** Live location from the draft, so the hint reacts before the event is saved. */
  location: string;
}

type OriginKind = TravelOrigin['kind'];

const ORIGINS: { kind: OriginKind; label: string }[] = [
  { kind: 'auto', label: 'Auto' },
  { kind: 'home', label: 'Home' },
  { kind: 'work', label: 'Work' },
  { kind: 'custom', label: 'Custom' },
];

/**
 * "Auto travel time" card for the Inspector. Sidecar-only, so it stays usable on read-only
 * shared calendars (it never edits the shared event).
 */
export function TravelInspectorSection({
  travel,
  location,
}: TravelInspectorSectionProps): React.ReactElement {
  const { tokens, typography } = useTheme();
  const { settings, plan, auto, runner, planKey } = travel;
  const masterOff = !settings.enabled;
  const on = plan !== null;
  const hasLocation = location.trim().length > 0;
  const noOrigin = on && runner.noOriginItemIds.includes(planKey);
  const missingHome =
    noOrigin && (plan?.origin.kind === 'auto' || plan?.origin.kind === 'home');
  const missingWork = noOrigin && plan?.origin.kind === 'work';
  const missingCustom = noOrigin && plan?.origin.kind === 'custom';

  // "Custom" stays selected while the address is still being typed.
  const [customPicked, setCustomPicked] = useState(plan?.origin.kind === 'custom');
  useEffect(() => {
    setCustomPicked(plan?.origin.kind === 'custom');
  }, [plan?.origin.kind, planKey]);
  const originKind: OriginKind = customPicked ? 'custom' : (plan?.origin.kind ?? 'auto');

  const setPlan = (patch: Partial<TravelPlan>): void => {
    if (!plan) {
      return;
    }
    travel.onSetPlan(planKey, { ...plan, ...patch });
  };

  const pickOrigin = (kind: OriginKind): void => {
    if (kind === 'custom') {
      setCustomPicked(true);
      return;
    }
    setCustomPicked(false);
    setPlan({ origin: { kind } as TravelOrigin });
  };

  const body = [
    styles.body,
    { fontFamily: typography.uiFont, color: tokens.textSecondary },
  ];

  let status: { text: string; color: string; testID: string } | null = null;
  if (on && !masterOff) {
    if (!hasLocation) {
      status = {
        text: 'Add a location to this event to estimate travel.',
        color: tokens.textSecondary,
        testID: 'travel-hint-location',
      };
    } else if (missingHome) {
      status = {
        text: 'Add a home address in Settings to plan travel from home.',
        color: tokens.goldText,
        testID: 'travel-hint-home',
      };
    } else if (missingWork) {
      status = {
        text: 'Add a work address in Settings to plan travel from work.',
        color: tokens.goldText,
        testID: 'travel-hint-work',
      };
    } else if (missingCustom) {
      status = {
        text: 'Add a starting address to plan this trip.',
        color: tokens.goldText,
        testID: 'travel-hint-custom',
      };
    } else if (auto) {
      status = {
        text: describeTravelEstimate(auto, plan.mode),
        color: tokens.tealText,
        testID: 'travel-estimate-line',
      };
    } else if (runner.status === 'running') {
      status = {
        text: 'Estimating…',
        color: tokens.textSecondary,
        testID: 'travel-estimating',
      };
    }
  }

  return (
    <View
      testID="inspector-travel"
      style={[
        styles.card,
        { backgroundColor: tokens.glass, borderColor: tokens.border },
      ]}
    >
      <View style={styles.headRow}>
        <View style={styles.headText}>
          <Text
            style={[
              styles.label,
              { fontFamily: typography.uiFont, color: tokens.textTertiary },
            ]}
          >
            ✦ AUTO TRAVEL TIME
          </Text>
          <Text
            style={[
              styles.title,
              { fontFamily: typography.uiFont, color: tokens.textPrimary },
            ]}
          >
            Estimate my travel time
          </Text>
          <Text style={body}>
            {masterOff
              ? 'Turn on Auto travel time in Settings first. Private to you, never shared.'
              : 'Private to you: this never changes the event or what others see.'}
          </Text>
        </View>
        <Toggle
          testID="toggle-item-travel"
          label="Auto travel time for this event"
          value={on}
          disabled={masterOff}
          onChange={(next) =>
            travel.onSetPlan(
              planKey,
              next
                ? { mode: settings.defaultMode, origin: { kind: 'auto' }, estimate: null }
                : null,
            )
          }
        />
      </View>

      {on && !masterOff ? (
        <>
          <Text
            testID="travel-mode-label"
            style={[styles.rowLabel, { fontFamily: typography.uiFont, color: tokens.textTertiary }]}
          >
            Travel by
          </Text>
          <View
            style={styles.chipRow}
            accessibilityRole="radiogroup"
            accessibilityLabel="Travel mode"
          >
            {TRAVEL_MODES.map((m) => (
              <ChipButton
                key={m.mode}
                testID={`travel-mode-${m.mode}`}
                label={m.label}
                tone={plan.mode === m.mode ? 'teal' : 'neutral'}
                active={plan.mode === m.mode}
                accessibilityLabel={`Travel by ${m.label}`}
                onPress={() => setPlan({ mode: m.mode as TravelMode })}
              />
            ))}
          </View>

          <Text
            testID="travel-origin-label"
            style={[styles.rowLabel, { fontFamily: typography.uiFont, color: tokens.textTertiary }]}
          >
            Leaving from
          </Text>
          <View
            style={styles.chipRow}
            accessibilityRole="radiogroup"
            accessibilityLabel="Travel from"
          >
            {ORIGINS.map((o) => (
              <ChipButton
                key={o.kind}
                testID={`travel-origin-${o.kind}`}
                label={o.label}
                tone={originKind === o.kind ? 'teal' : 'neutral'}
                active={originKind === o.kind}
                accessibilityLabel={`Travel from ${o.label}`}
                onPress={() => pickOrigin(o.kind)}
              />
            ))}
          </View>

          {originKind === 'custom' ? (
            <TravelAddressField
              testID="travel-custom-address"
              label="Starting address"
              placeholder="Street, station, or place"
              value={plan.origin.kind === 'custom' ? plan.origin.address : null}
              onCommit={(address) => {
                if (address) {
                  setPlan({ origin: { kind: 'custom', address } });
                }
              }}
            />
          ) : null}

          {status ? (
            <Text
              testID={status.testID}
              accessibilityRole={status.testID === 'travel-estimate-line' ? 'text' : 'alert'}
              style={[
                styles.status,
                typography.tabularNumsStyle,
                { fontFamily: typography.uiFont, color: status.color },
              ]}
            >
              {status.text}
            </Text>
          ) : null}

          {runner.stale && runner.error ? (
            <Text
              testID="travel-error"
              style={[
                styles.status,
                { fontFamily: typography.uiFont, color: tokens.coralText },
              ]}
            >
              Couldn't refresh just now. Showing the last estimate; trying again soon.
            </Text>
          ) : null}

          <Pressable
            testID="travel-refresh"
            accessibilityRole="button"
            accessibilityLabel="Refresh travel estimate"
            disabled={!hasLocation}
            onPress={() => travel.onRefresh(planKey)}
            style={[
              styles.refresh,
              webViewStyle({ cursor: hasLocation ? 'pointer' : 'not-allowed' }),
              {
                backgroundColor: tokens.goldSoft,
                borderColor: tokens.borderHover,
                opacity: hasLocation ? 1 : 0.5,
              },
            ]}
          >
            <Text
              style={[
                styles.refreshText,
                { fontFamily: typography.uiFont, color: tokens.goldText },
              ]}
            >
              Refresh
            </Text>
          </Pressable>
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 12, padding: 12, gap: 10 },
  headRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
  },
  headText: { flex: 1, minWidth: 0, gap: 3 },
  label: { fontSize: 11, fontWeight: '700', letterSpacing: 0.8 },
  rowLabel: { fontSize: 11, fontWeight: '700', letterSpacing: 0.8, marginBottom: -4 },
  title: { fontSize: 14, fontWeight: '600' },
  body: { fontSize: 12.5, lineHeight: 18 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  status: { fontSize: 12.5, lineHeight: 18, fontWeight: '500' },
  refresh: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 8,
    minHeight: 36,
    justifyContent: 'center',
  },
  refreshText: { fontSize: 13, fontWeight: '600' },
});
