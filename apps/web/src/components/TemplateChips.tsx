import React, { useEffect, useRef } from 'react';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import type { ItemTemplate } from '../bridge';
import { useTheme } from '../theme/ThemeContext';
import { templateToken, templatesForInput } from '../utils/templates';
import { webViewStyle } from '../utils/webStyle';

/** Puts the caret at the end of a text field that was just filled from outside. */
export function focusAtEnd(field: unknown, length: number): void {
  const el = field as { focus?: () => void; setSelectionRange?: (a: number, b: number) => void } | null;
  setTimeout(() => {
    el?.focus?.();
    el?.setSelectionRange?.(length, length);
  }, 0);
}

/** `onKeyPress` of the field above the chips: arrow down moves to the first one. */
export function chipsOnArrowDown(e: { nativeEvent: { key: string }; preventDefault: () => void }): void {
  const first = e.nativeEvent.key === 'ArrowDown' && document.querySelector<HTMLElement>('[data-testid="template-chips"] [role="button"]');
  if (first) {
    e.preventDefault();
    first.focus();
  }
}

/** Templates under a Quick Add field; a press fills the field with `/name `. Nothing when there is nothing to offer. */
export function TemplateChips({
  templates,
  input,
  onPick,
  onLeaveUp,
}: {
  templates: readonly ItemTemplate[] | null;
  input: string;
  onPick: (text: string) => void;
  /** Arrow up from the first row goes back to the field. */
  onLeaveUp?: () => void;
}): React.ReactElement | null {
  const { tokens, typography } = useTheme();
  const { width } = useWindowDimensions();
  const rowRef = useRef<View | null>(null);
  const shown = templatesForInput(templates ?? [], input);
  const isShown = shown.length > 0;
  const leaveUp = useRef(onLeaveUp);
  leaveUp.current = onLeaveUp;
  useEffect(() => {
    const row = rowRef.current as unknown as HTMLElement | null;
    if (!row) {
      return undefined;
    }
    const move = (event: KeyboardEvent): void => {
      const chips = Array.from(row.querySelectorAll<HTMLElement>('[role="button"]'));
      const at = chips.indexOf(document.activeElement as HTMLElement);
      const to: Record<string, number> = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: chips.length - 1 };
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        leaveUp.current?.();
      } else if (event.key in to && at >= 0) {
        event.preventDefault();
        chips[Math.min(Math.max(to[event.key], 0), chips.length - 1)]?.focus();
      }
    };
    row.addEventListener('keydown', move);
    return () => row.removeEventListener('keydown', move);
  }, [isShown]);
  if (!isShown) {
    return null;
  }
  return (
    <View
      ref={rowRef}
      testID="template-chips"
      accessibilityRole="toolbar"
      accessibilityLabel="Templates"
      style={styles.row}
    >
      {shown.map((t) => (
        <Pressable
          key={t.id}
          testID={`template-chip-${t.id}`}
          accessibilityRole="button"
          accessibilityLabel={`Use template ${t.name}`}
          onPress={() => onPick(templateToken(t.name))}
          style={({ pressed }) => [
            styles.chip,
            webViewStyle({ cursor: 'pointer' }),
            {
              minHeight: width < 600 ? 44 : 34,
              backgroundColor: tokens.goldSoft,
              borderColor: tokens.border,
              opacity: pressed ? 0.8 : 1,
            },
          ]}
        >
          <Text style={[styles.text, { fontFamily: typography.uiFont, color: tokens.goldText }]}>
            {`/${t.name}`}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { paddingHorizontal: 12, borderRadius: 999, borderWidth: 1, justifyContent: 'center' },
  text: { fontSize: 12.5, fontWeight: '600' },
});
