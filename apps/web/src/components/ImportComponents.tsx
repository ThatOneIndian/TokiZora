import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../theme/ThemeContext';
import {
  formatImportCounts,
  formatImportHeadline,
  ICS_HELP_TEXT,
  type ImportReport,
} from '../utils/icsImport';
import { glassBlurStyle, webViewStyle } from '../utils/webStyle';
import { ChipButton, SectionLabel, Sheet } from './SheetKit';

export interface ImportResultSheetProps {
  report: ImportReport | null;
  canUndo: boolean;
  onUndo: () => void;
  onClose: () => void;
}

export function ImportResultSheet({
  report,
  canUndo,
  onUndo,
  onClose,
}: ImportResultSheetProps): React.ReactElement {
  const { tokens, typography } = useTheme();
  const [showWarnings, setShowWarnings] = useState(false);
  const hasWarnings = !!report && report.warnings.length > 0;

  return (
    <Sheet
      visible={report !== null}
      title="Import summary"
      subtitle={report ? report.fileName : undefined}
      onClose={onClose}
      testID="import-result-sheet"
      footer={
        <>
          {report && !report.noChanges && canUndo ? (
            <ChipButton
              testID="import-undo"
              label="Undo import"
              accessibilityLabel="Undo this import"
              tone="gold"
              onPress={() => {
                onUndo();
                onClose();
              }}
            />
          ) : null}
          <ChipButton label="Done" tone="neutral" onPress={onClose} />
        </>
      }
    >
      {report ? (
        <>
          <View
            style={[
              styles.card,
              { backgroundColor: tokens.glass, borderColor: tokens.border },
            ]}
          >
            <Text
              style={[
                styles.headline,
                { fontFamily: typography.uiFont, color: tokens.textPrimary },
              ]}
            >
              {formatImportHeadline(report)}
            </Text>
            <Text
              testID="import-counts"
              style={[
                styles.counts,
                typography.tabularNumsStyle,
                { fontFamily: typography.uiFont, color: tokens.goldText },
              ]}
            >
              {formatImportCounts(report)}
            </Text>
            <Text
              style={[
                styles.note,
                { fontFamily: typography.uiFont, color: tokens.textSecondary },
              ]}
            >
              {report.noChanges
                ? 'Nothing new in this file, so your calendar is unchanged.'
                : 'Imported events live on their own calendar. Turn it off or recolour it in Calendars.'}
            </Text>
          </View>

          {hasWarnings ? (
            <View style={styles.warnWrap}>
              <SectionLabel>Warnings</SectionLabel>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: showWarnings }}
                accessibilityLabel={`${showWarnings ? 'Hide' : 'Show'} ${report.warnings.length} import warnings`}
                onPress={() => setShowWarnings((v) => !v)}
                style={[
                  styles.warnHeader,
                  webViewStyle({ cursor: 'pointer' }),
                  { backgroundColor: tokens.coralSoft, borderColor: tokens.coral },
                ]}
              >
                <Text
                  style={[
                    styles.warnTitle,
                    typography.tabularNumsStyle,
                    { fontFamily: typography.uiFont, color: tokens.coralText },
                  ]}
                >
                  {report.warnings.length}{' '}
                  {report.warnings.length === 1 ? 'thing' : 'things'} to review
                </Text>
                <Text style={[styles.warnChevron, { color: tokens.coralText }]}>
                  {showWarnings ? '▴' : '▾'}
                </Text>
              </Pressable>
              {showWarnings
                ? report.warnings.map((w, i) => (
                    <View
                      key={`${w.uid}-${i}`}
                      style={[
                        styles.warnRow,
                        { borderColor: tokens.border, backgroundColor: tokens.surface },
                      ]}
                    >
                      <Text
                        style={[
                          styles.warnText,
                          { fontFamily: typography.uiFont, color: tokens.coralText },
                        ]}
                      >
                        {w.message}
                      </Text>
                      {w.uid ? (
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.warnUid,
                            { fontFamily: typography.uiFont, color: tokens.textTertiary },
                          ]}
                        >
                          {w.uid}
                        </Text>
                      ) : null}
                    </View>
                  ))
                : null}
            </View>
          ) : null}
        </>
      ) : null}
    </Sheet>
  );
}

/** Calm full-window overlay shown while a file is dragged over the app. */
export function IcsDropOverlay({ visible }: { visible: boolean }): React.ReactElement {
  const { tokens, typography, isDark } = useTheme();
  if (!visible) {
    return <></>;
  }
  return (
    <View
      pointerEvents="none"
      accessibilityRole="alert"
      accessibilityLabel="Drop an .ics file to import it"
      style={[
        styles.dropRoot,
        glassBlurStyle(),
        webViewStyle({ position: 'fixed' }),
        { backgroundColor: isDark ? 'rgba(11, 12, 26, 0.72)' : 'rgba(246, 245, 240, 0.78)' },
      ]}
    >
      <View
        style={[
          styles.dropCard,
          webViewStyle({ borderStyle: 'dashed' }),
          { borderColor: tokens.gold, backgroundColor: tokens.glassStrong },
        ]}
      >
        <Text style={[styles.dropGlyph, { color: tokens.goldText }]}>✦</Text>
        <Text
          style={[
            styles.dropTitle,
            { fontFamily: typography.editorialFont, color: tokens.textPrimary },
          ]}
        >
          Drop to import
        </Text>
        <Text
          style={[
            styles.dropBody,
            { fontFamily: typography.uiFont, color: tokens.textSecondary },
          ]}
        >
          {ICS_HELP_TEXT}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 14, padding: 16, gap: 8 },
  headline: { fontSize: 16, fontWeight: '600' },
  counts: { fontSize: 14, fontWeight: '600' },
  note: { fontSize: 12.5, lineHeight: 18 },
  warnWrap: { gap: 8 },
  warnHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  warnTitle: { fontSize: 13, fontWeight: '600' },
  warnChevron: { fontSize: 13 },
  warnRow: { borderWidth: 1, borderRadius: 10, padding: 10, gap: 3 },
  warnText: { fontSize: 12.5, lineHeight: 17 },
  warnUid: { fontSize: 11 },
  dropRoot: {
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 200,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  dropCard: {
    maxWidth: 460,
    width: '100%',
    borderWidth: 2,
    borderRadius: 20,
    padding: 28,
    alignItems: 'center',
    gap: 10,
  },
  dropGlyph: { fontSize: 22 },
  dropTitle: { fontSize: 30, fontWeight: '500' },
  dropBody: { fontSize: 13, lineHeight: 19, textAlign: 'center' },
});
