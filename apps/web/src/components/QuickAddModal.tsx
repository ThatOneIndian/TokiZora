import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import type {
  CalendarItem,
  ParsedQuickAdd,
  ParsedTokenKind,
} from '../bridge';
import { useAnswer } from '../hooks/engineContext';
import { useModalLayer } from '../hooks/useModalLayer';
import { useTheme } from '../theme/ThemeContext';
import {
  createItemId,
  formatFixedUtcInTimezone,
  getTimezoneOption,
} from '../utils/dates';
import { isShownTentative } from '../utils/tentative';
import { glassBlurStyle, webViewStyle } from '../utils/webStyle';
import { Backdrop, LayerModal } from './LayerModal';
import { TemplateChips, chipsOnArrowDown, focusAtEnd } from './TemplateChips';
import { bucketWords } from '../utils/taskBuckets';

export interface QuickAddModalProps {
  visible: boolean;
  viewTz: string;
  secondaryTimeZones?: string[];
  parseQuickAdd: (
    input: string,
    entryTz?: string,
  ) => ParsedQuickAdd | null | Promise<ParsedQuickAdd | null>;
  onCommit: (item: CalendarItem) => void;
  onClose: () => void;
}

const EXAMPLE_PROMPTS = [
  'Dentist Thu 2pm 1h +25m drive floating',
  'task Finish lab report 45m tomorrow 10am',
  'tbd Dinner with Sam next week',
  'trip: Kyoto Architecture Sprint Dec 14-18',
  'Yoga every Tue, Thu 6 pm until Apr 30',
] as const;

function resolveTokenColors(
  kind: ParsedTokenKind,
  tokens: ReturnType<typeof useTheme>['tokens'],
): { bg: string; fg: string } {
  switch (kind) {
    case 'date':
    case 'time':
    case 'duration':
      return { bg: tokens.blueSoft, fg: tokens.blue };
    case 'buffer':
      return { bg: tokens.tealSoft, fg: tokens.teal };
    case 'timeMode':
    case 'repeat':
      return { bg: tokens.goldSoft, fg: tokens.gold };
    case 'template':
      return { bg: tokens.goldSoft, fg: tokens.goldText };
    case 'kind':
      return { bg: tokens.roseSoft, fg: tokens.rose };
    case 'location':
      return { bg: tokens.surface, fg: tokens.textSecondary };
    case 'title':
    default:
      return { bg: tokens.surface, fg: tokens.textPrimary };
  }
}

