import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SYNC_DECLINED_KEY, useCloud } from '../hooks/useCloudSync';
import { useTheme } from '../theme/ThemeContext';
import { ChipButton } from './SheetKit';

/** A slim note above the calendar: two versions to choose from, or signed in without syncing yet. */
export function CloudStrip({ onReview }: { onReview: () => void }): React.ReactElement | null {
  const { tokens, typography } = useTheme();
  const { user, status, isOn, turnOn } = useCloud();
  const [, redraw] = useState(0);
  if (!user || !status) {
    return null;
  }
  const conflicts = isOn ? status.conflicts.length : 0;
  if (conflicts === 0 && (isOn || localStorage.getItem(SYNC_DECLINED_KEY) === user.id)) {
    return null;
  }
  const dismiss = (): void => {
    localStorage.setItem(SYNC_DECLINED_KEY, user.id);
    redraw((n) => n + 1);
  };
  return (
    <View
      testID="cloud-strip"
      role="status"
      accessibilityLiveRegion="polite"
      style={[
        styles.bar,
        { backgroundColor: conflicts > 0 ? tokens.coralSoft : tokens.goldSoft, borderBottomColor: tokens.border },
      ]}
    >
      <Text style={[styles.text, { fontFamily: typography.uiFont, color: tokens.textPrimary }]}>
        {conflicts > 0
          ? conflicts === 1
            ? '1 item was changed on two devices.'
            : `${conflicts} items were changed on two devices.`
          : 'You’re signed in. Turn on sync to have this calendar on all your devices.'}
      </Text>
      <View style={styles.actions}>
        {conflicts > 0 ? (
          <ChipButton label="Review" tone="coral" onPress={onReview} testID="cloud-strip-review" />
        ) : (
          <>
            <ChipButton label="Turn on sync" active onPress={() => void turnOn()} testID="cloud-strip-turn-on" />
            <ChipButton label="Not now" tone="neutral" onPress={dismiss} testID="cloud-strip-not-now" />
          </>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 6,
    borderBottomWidth: 1,
  },
  text: { fontSize: 13, flexShrink: 1 },
  actions: { flexDirection: 'row', gap: 8 },
});
