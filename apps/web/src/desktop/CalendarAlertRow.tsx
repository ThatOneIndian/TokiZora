import React from 'react';
import { StyleSheet, View } from 'react-native';
import { isTauriRuntime, type Layer, type LayerSubscription } from '../bridge';
import { ChipButton, SectionLabel } from '../components/SheetKit';
import { isBuiltInItem } from '../utils/builtInItems';
import { itemAlertChoices } from './settingsText';

/** How early to be told about the events of one calendar. Renders nothing on the web, which has no alerts. */
export function CalendarAlertRow({
  layer,
  name,
  onPatch,
}: {
  layer: Layer;
  name: string;
  onPatch: (layerId: string, patch: Partial<LayerSubscription>) => Promise<unknown>;
}): React.ReactElement | null {
  if (!isTauriRuntime() || isBuiltInItem({ id: layer.id, calendarId: layer.id })) {
    return null;
  }
  const value = layer.subscription.alertLeadMin ?? undefined;
  return (
    <View style={styles.block} testID={`alert-${layer.id}`}>
      <SectionLabel>Alert</SectionLabel>
      <View style={styles.row} accessibilityRole="radiogroup" accessibilityLabel={`Alert for ${name}`}>
        {itemAlertChoices(value).map(({ minutes, label }) => (
          <ChipButton
            key={label}
            label={label}
            tone="neutral"
            active={minutes === value}
            accessibilityLabel={`Alert for ${name}: ${label}`}
            // Absent goes over the wire as null: a missing key would not clear the stored value.
            onPress={() => void onPatch(layer.id, { alertLeadMin: minutes ?? null })}
          />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: 8 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
});
