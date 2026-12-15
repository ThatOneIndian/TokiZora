import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { LightBand, SkyDay } from '../bridge';
import { useModalLayer } from '../hooks/useModalLayer';
import { useTheme } from '../theme/ThemeContext';
import { webViewStyle } from '../utils/webStyle';
import { Backdrop, LayerModal } from './LayerModal';
import { MoonDisc } from './MoonDisc';

export interface SkyCardProps {
  day: SkyDay;
  lat: number;
  onClose: () => void;
}

/** A small card with the moon, the sun and the light of one day. */
export function SkyCard({ day, lat, onClose }: SkyCardProps): React.ReactElement {
  const { tokens, typography } = useTheme();
  const layer = useModalLayer(true);
  const font = { fontFamily: typography.uiFont };
  const colour: Record<LightBand['kind'], string> = { golden: tokens.gold, blue: tokens.blue, astronomical: tokens.textTertiary };
  const row = (label: string, value: string, key: string = label, swatch?: string, detail?: string): React.ReactElement => (
    <View key={key} style={styles.row}>
      {swatch ? <View style={[styles.swatch, { backgroundColor: swatch }]} /> : null}
      <Text style={[styles.label, font, { color: tokens.textPrimary }]}>
        {label}
        {detail ? <Text style={{ color: tokens.textSecondary }}>{`  ${detail}`}</Text> : null}
      </Text>
      <Text style={[styles.value, font, typography.tabularNumsStyle, { color: tokens.textPrimary }]}>{value}</Text>
    </View>
  );
  return (
    <LayerModal layer={layer} onClose={onClose}>
      <Backdrop label="Dismiss Sky" onClose={onClose} style={styles.backdrop}>
        <View
          testID="sky-card"
          accessibilityLabel="Sky"
          style={[
            styles.card,
            webViewStyle({ boxShadow: '0 24px 64px rgba(6, 7, 16, 0.45)' }),
            { backgroundColor: tokens.elevated, borderColor: tokens.borderHover },
          ]}
        >
          <View style={styles.head}>
            <Text accessibilityRole="header" style={[styles.title, font, { color: tokens.textPrimary }]}>Sky</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close Sky"
              onPress={onClose}
              style={[styles.close, webViewStyle({ cursor: 'pointer' }), { borderColor: tokens.border }]}
            >
              <Text style={[styles.closeGlyph, { color: tokens.textSecondary }]}>×</Text>
            </Pressable>
          </View>
          <View style={styles.moon}>
            <MoonDisc size={44} lit={day.moon.lit} isWaxing={day.moon.isWaxing} lat={lat} />
            <View>
              <Text style={[styles.moonName, font, { color: tokens.textPrimary }]}>{day.moon.name}</Text>
              <Text style={[styles.detail, font, typography.tabularNumsStyle, { color: tokens.textSecondary }]}>
                {`${Math.round(day.moon.lit * 100)}% lit`}
              </Text>
            </View>
          </View>
          {day.polar ? (
            <Text style={[styles.detail, font, { color: tokens.textSecondary }]}>{day.polar}</Text>
          ) : (
            <>
              {day.sunriseLabel ? row('Sunrise', day.sunriseLabel) : null}
              {day.sunsetLabel ? row('Sunset', day.sunsetLabel) : null}
            </>
          )}
          {day.bands?.length ? (
            <View style={[styles.bands, { borderTopColor: tokens.border }]}>
              {day.bands.map((band) =>
                row(band.name, `${band.startLabel} to ${band.endLabel}`, `${band.kind}-${band.startUtc}`, colour[band.kind], band.isMorning ? 'Morning' : 'Evening'),
              )}
            </View>
          ) : null}
        </View>
      </Backdrop>
    </LayerModal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, alignItems: 'flex-end', justifyContent: 'flex-start', padding: 12, paddingTop: 56, backgroundColor: 'rgba(6, 7, 16, 0.4)' },
  card: { width: '100%', maxWidth: 340, borderRadius: 16, borderWidth: 1, padding: 16, gap: 10 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { fontSize: 16, fontWeight: '700' },
  close: { width: 44, height: 44, marginRight: -8, marginTop: -8, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  closeGlyph: { fontSize: 22, lineHeight: 24 },
  moon: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  moonName: { fontSize: 14, fontWeight: '600' },
  detail: { fontSize: 12.5, lineHeight: 18 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  swatch: { width: 3, height: 16, borderRadius: 1.5 },
  label: { flex: 1, fontSize: 13 },
  value: { fontSize: 13, fontWeight: '600' },
  bands: { borderTopWidth: 1, paddingTop: 10, gap: 8 },
});
