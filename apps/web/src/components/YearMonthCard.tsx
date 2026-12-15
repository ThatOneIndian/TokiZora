import React, { memo, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../theme/ThemeContext';
import { resolveThemeAccent } from '../utils/accent';
import { busyShade, busyWords } from '../utils/busyShade';
import { noteWords, spokenDay } from '../utils/dayNotes';
import { fade } from '../utils/soften';
import { stepInMonth, weekdayLetters, type YearBarPiece, type YearDay, type YearMonth } from '../utils/yearGrid';
import type { WeekStart } from '../bridge';
import { webViewStyle } from '../utils/webStyle';

export interface YearMonthCardProps {
  model: YearMonth;
  weekStart: WeekStart;
  today: string;
  shadeBusy: boolean;
  /** Width of a day in pixels, which decides whether a bar has room for its title. */
  cellWidth: number;
  onDay: (date: string) => void;
  onMonth: (month: string) => void;
}

const BAR_TEXT_MIN_PX = 52;

function dayLabel(day: YearDay): string {
  return [spokenDay(day.date), day.holiday, busyWords(day.busyLevel), noteWords(day.hasNote ? 1 : 0)].filter(Boolean).join(', ');
}

/** One small month: days shaded by how busy they are, bars under them, and its marks as lines below. */
export const YearMonthCard = memo(function YearMonthCard({
  model,
  weekStart,
  today,
  shadeBusy,
  cellWidth,
  onDay,
  onMonth,
}: YearMonthCardProps): React.ReactElement {
  const { tokens, typography } = useTheme();
  const gridRef = useRef<View | null>(null);
  const firstDay = model.weeks.flatMap((week) => week.days).find((day) => day !== null)?.date ?? `${model.month}-01`;
  const [stop, setStop] = useState(today.startsWith(model.month) ? today : firstDay);

  // One tab stop for the month; the arrow keys move between its days.
  useEffect(() => {
    const grid = gridRef.current as unknown as HTMLElement | null;
    if (!grid) {
      return undefined;
    }
    const move = (event: KeyboardEvent): void => {
      const from = (document.activeElement as HTMLElement | null)?.dataset.date;
      const to = from ? stepInMonth(from, event.key, model.month) : null;
      if (to) {
        event.preventDefault();
        setStop(to);
        grid.querySelector<HTMLElement>(`[data-date="${to}"]`)?.focus();
      }
    };
    grid.addEventListener('keydown', move);
    return () => grid.removeEventListener('keydown', move);
  }, [model.month]);

  const text = { fontFamily: typography.uiFont };
  const accentOf = (bar: YearBarPiece): string =>
    bar.isTrip ? tokens.gold : bar.colorHex ? resolveThemeAccent(bar.colorHex, tokens) : tokens.blue;

  return (
    <View testID={`year-month-${model.month}`} style={[styles.card, { backgroundColor: tokens.surface, borderColor: tokens.border }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Open ${model.name} ${model.month.slice(0, 4)}`}
        onPress={() => onMonth(model.month)}
        style={[styles.nameRow, webViewStyle({ cursor: 'pointer' })]}
      >
        <Text style={[styles.name, { fontFamily: typography.editorialFont, color: tokens.textPrimary }]}>{model.name}</Text>
      </Pressable>
      <View ref={gridRef} role="group" accessibilityLabel={`${model.name} ${model.month.slice(0, 4)}`}>
        <View style={styles.row} aria-hidden>
          {weekdayLetters(weekStart).map((letter, i) => (
            <Text key={i} style={[styles.letter, text, { color: tokens.textTertiary }]}>
              {letter}
            </Text>
          ))}
        </View>
        {model.weeks.map((week) => (
          <View key={week.days.findIndex(Boolean) + (week.days.find(Boolean)?.date ?? '')} style={styles.week}>
            <View style={styles.row}>
              {week.days.map((day, col) => {
                if (!day) {
                  return <View key={col} style={styles.cell} />;
                }
                const isToday = day.date === today;
                const shade = shadeBusy ? busyShade(day.busyLevel, tokens.goldSoft) : undefined;
                return (
                  <Pressable
                    key={day.date}
                    {...({ dataSet: { date: day.date } } as object)}
                    tabIndex={day.date === stop ? 0 : -1}
                    accessibilityRole="button"
                    accessibilityLabel={dayLabel(day)}
                    onFocus={() => setStop(day.date)}
                    onPress={() => onDay(day.date)}
                    style={[
                      styles.cell,
                      webViewStyle({ cursor: 'pointer' }),
                      shade !== undefined && { backgroundColor: shade },
                      isToday && { borderColor: tokens.gold, backgroundColor: shade ?? tokens.goldSoft },
                    ]}
                  >
                    <Text
                      style={[
                        styles.number,
                        typography.tabularNumsStyle,
                        text,
                        {
                          color: day.holiday ? tokens.roseText : isToday ? tokens.goldText : tokens.textPrimary,
                          fontWeight: day.holiday || isToday ? '700' : '500',
                        },
                      ]}
                    >
                      {day.dayNumber}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            {[0, 1].map((lane) => {
              const pieces = week.bars.filter((bar) => bar.lane === lane);
              return pieces.length === 0 ? null : (
                <View key={lane} style={styles.lane}>
                  {pieces.map((bar) => {
                    const accent = accentOf(bar);
                    const startDate = week.days[bar.col]?.date ?? model.month;
                    return (
                      <Pressable
                        key={bar.itemId}
                        {...({ title: bar.title } as object)}
                        accessibilityRole="button"
                        accessibilityLabel={`${bar.title}${bar.isTrip ? ', trip' : ''}, ${bar.span} ${bar.span === 1 ? 'day' : 'days'} this week`}
                        onPress={() => onDay(startDate)}
                        style={[
                          styles.bar,
                          webViewStyle({ cursor: 'pointer' }),
                          {
                            left: `${(bar.col / 7) * 100}%`,
                            width: `${(bar.span / 7) * 100}%`,
                            backgroundColor: fade(accent, 0.3),
                            borderColor: fade(accent, 0.75),
                          },
                        ]}
                      >
                        {bar.span * cellWidth >= BAR_TEXT_MIN_PX ? (
                          <Text numberOfLines={1} style={[styles.barText, text, { color: bar.isTrip ? tokens.goldText : tokens.textPrimary }]}>
                            {bar.title}
                          </Text>
                        ) : null}
                      </Pressable>
                    );
                  })}
                </View>
              );
            })}
            {week.extra > 0 ? (
              <Text
                accessibilityLabel={`${week.extra} more ${week.extra === 1 ? 'plan' : 'plans'} this week`}
                style={[styles.extra, typography.tabularNumsStyle, text, { color: tokens.textTertiary }]}
              >
                {`+${week.extra}`}
              </Text>
            ) : null}
          </View>
        ))}
      </View>
      {model.marks.length > 0 ? (
        <View style={styles.marks}>
          {model.marks.map((mark) => (
            <Pressable
              key={`${mark.itemId}-${mark.date}`}
              accessibilityRole="button"
              accessibilityLabel={`${spokenDay(mark.date)}, ${mark.title}`}
              onPress={() => onDay(mark.date)}
              style={[styles.mark, webViewStyle({ cursor: 'pointer' }), { borderLeftColor: mark.colorHex ? resolveThemeAccent(mark.colorHex, tokens) : tokens.gold }]}
            >
              <Text numberOfLines={1} style={[styles.markText, text, { color: tokens.textSecondary }]}>
                <Text style={[typography.tabularNumsStyle, { color: tokens.textPrimary, fontWeight: '600' }]}>{mark.dayNumber}</Text>
                {` ${mark.title}`}
              </Text>
            </Pressable>
          ))}
          {model.moreMarks > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${model.moreMarks} more in ${model.name}, open the month`}
              onPress={() => onMonth(model.month)}
              style={[styles.mark, webViewStyle({ cursor: 'pointer' }), { borderLeftColor: 'transparent' }]}
            >
              <Text style={[styles.markText, text, typography.tabularNumsStyle, { color: tokens.goldText }]}>{`+${model.moreMarks} more`}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 12, padding: 8, gap: 4 },
  nameRow: { minHeight: 28, justifyContent: 'center', alignSelf: 'flex-start' },
  name: { fontSize: 18, lineHeight: 22 },
  row: { flexDirection: 'row' },
  letter: { flex: 1, textAlign: 'center', fontSize: 9, fontWeight: '600', paddingBottom: 2 },
  week: { paddingBottom: 2 },
  cell: { flex: 1, minWidth: 0, height: 24, alignItems: 'center', justifyContent: 'center', borderRadius: 6, borderWidth: 1, borderColor: 'transparent' },
  number: { fontSize: 11 },
  lane: { height: 12, marginTop: 1 },
  bar: { position: 'absolute', top: 0, height: 12, borderWidth: 1, borderRadius: 4, justifyContent: 'center', paddingHorizontal: 3, overflow: 'hidden' },
  barText: { fontSize: 8.5, fontWeight: '600', lineHeight: 10 },
  extra: { fontSize: 9, textAlign: 'right', lineHeight: 11 },
  marks: { gap: 2, paddingTop: 2 },
  mark: { borderLeftWidth: 2, paddingLeft: 6, minHeight: 16, justifyContent: 'center' },
  markText: { fontSize: 11, lineHeight: 15 },
});
