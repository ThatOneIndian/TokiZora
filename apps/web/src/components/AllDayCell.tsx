import React from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions } from 'react-native';
import { switchOn, type CalendarItem } from '../bridge';
import { useEngine } from '../hooks/engineContext';
import { useTheme } from '../theme/ThemeContext';
import { allDayLimit, dayPhrase, splitAllDay, useAllDayOpened } from '../utils/allDayDrawer';
import { holidayLocalName, isBuiltInItem } from '../utils/builtInItems';
import { isRepeating, softEdge, softFill } from '../utils/soften';
import { copiesSpoken } from '../utils/copies';
import { isShownTentative, tentativeSpoken, tentativeSurface } from '../utils/tentative';
import { webViewStyle } from '../utils/webStyle';
import { CopyStrips } from './CopyStrips';
import { TentativeMark } from './TentativeMark';
import { shownTitle } from '../utils/shownTitle';

export interface AllDayCellProps {
  date: string;
  items: CalendarItem[];
  /** calendarId -> effective layer colour. */
  layerColors?: Record<string, string>;
  onSelectItem: (item: CalendarItem) => void;
}

/** One day's all-day items in the header row: a few, then "+N more" which opens the rest in place. */
export function AllDayCell({ date, items, layerColors, onSelectItem }: AllDayCellProps): React.ReactElement {
  const { tokens, typography } = useTheme();
  const { width } = useWindowDimensions();
  const { preferences } = useEngine();
  const soften = switchOn(preferences, 'softenRepeating');
  const [opened, setOpened] = useAllDayOpened(date);
  const closed = splitAllDay(items, allDayLimit(width));
  const shown = opened ? items : closed.shown;
  const { hidden } = closed;
  const day = dayPhrase(date);
  const toggle = (label: string, text: string, expanded: boolean): React.ReactElement => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      aria-expanded={expanded}
      hitSlop={{ top: 8, bottom: 8 }}
      onPress={() => setOpened(!expanded)}
      style={[styles.more, webViewStyle({ cursor: 'pointer' })]}
    >
      <Text style={[styles.moreText, typography.tabularNumsStyle, { fontFamily: typography.uiFont, color: tokens.goldText }]}>{text}</Text>
    </Pressable>
  );
  return (
    <>
      {shown.map((item) => (
        <Pressable
          key={item.id}
          {...({ dataSet: { eventCard: item.id } } as object)}
          accessibilityRole="button"
          accessibilityLabel={`${shownTitle(item)}${holidayLocalName(item) ? ` ${holidayLocalName(item)}` : ''}, all day${isBuiltInItem(item) ? ', read-only' : ''}${tentativeSpoken(item)}${copiesSpoken(item)}`}
          onPress={() => onSelectItem(item)}
          style={[
            styles.pill,
            webViewStyle({ cursor: 'pointer' }),
            {
              backgroundColor: soften && isRepeating(item) ? softFill(tokens.blueSoft) : tokens.blueSoft,
              borderColor: soften && isRepeating(item) ? softEdge(tokens.border) : tokens.border,
              borderLeftColor: layerColors?.[item.calendarId] ?? item.colorHex ?? tokens.blue,
            },
            isShownTentative(item) && styles.tentative,
            tentativeSurface(item, tokens.blueSoft, layerColors?.[item.calendarId] ?? item.colorHex ?? tokens.blue),
          ]}
        >
          <Text numberOfLines={1} style={[styles.text, { fontFamily: typography.uiFont, color: tokens.textPrimary }]}>
            {shownTitle(item)}
          </Text>
          <TentativeMark item={item} fontSize={11} lineHeight={14} />
          <CopyStrips item={item} />
          {holidayLocalName(item) ? (
            <Text
              numberOfLines={1}
              // @ts-expect-error `lang` is a DOM attribute react-native-web passes through.
              lang="ja"
              style={[styles.local, { fontFamily: typography.uiFont, color: tokens.textSecondary }]}
            >
              {holidayLocalName(item)}
            </Text>
          ) : null}
        </Pressable>
      ))}
      {hidden > 0
        ? opened
          ? toggle(`Show fewer all-day items on ${day}`, 'Show less', true)
          : toggle(`${hidden} more all-day items on ${day}`, `+${hidden} more`, false)
        : null}
    </>
  );
}

const styles = StyleSheet.create({
  pill: { paddingHorizontal: 7, paddingVertical: 3, borderRadius: 6, borderWidth: 1, borderLeftWidth: 3 },
  tentative: { flexDirection: 'row', alignItems: 'flex-start', gap: 3 },
  text: { fontSize: 11, fontWeight: '500', flexShrink: 1 },
  local: { fontSize: 9.5, lineHeight: 12 },
  more: { paddingHorizontal: 4, paddingVertical: 2 },
  moreText: { fontSize: 11, fontWeight: '600' },
});
