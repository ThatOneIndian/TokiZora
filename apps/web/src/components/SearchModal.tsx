import React, { useEffect, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import type { SearchHit } from '../bridge';
import { useModalLayer } from '../hooks/useModalLayer';
import { useTheme } from '../theme/ThemeContext';
import { formatDayHeaderParts } from '../utils/dates';
import { extractEditableDates } from '../utils/inspector';
import { glassBlurStyle, webViewStyle } from '../utils/webStyle';
import { SectionLabel } from './SheetKit';

export interface SearchModalProps {
  visible: boolean;
  viewTz: string;
  todayDateStr: string;
  layerColors: Record<string, string>;
  search: (query: string) => Promise<SearchHit[]>;
  onOpen: (hit: SearchHit) => void;
  onClose: () => void;
}

/** "Tue 15 Dec · 09:00–10:00", with the year when it is not this one. */
export function describeHitTime(hit: SearchHit, viewTz: string, todayDateStr: string): string {
  if (!hit.date) {
    return 'No date';
  }
  const { weekdayShort, dayNumber, monthShort } = formatDayHeaderParts(hit.date);
  const year = hit.date.slice(0, 4);
  const day = `${weekdayShort} ${dayNumber} ${monthShort}${year === todayDateStr.slice(0, 4) ? '' : ` ${year}`}`;
  const { scheduleKind, startTimeStr, endTimeStr } = extractEditableDates(
    hit.item.timeMode,
    viewTz,
    hit.date,
  );
  return `${day} · ${scheduleKind === 'allDay' ? 'All day' : `${startTimeStr}–${endTimeStr}`}`;
}

function sectionOf(hit: SearchHit): string {
  return !hit.date ? 'No date' : hit.isPast ? 'Earlier' : 'Coming up';
}

export function SearchModal({
  visible,
  viewTz,
  todayDateStr,
  layerColors,
  search,
  onOpen,
  onClose,
}: SearchModalProps): React.ReactElement {
  const { tokens, typography, isDark } = useTheme();
  const layer = useModalLayer(visible);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<{ query: string; hits: SearchHit[] }>({ query: '', hits: [] });
  const inputRef = useRef<TextInput | null>(null);

  useEffect(() => {
    if (!visible) {
      setQuery('');
      return undefined;
    }
    const timer = setTimeout(() => inputRef.current?.focus(), 30);
    return () => clearTimeout(timer);
  }, [visible]);

  const wanted = query.trim();
  useEffect(() => {
    if (!wanted) {
      setFound({ query: '', hits: [] });
      return undefined;
    }
    let stale = false;
    void search(wanted).then((hits) => {
      if (!stale) {
        setFound({ query: wanted, hits });
      }
    });
    return () => {
      stale = true;
    };
  }, [search, wanted]);

  if (!visible) {
    return <></>;
  }

  const open = (hit: SearchHit | undefined): void => {
    if (hit) {
      onClose();
      onOpen(hit);
    }
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={layer.guardClose(onClose)}>
      <View style={styles.backdrop}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Dismiss search"
          onPress={onClose}
          style={StyleSheet.absoluteFill}
        />
        <View
          testID="search-panel"
          style={[
            styles.card,
            glassBlurStyle(),
            webViewStyle({
              boxShadow: isDark
                ? '0 24px 64px rgba(0, 0, 0, 0.65)'
                : '0 20px 48px rgba(20, 22, 43, 0.18)',
            }),
            {
              backgroundColor: isDark ? tokens.glassStrong : tokens.elevated,
              borderColor: tokens.borderHover,
            },
          ]}
        >
          <TextInput
            ref={inputRef}
            testID="search-input"
            value={query}
            onChangeText={setQuery}
            onSubmitEditing={() => found.query === wanted && open(found.hits[0])}
            placeholder="Search titles, places and notes"
            placeholderTextColor={tokens.textTertiary}
            accessibilityLabel="Search"
            style={[
              styles.input,
              webViewStyle({ outlineStyle: 'none' }),
              {
                backgroundColor: tokens.surface,
                borderColor: tokens.borderHover,
                color: tokens.textPrimary,
                fontFamily: typography.uiFont,
              },
            ]}
          />
          <ScrollView style={styles.results} keyboardShouldPersistTaps="handled">
            {found.hits.map((hit, i) => (
              <React.Fragment key={hit.item.id}>
                {(i === 0 || sectionOf(found.hits[i - 1]) !== sectionOf(hit)) && (
                  <View style={styles.section}>
                    <SectionLabel>{sectionOf(hit)}</SectionLabel>
                  </View>
                )}
                <Pressable
                  testID="search-hit"
                  accessibilityRole="button"
                  accessibilityLabel={`${hit.item.title}, ${describeHitTime(hit, viewTz, todayDateStr)}`}
                  onPress={() => open(hit)}
                  style={(state) => [
                    styles.hit,
                    webViewStyle({ cursor: 'pointer' }),
                    (state.pressed ||
                      (state as { hovered?: boolean }).hovered ||
                      (state as { focused?: boolean }).focused) && {
                      backgroundColor: tokens.surface,
                    },
                  ]}
                >
                  <View
                    style={[
                      styles.bar,
                      {
                        backgroundColor:
                          hit.item.colorHex ?? layerColors[hit.item.calendarId] ?? tokens.blue,
                      },
                    ]}
                  />
                  <View style={styles.hitText}>
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.hitTitle,
                        hit.item.isCompleted && styles.completed,
                        { fontFamily: typography.uiFont, color: tokens.textPrimary },
                      ]}
                    >
                      {hit.item.title}
                    </Text>
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.hitTime,
                        typography.tabularNumsStyle,
                        { fontFamily: typography.uiFont, color: tokens.textSecondary },
                      ]}
                    >
                      {describeHitTime(hit, viewTz, todayDateStr)}
                      {hit.isRepeating ? ' · ↻' : ''}
                      {hit.item.location.trim() ? ` · ${hit.item.location.trim()}` : ''}
                    </Text>
                  </View>
                </Pressable>
              </React.Fragment>
            ))}
            {wanted && found.query === wanted && found.hits.length === 0 && (
              <Text
                style={[
                  styles.empty,
                  { fontFamily: typography.editorialFont, color: tokens.textSecondary },
                ]}
              >
                Nothing found for “{wanted}”
              </Text>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    alignItems: 'center',
    paddingTop: '12vh' as unknown as number,
    paddingHorizontal: 16,
    backgroundColor: 'rgba(6, 7, 16, 0.55)',
  },
  card: {
    width: '100%',
    maxWidth: 560,
    maxHeight: '70vh' as unknown as number,
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
  },
  input: {
    minHeight: 44,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 14,
    fontSize: 16,
  },
  results: {
    flexShrink: 1,
  },
  section: {
    paddingTop: 14,
    paddingBottom: 4,
    paddingHorizontal: 8,
  },
  hit: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 48,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 10,
  },
  bar: {
    width: 3,
    alignSelf: 'stretch',
    borderRadius: 2,
  },
  hitText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  hitTitle: {
    fontSize: 14,
    fontWeight: '600',
  },
  hitTime: {
    fontSize: 12,
  },
  completed: {
    textDecorationLine: 'line-through',
    opacity: 0.7,
  },
  empty: {
    fontSize: 22,
    textAlign: 'center',
    paddingVertical: 28,
  },
});
