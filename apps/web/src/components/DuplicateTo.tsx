import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import type { CalendarItem } from '../bridge';
import { useEngine } from '../hooks/engineContext';
import { useModalLayer } from '../hooks/useModalLayer';
import { useTheme } from '../theme/ThemeContext';
import { addDays, parseTimeToMinutes, utcIsoToZonedParts } from '../utils/dates';
import { duplicateToDay } from '../utils/duplicateTo';
import { webViewStyle } from '../utils/webStyle';
import { ClockField } from './ClockField';
import { Backdrop, LayerModal } from './LayerModal';
import { ChipButton } from './SheetKit';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{2}:\d{2}$/;

/** "Duplicate to…" in an item's form: a copy on another day, opening nothing. */
export function DuplicateTo({ getItem }: { getItem: () => CalendarItem }): React.ReactElement {
  const [item, setItem] = useState<CalendarItem | null>(null);
  return (
    <>
      <ChipButton
        testID="inspector-duplicate-to"
        label="Duplicate to…"
        tone="neutral"
        accessibilityLabel="Duplicate to another day"
        onPress={() => setItem(getItem())}
      />
      {item ? <DuplicateDialog item={item} onClose={() => setItem(null)} /> : null}
    </>
  );
}

/** The item's own first day and start time in the view zone; no time for all-day and undated items. */
function ownStart(item: CalendarItem, viewTz: string): { date: string | null; time: string | null } {
  const mode = item.timeMode;
  if (mode.kind === 'fixedUtc') {
    const parts = utcIsoToZonedParts(mode.startUtc, viewTz);
    return { date: parts.dateStr, time: parts.timeStr.slice(0, 5) };
  }
  if (mode.kind === 'floatingLocal') {
    return { date: mode.startLocal.slice(0, 10), time: mode.startLocal.slice(11, 16) };
  }
  return { date: mode.kind === 'allDay' ? mode.startDate : null, time: null };
}

function DuplicateDialog({ item, onClose }: { item: CalendarItem; onClose: () => void }): React.ReactElement {
  const { tokens, typography } = useTheme();
  const engine = useEngine();
  const layer = useModalLayer(true);
  const own = ownStart(item, engine.preferences.viewTz);
  const [date, setDate] = useState(addDays(own.date ?? engine.anchorDate, 1));
  const [time, setTime] = useState(own.time ?? '');
  const ready = DATE.test(date) && (own.time === null || TIME.test(time));

  const duplicate = (): void => {
    if (!ready) {
      return;
    }
    const changed = own.time !== null && time !== own.time;
    void duplicateToDay(engine, item, date, changed ? parseTimeToMinutes(time) : null).then((done) => {
      if (done) {
        onClose();
      }
    });
  };
  const ui = { fontFamily: typography.uiFont };
  const field = [
    styles.input,
    typography.tabularNumsStyle,
    webViewStyle({ outlineStyle: 'none' }),
    ui,
    { backgroundColor: tokens.surface, borderColor: tokens.border, color: tokens.textPrimary },
  ];
  return (
    <LayerModal layer={layer} onClose={onClose}>
      <Backdrop label="Dismiss question" onClose={onClose} style={styles.backdrop}>
        <View
          testID="duplicate-to-dialog"
          style={[
            styles.card,
            webViewStyle({ boxShadow: '0 24px 64px rgba(6, 7, 16, 0.45)' }),
            { backgroundColor: tokens.elevated, borderColor: tokens.borderHover },
          ]}
        >
          <Text accessibilityRole="header" style={[styles.title, ui, { color: tokens.textPrimary }]}>
            Duplicate to
          </Text>
          <Text style={[styles.label, ui, { color: tokens.textTertiary }]}>Date</Text>
          <TextInput
            testID="duplicate-to-date"
            accessibilityLabel="Date"
            value={date}
            onChangeText={setDate}
            onSubmitEditing={duplicate}
            placeholder="YYYY-MM-DD"
            placeholderTextColor={tokens.textTertiary}
            autoFocus
            style={field}
          />
          {own.time !== null ? (
            <>
              <Text style={[styles.label, ui, { color: tokens.textTertiary }]}>Time</Text>
              <ClockField value={time} onChange={setTime} placeholderMin={9 * 60} placeholderTextColor={tokens.textTertiary} style={field} />
            </>
          ) : null}
          <Pressable
            testID="duplicate-to-confirm"
            accessibilityRole="button"
            accessibilityState={{ disabled: !ready }}
            disabled={!ready}
            onPress={duplicate}
            style={({ pressed }) => [
              styles.button,
              webViewStyle({ cursor: ready ? 'pointer' : 'not-allowed' }),
              { backgroundColor: tokens.goldSoft, borderColor: tokens.gold, opacity: !ready ? 0.5 : pressed ? 0.8 : 1 },
            ]}
          >
            <Text style={[styles.buttonText, ui, { color: tokens.goldText }]}>Duplicate</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={onClose}
            style={({ pressed }) => [styles.button, webViewStyle({ cursor: 'pointer' }), { borderColor: tokens.border, opacity: pressed ? 0.8 : 1 }]}
          >
            <Text style={[styles.buttonText, ui, { color: tokens.textSecondary }]}>Cancel</Text>
          </Pressable>
        </View>
      </Backdrop>
    </LayerModal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 20, backgroundColor: 'rgba(6, 7, 16, 0.55)' },
  card: { width: '100%', maxWidth: 340, borderRadius: 16, borderWidth: 1, padding: 18, gap: 8 },
  title: { fontSize: 16, fontWeight: '600', marginBottom: 4 },
  label: { fontSize: 10, fontWeight: '700', letterSpacing: 0.8 },
  input: { fontSize: 15, borderRadius: 10, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 10 },
  button: { minHeight: 44, borderRadius: 10, borderWidth: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  buttonText: { fontSize: 13.5, fontWeight: '600' },
});
