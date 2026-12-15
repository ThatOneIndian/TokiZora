import React, { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import type { LifeLog, LogHit } from '../bridge';
import { useEngine } from '../hooks/engineContext';
import { useModalLayer } from '../hooks/useModalLayer';
import { useTheme } from '../theme/ThemeContext';
import { hitSpoken, logSections } from '../utils/searchLog';
import { glassBlurStyle, webViewStyle } from '../utils/webStyle';
import { Backdrop, LayerModal } from './LayerModal';
import { SectionLabel } from './SheetKit';
import { shownTitle } from '../utils/shownTitle';

export interface SearchModalProps {
  visible: boolean;
  layerColors: Record<string, string>;
  onOpen: (hit: LogHit) => void;
  onClose: () => void;
}

export function SearchModal({ visible, layerColors, onOpen, onClose }: SearchModalProps): React.ReactElement {
  const { tokens, typography, isDark } = useTheme();
  const { ask, preferences } = useEngine();
  const { width } = useWindowDimensions();
  const layer = useModalLayer(visible);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<{ query: string; log: LifeLog | null }>({ query: '', log: null });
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
      setFound({ query: '', log: null });
      return undefined;
    }
    let stale = false;
    void ask({ method: 'searchLog', query: wanted, viewTz: preferences.viewTz }).then((log) => {
      if (!stale) {
        setFound({ query: wanted, log });
      }
    });
    return () => {
      stale = true;
    };
  }, [ask, preferences.viewTz, wanted]);

  const sections = logSections(found.log);
  const first = sections[0]?.hits[0];
  if (!visible) {
    return <></>;
  }

  const open = (hit: LogHit | undefined): void => {
    if (hit) {
      onClose();
      onOpen(hit);
    }
  };

  return (
    <LayerModal layer={layer} onClose={onClose}>
      <Backdrop label="Dismiss search" onClose={onClose} style={styles.backdrop}>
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
            onSubmitEditing={() => found.query === wanted && open(first)}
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
            {sections.map((section) => (
              <React.Fragment key={section.key}>
                <View style={styles.section}>
                  <SectionLabel>{section.title}</SectionLabel>
                </View>
                {section.hits.map((hit, i) => {
                  const lead = section.key === 'last' && i === 0;
                  const title = hit.item?.displayTitle ?? hit.title;
                  const color = hit.item ? (hit.item.colorHex ?? layerColors[hit.item.calendarId] ?? tokens.blue) : tokens.gold;
                  const when = [hit.when, hit.dateLabel].filter(Boolean).join(' · ');
                  return (
                    <Pressable
                      key={`${section.key}-${hit.item?.id ?? hit.note?.id}-${hit.date ?? i}`}
                      testID="search-hit"
                      accessibilityRole="button"
                      accessibilityLabel={hitSpoken(hit)}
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
                      <View style={[styles.bar, { backgroundColor: color }]} />
                      <View style={styles.hitText}>
                        {lead ? (
                          <Text
                            testID="search-lead"
                            style={[styles.lead, { fontFamily: typography.uiFont, color: tokens.goldText }]}
                          >
                            {hit.when}
                            <Text style={[styles.leadDate, typography.tabularNumsStyle, { color: tokens.textSecondary }]}>
                              {`  ${hit.dateLabel}`}
                            </Text>
                          </Text>
                        ) : null}
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.hitTitle,
                            hit.item?.isCompleted && styles.completed,
                            { fontFamily: typography.uiFont, color: tokens.textPrimary },
                          ]}
                        >
                          {title}
                        </Text>
                        {!lead && (when || hit.isRepeating) ? (
                          <Text
                            numberOfLines={1}
                            style={[
                              styles.hitTime,
                              typography.tabularNumsStyle,
                              { fontFamily: typography.uiFont, color: tokens.textSecondary },
                            ]}
                          >
                            {[when, hit.isRepeating && width >= 600 ? 'Repeats' : ''].filter(Boolean).join(' · ')}
                          </Text>
                        ) : null}
                      </View>
                    </Pressable>
                  );
                })}
              </React.Fragment>
            ))}
            {wanted && found.query === wanted && sections.length === 0 && (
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
      </Backdrop>
    </LayerModal>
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
  lead: { fontSize: 20, fontWeight: '700', lineHeight: 26 },
  leadDate: { fontSize: 13, fontWeight: '500' },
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
