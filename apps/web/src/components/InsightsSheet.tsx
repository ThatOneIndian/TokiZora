import React, { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useAnswer, useEngine } from '../hooks/engineContext';
import { useTheme } from '../theme/ThemeContext';
import { resolveThemeAccent } from '../utils/accent';
import { spokenDay } from '../utils/dayNotes';
import { barShare, insightsRange, insightsTitle, type InsightsSpan } from '../utils/insights';
import { webViewStyle } from '../utils/webStyle';
import { ChipButton, SectionLabel, Sheet } from './SheetKit';

const BAR_AREA = 96;

/** A quiet look at where the time went in a week or a month: no goals, no scores. */
export function InsightsSheet({ visible, onClose }: { visible: boolean; onClose: () => void }): React.ReactElement {
  const { tokens, typography } = useTheme();
  const { todayDateStr, weekStart, preferences } = useEngine();
  const [span, setSpan] = useState<InsightsSpan>('week');
  const [back, setBack] = useState(0);
  const range = useMemo(() => insightsRange(span, todayDateStr, weekStart, back), [span, todayDateStr, weekStart, back]);
  const title = insightsTitle(span, range);
  const insights = useAnswer(visible ? { method: 'insights', ...range, viewTz: preferences.viewTz } : null);

  const text = { fontFamily: typography.uiFont };
  const nums = [typography.tabularNumsStyle, text];
  const longest = Math.max(0, ...(insights?.days ?? []).map((day) => day.minutes));
  const choose = (next: InsightsSpan): void => {
    setSpan(next);
    setBack(0);
  };
  const arrow = (glyph: string, label: string, disabled: boolean, onPress: () => void) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      aria-disabled={disabled}
      disabled={disabled}
      onPress={onPress}
      style={[styles.arrow, webViewStyle({ cursor: disabled ? 'default' : 'pointer' }), { borderColor: tokens.border, opacity: disabled ? 0.4 : 1 }]}
    >
      <Text style={[styles.arrowGlyph, { color: tokens.textPrimary }]}>{glyph}</Text>
    </Pressable>
  );

  return (
    <Sheet visible={visible} title="Insights" subtitle="A quiet look at where the time went." onClose={onClose} testID="insights-sheet">
      <View style={styles.body}>
        <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel="Span">
          <ChipButton label="Week" active={span === 'week'} tone="neutral" onPress={() => choose('week')} />
          <ChipButton label="Month" active={span === 'month'} tone="neutral" onPress={() => choose('month')} />
        </View>
        <View style={styles.nav}>
          {arrow('‹', `Earlier ${span}`, false, () => setBack(back + 1))}
          <Text accessibilityRole="header" style={[styles.range, nums, { color: tokens.textPrimary }]}>
            {title}
          </Text>
          {arrow('›', `Later ${span}`, back === 0, () => setBack(back - 1))}
        </View>

        {insights && insights.totalMin === 0 && insights.tasksDone === 0 ? (
          <Text style={[styles.quiet, { fontFamily: typography.editorialFont, color: tokens.textSecondary }]}>Nothing planned in this time.</Text>
        ) : insights ? (
          <>
            <View style={styles.total}>
              <Text style={[styles.totalValue, nums, { color: tokens.textPrimary }]}>{insights.totalLabel}</Text>
              {insights.changeLabel ? <Text style={[styles.hint, text, { color: tokens.textSecondary }]}>{insights.changeLabel}</Text> : null}
            </View>

            <View style={styles.bars} role="list" accessibilityLabel="Time on each day">
              {insights.days.map((day) => {
                const share = barShare(day.minutes, longest);
                const weekday = spokenDay(day.date).split(' ')[0].slice(0, 3);
                return (
                  <View
                    key={day.date}
                    role="listitem"
                    accessibilityLabel={`${spokenDay(day.date)}, ${day.minutes > 0 ? day.label : 'nothing planned'}`}
                    style={styles.barColumn}
                  >
                    <View style={[styles.barSlot, { height: BAR_AREA }]}>
                      {share > 0 ? <View style={[styles.bar, { height: share * BAR_AREA, backgroundColor: tokens.gold }]} /> : null}
                    </View>
                    <View style={[styles.baseline, { backgroundColor: tokens.border }]} />
                    {span === 'week' ? <Text aria-hidden style={[styles.barDay, nums, { color: tokens.textSecondary }]}>{`${weekday} ${Number(day.date.slice(8))}`}</Text> : null}
                  </View>
                );
              })}
            </View>

            {insights.calendars.length > 0 ? (
              <View style={styles.section}>
                <SectionLabel>By calendar</SectionLabel>
                {insights.calendars.map((calendar) => {
                  const accent = calendar.colorHex ? resolveThemeAccent(calendar.colorHex, tokens) : tokens.gold;
                  return (
                    <View key={calendar.calendarId} style={styles.calendar} accessibilityLabel={`${calendar.name}, ${calendar.label}, ${Math.round(calendar.share * 100)} percent`}>
                      <View style={styles.calendarHead}>
                        <Text style={[styles.calendarName, text, { color: tokens.textPrimary }]}>{calendar.name}</Text>
                        <Text style={[styles.hint, nums, { color: tokens.textSecondary }]}>{calendar.label}</Text>
                      </View>
                      <View style={[styles.track, { backgroundColor: tokens.border }]}>
                        <View style={{ width: `${Math.max(2, calendar.share * 100)}%`, height: 6, borderRadius: 3, backgroundColor: accent }} />
                      </View>
                    </View>
                  );
                })}
              </View>
            ) : null}

            <View style={styles.section}>
              <View style={styles.line}>
                <Text style={[styles.calendarName, text, { color: tokens.textPrimary }]}>Travel</Text>
                <Text style={[styles.hint, nums, { color: tokens.textSecondary }]}>{insights.travelLabel}</Text>
              </View>
              <View style={styles.line}>
                <Text style={[styles.calendarName, text, { color: tokens.textPrimary }]}>Tasks done</Text>
                <Text style={[styles.hint, nums, { color: tokens.textSecondary }]}>{insights.tasksDone}</Text>
              </View>
            </View>
          </>
        ) : null}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: 16 },
  chips: { flexDirection: 'row', gap: 8 },
  nav: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  arrow: { width: 44, height: 44, borderWidth: 1, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  arrowGlyph: { fontSize: 22, lineHeight: 24 },
  range: { flex: 1, textAlign: 'center', fontSize: 16, fontWeight: '600' },
  quiet: { fontSize: 20, textAlign: 'center', paddingVertical: 32 },
  total: { gap: 2 },
  totalValue: { fontSize: 28, fontWeight: '600' },
  hint: { fontSize: 13, lineHeight: 18 },
  bars: { flexDirection: 'row', gap: 3, alignItems: 'flex-end' },
  barColumn: { flex: 1, minWidth: 0, alignItems: 'stretch', gap: 0 },
  barSlot: { justifyContent: 'flex-end', alignItems: 'center' },
  bar: { width: '70%', minWidth: 3, borderTopLeftRadius: 4, borderTopRightRadius: 4 },
  baseline: { height: 1 },
  barDay: { fontSize: 11, textAlign: 'center', paddingTop: 4 },
  section: { gap: 10 },
  calendar: { gap: 4 },
  calendarHead: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  calendarName: { fontSize: 14, fontWeight: '500', flexShrink: 1 },
  track: { height: 6, borderRadius: 3, overflow: 'hidden' },
  line: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
});