export function QuickAddModal({
  visible,
  viewTz,
  secondaryTimeZones = [],
  parseQuickAdd,
  onCommit,
  onClose,
}: QuickAddModalProps): React.ReactElement {
  const { tokens, typography, isDark } = useTheme();
  const layer = useModalLayer(visible);
  const [input, setInput] = useState('');
  const [entryTz, setEntryTz] = useState(viewTz);
  const inputRef = useRef<TextInput | null>(null);
  const templates = useAnswer(visible ? { method: 'listTemplates' } : null);

  const entryTzOptions = useMemo(() => {
    const unique: string[] = [viewTz];
    for (const sec of secondaryTimeZones) {
      if (!unique.includes(sec)) {
        unique.push(sec);
      }
    }
    return unique;
  }, [viewTz, secondaryTimeZones]);

  useEffect(() => {
    if (visible) {
      setEntryTz(viewTz);
      const timer = setTimeout(() => {
        inputRef.current?.focus();
      }, 30);
      return () => clearTimeout(timer);
    }
    setInput('');
    return undefined;
  }, [visible, viewTz]);

  const [parsed, setParsed] = useState<ParsedQuickAdd | null>(null);

  useEffect(() => {
    const trimmed = input.trim();
    if (!trimmed) {
      setParsed(null);
      return;
    }
    let cancelled = false;
    const result = parseQuickAdd(trimmed, entryTz);
    if (result && typeof (result as Promise<ParsedQuickAdd | null>).then === 'function') {
      (result as Promise<ParsedQuickAdd | null>)
        .then((resolved) => {
          if (!cancelled) {
            setParsed(resolved);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setParsed(null);
          }
        });
    } else {
      setParsed(result as ParsedQuickAdd | null);
    }
    return () => {
      cancelled = true;
    };
  }, [input, parseQuickAdd, entryTz]);

  const highlightTokens = useMemo(
    () => (parsed ? parsed.tokens.filter((t) => t.kind !== 'title') : []),
    [parsed],
  );

  /** The save that is waiting for its text to be read; closing the dialog drops it. */
  const saving = useRef<object | null>(null);
  useEffect(() => {
    saving.current = null;
  }, [visible]);

  // Reads the text again instead of using the preview, which can still be of the text before the last keys.
  const handleCommit = async (): Promise<void> => {
    const text = input.trim();
    if (!text || saving.current) {
      return;
    }
    const mine = {};
    saving.current = mine;
    const result = await Promise.resolve(parseQuickAdd(text, entryTz)).catch(() => null);
    if (saving.current !== mine) {
      return;
    }
    saving.current = null;
    if (!result || !result.draft.title.trim()) {
      return;
    }
    onCommit({
      ...result.draft,
      id: result.draft.id ? `${result.draft.id}-${createItemId('qa')}` : createItemId('qa'),
    });
    setInput('');
    onClose();
  };

  if (!visible) {
    return <></>;
  }

  const draft = parsed?.draft;
  const isFloating = draft?.timeMode.kind === 'floatingLocal';
  const totalBuffers = draft
    ? draft.buffers.prepMin + draft.buffers.travelMin + draft.buffers.recoveryMin
    : 0;

  return (
    <LayerModal visible={visible} layer={layer} onClose={onClose}>
      <Backdrop label="Dismiss quick add" onClose={onClose} style={styles.backdrop}>
        <View
          style={[
            styles.card,
            glassBlurStyle(),
            webViewStyle({
              boxShadow: isDark
                ? '0 24px 64px rgba(0, 0, 0, 0.65)'
                : '0 20px 48px rgba(20, 22, 43, 0.18)',
            }),
            {
              backgroundColor: tokens.glassStrong,
              borderColor: tokens.borderHover,
            },
          ]}
        >
          {/* Top Header */}
          <View style={styles.headerRow}>
            <View style={styles.titleRow}>
              <Text style={[styles.sparkle, { color: tokens.goldText }]}>✦</Text>
              <Text
                style={[
                  styles.heading,
                  { fontFamily: typography.uiFont, color: tokens.textPrimary },
                ]}
              >
                Quick Add
              </Text>
              {entryTzOptions.length > 1 ? (
                <View style={styles.entryTzRow}>
                  <Text
                    style={[
                      styles.tzTag,
                      { fontFamily: typography.uiFont, color: tokens.textTertiary },
                    ]}
                  >
                    in
                  </Text>
                  {entryTzOptions.map((tz) => {
                    const opt = getTimezoneOption(tz);
                    const active = tz === entryTz;
                    return (
                      <Pressable
                        key={tz}
                        accessibilityRole="button"
                        accessibilityLabel={`Parse quick add in ${opt.label}`}
                        onPress={() => setEntryTz(tz)}
                        style={[
                          styles.entryTzPill,
                          webViewStyle({ cursor: 'pointer' }),
                          {
                            backgroundColor: active
                              ? tz === viewTz
                                ? tokens.goldSoft
                                : tokens.tealSoft
                              : tokens.surface,
                            borderColor: active
                              ? tz === viewTz
                                ? tokens.gold
                                : tokens.teal
                              : tokens.border,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.entryTzPillText,
                            {
                              fontFamily: typography.uiFont,
                              color: active
                                ? tz === viewTz
                                  ? tokens.goldText
                                  : tokens.tealText
                                : tokens.textSecondary,
                            },
                          ]}
                        >
                          {opt.shortLabel}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              ) : (
                <Text
                  style={[
                    styles.tzTag,
                    { fontFamily: typography.uiFont, color: tokens.textTertiary },
                  ]}
                >
                  in {viewTz}
                </Text>
              )}
            </View>
            <View
              style={[
                styles.escBadge,
                { backgroundColor: tokens.surface, borderColor: tokens.border },
              ]}
            >
              <Text
                style={[
                  styles.escText,
                  { fontFamily: typography.uiFont, color: tokens.textTertiary },
                ]}
              >
                ESC
              </Text>
            </View>
          </View>

          {/* Input */}
          <View
            style={[
              styles.inputBox,
              {
                backgroundColor: tokens.surface,
                borderColor: input.trim() ? tokens.gold : tokens.border,
              },
            ]}
          >
            <TextInput
              ref={inputRef}
              value={input}
              onChangeText={setInput}
              onSubmitEditing={handleCommit}
              onKeyPress={chipsOnArrowDown}
              placeholder="Dentist Thu 2pm 1h +25m drive floating"
              placeholderTextColor={tokens.textTertiary}
              autoFocus
              style={[
                styles.input,
                webViewStyle({ outlineStyle: 'none' }),
                {
                  fontFamily: typography.uiFont,
                  color: tokens.textPrimary,
                },
              ]}
            />
          </View>

          <TemplateChips
            templates={templates}
            input={input}
            onPick={(text) => {
              setInput(text);
              focusAtEnd(inputRef.current, text.length);
            }}
            onLeaveUp={() => inputRef.current?.focus()}
          />

          {/* Live Parsed Token Chips */}
          {highlightTokens.length > 0 && (
            <View style={styles.chipsWrap}>
              {highlightTokens.map((tok, idx) => {
                const colors = resolveTokenColors(tok.kind, tokens);
                return (
                  <View
                    key={`${tok.kind}-${tok.startIndex}-${idx}`}
                    style={[
                      styles.tokenChip,
                      {
                        backgroundColor: colors.bg,
                        borderColor: tokens.border,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.tokenKind,
                        { fontFamily: typography.uiFont, color: colors.fg },
                      ]}
                    >
                      {tok.kind.toUpperCase()}
                    </Text>
                    <Text
                      style={[
                        styles.tokenLabel,
                        typography.tabularNumsStyle,
                        {
                          fontFamily: typography.uiFont,
                          color: tokens.textPrimary,
                        },
                      ]}
                    >
                      {tok.label}
                    </Text>
                  </View>
                );
              })}
            </View>
          )}

          {/* Live Preview Card */}
          {parsed && draft && (
            <View
              style={[
                styles.previewCard,
                {
                  backgroundColor: tokens.surface,
                  borderColor: tokens.border,
                  borderLeftColor: isFloating ? tokens.teal : tokens.blue,
                },
              ]}
            >
              <View style={styles.previewTop}>
                <Text
                  style={[
                    styles.previewTitle,
                    {
                      fontFamily: typography.uiFont,
                      color: tokens.textPrimary,
                    },
                  ]}
                >
                  {draft.title || 'Untitled item'}
                </Text>
                <View style={styles.previewBadges}>
                  <View
                    style={[
                      styles.modeChip,
                      {
                        backgroundColor: isFloating
                          ? tokens.tealSoft
                          : tokens.blueSoft,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.modeChipText,
                        {
                          fontFamily: typography.uiFont,
                          color: isFloating ? tokens.tealText : tokens.blueText,
                        },
                      ]}
                    >
                      {draft.timeMode.kind === 'unscheduled'
                        ? (bucketWords(draft.bucket)?.toUpperCase() ?? 'UNSCHEDULED')
                        : draft.timeMode.kind === 'allDay'
                          ? 'ALL DAY'
                          : isFloating
                            ? 'FLOATING'
                            : 'FIXED UTC'}
                    </Text>
                  </View>
                  {isShownTentative(draft) ? (
                    <View style={[styles.modeChip, { backgroundColor: tokens.surface }]}>
                      <Text
                        style={[styles.modeChipText, { fontFamily: typography.uiFont, color: tokens.textSecondary }]}
                      >
                        TENTATIVE
                      </Text>
                    </View>
                  ) : null}
                  <View
                    style={[
                      styles.modeChip,
                      { backgroundColor: tokens.goldSoft },
                    ]}
                  >
                    <Text
                      style={[
                        styles.modeChipText,
                        { fontFamily: typography.uiFont, color: tokens.goldText },
                      ]}
                    >
                      {draft.kind.toUpperCase()}
                    </Text>
                  </View>
                </View>
              </View>

              <Text
                style={[
                  styles.previewSummary,
                  typography.tabularNumsStyle,
                  {
                    fontFamily: typography.uiFont,
                    color: tokens.textSecondary,
                  },
                ]}
              >
                {parsed.summary}
              </Text>

              {draft.timeMode.kind === 'fixedUtc' &&
                entryTzOptions.length > 1 && (
                  <View style={styles.crossTzRow}>
                    {entryTzOptions
                      .filter((tz) => tz !== entryTz)
                      .map((otherTz) => {
                        const converted = formatFixedUtcInTimezone(
                          draft.timeMode,
                          otherTz,
                        );
                        if (!converted) {
                          return null;
                        }
                        return (
                          <Text
                            key={otherTz}
                            style={[
                              styles.crossTzText,
                              typography.tabularNumsStyle,
                              {
                                fontFamily: typography.uiFont,
                                color: tokens.tealText,
                              },
                            ]}
                          >
                            → {converted}
                          </Text>
                        );
                      })}
                  </View>
                )}

              {totalBuffers > 0 && (
                <View style={styles.buffersSummaryRow}>
                  {draft.buffers.prepMin > 0 && (
                    <Text
                      style={[
                        styles.bufItem,
                        typography.tabularNumsStyle,
                        { fontFamily: typography.uiFont, color: tokens.goldText },
                      ]}
                    >
                      +{draft.buffers.prepMin}m prep
                    </Text>
                  )}
                  {draft.buffers.travelMin > 0 && (
                    <Text
                      style={[
                        styles.bufItem,
                        typography.tabularNumsStyle,
                        { fontFamily: typography.uiFont, color: tokens.tealText },
                      ]}
                    >
                      +{draft.buffers.travelMin}m travel
                    </Text>
                  )}
                  {draft.buffers.recoveryMin > 0 && (
                    <Text
                      style={[
                        styles.bufItem,
                        typography.tabularNumsStyle,
                        { fontFamily: typography.uiFont, color: tokens.blueText },
                      ]}
                    >
                      +{draft.buffers.recoveryMin}m recovery
                    </Text>
                  )}
                </View>
              )}
            </View>
          )}

          {parsed?.warnings?.map((warning) => (
            <Text
              key={warning}
              testID="quick-add-warning"
              accessibilityLiveRegion="polite"
              style={[
                styles.previewSummary,
                typography.tabularNumsStyle,
                { fontFamily: typography.uiFont, color: tokens.coralText },
              ]}
            >
              {warning}
            </Text>
          ))}

          {/* Example Chips when empty */}
          {!input.trim() && (
            <View style={styles.examplesSection}>
              <Text
                style={[
                  styles.examplesLabel,
                  { fontFamily: typography.uiFont, color: tokens.textTertiary },
                ]}
              >
                TRY AN EXAMPLE
              </Text>
              <View style={styles.examplesWrap}>
                {EXAMPLE_PROMPTS.map((sample) => (
                  <Pressable
                    key={sample}
                    accessibilityRole="button"
                    onPress={() => setInput(sample)}
                    style={({ pressed }) => [
                      styles.exampleChip,
                      webViewStyle({ cursor: 'pointer' }),
                      {
                        backgroundColor: tokens.surface,
                        borderColor: tokens.border,
                      },
                      pressed && { opacity: 0.75 },
                    ]}
                  >
                    <Text
                      style={[
                        styles.exampleText,
                        {
                          fontFamily: typography.uiFont,
                          color: tokens.textSecondary,
                        },
                      ]}
                    >
                      {sample}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
          )}

          {/* Footer Actions */}
          <View style={styles.footer}>
            <Pressable
              accessibilityRole="button"
              onPress={onClose}
              style={[
                styles.cancelBtn,
                webViewStyle({ cursor: 'pointer' }),
                { borderColor: tokens.border },
              ]}
            >
              <Text
                style={[
                  styles.cancelText,
                  {
                    fontFamily: typography.uiFont,
                    color: tokens.textSecondary,
                  },
                ]}
              >
                Cancel
              </Text>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Add to Calendar"
              disabled={!parsed || !parsed.draft.title.trim()}
              onPress={handleCommit}
              style={({ pressed }) => [
                styles.commitBtn,
                webViewStyle({
                  cursor:
                    parsed && parsed.draft.title.trim()
                      ? 'pointer'
                      : 'not-allowed',
                }),
                {
                  backgroundColor: tokens.gold,
                  opacity:
                    !parsed || !parsed.draft.title.trim()
                      ? 0.4
                      : pressed
                        ? 0.85
                        : 1,
                },
              ]}
            >
              <Text
                style={[
                  styles.commitText,
                  { fontFamily: typography.uiFont, color: tokens.sky },
                ]}
              >
                Add to Calendar ↵
              </Text>
            </Pressable>
          </View>
        </View>
      </Backdrop>
    </LayerModal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(6, 7, 16, 0.62)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  card: {
    width: '100%',
    maxWidth: 620,
    borderRadius: 16,
    borderWidth: 1,
    padding: 18,
    gap: 14,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sparkle: {
    fontSize: 15,
  },
  heading: {
    fontSize: 16,
    fontWeight: '600',
  },
  tzTag: {
    fontSize: 12,
  },
  entryTzRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  entryTzPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
  },
  entryTzPillText: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.3,
  },
  crossTzRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  crossTzText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  escBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
  },
  escText: {
    fontSize: 10,
    fontWeight: '600',
  },
  inputBox: {
    borderRadius: 12,
    borderWidth: 1.5,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  input: {
    fontSize: 16,
    fontWeight: '500',
  },
  chipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  tokenChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 7,
    borderWidth: 1,
  },
  tokenKind: {
    fontSize: 9.5,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  tokenLabel: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  previewCard: {
    borderRadius: 10,
    borderWidth: 1,
    borderLeftWidth: 3,
    padding: 12,
    gap: 6,
  },
  previewTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    flexWrap: 'wrap',
  },
  previewTitle: {
    fontSize: 15,
    fontWeight: '600',
  },
  previewBadges: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  modeChip: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 5,
  },
  modeChipText: {
    fontSize: 9.5,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  previewSummary: {
    fontSize: 12,
  },
  buffersSummaryRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  bufItem: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  examplesSection: {
    gap: 8,
  },
  examplesLabel: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  examplesWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  exampleChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  exampleText: {
    fontSize: 12,
  },
  footer: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: 10,
    paddingTop: 2,
  },
  cancelBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 9,
    borderWidth: 1,
  },
  cancelText: {
    fontSize: 13,
    fontWeight: '500',
  },
  commitBtn: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 9,
  },
  commitText: {
    fontSize: 13,
    fontWeight: '700',
  },
});
