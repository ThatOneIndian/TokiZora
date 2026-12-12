import React, { useEffect, useRef } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { useModalLayer } from '../hooks/useModalLayer';
import { useTheme } from '../theme/ThemeContext';
import { SheetToastDock } from './SheetToast';
import { planSheetLayout } from '../utils/sheetLayout';
import { glassBlurStyle, webViewStyle } from '../utils/webStyle';

export interface SheetProps {
  visible: boolean;
  title: string;
  subtitle?: string;
  /** Shows a back chevron instead of nothing on the left of the title. */
  onBack?: () => void;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  testID?: string;
}

/**
 * Hoshizora side sheet (desktop) / full-screen sheet (375px). Esc closes through the Modal's
 * `onRequestClose`; focus lands on the close button when it opens.
 */
export function Sheet({
  visible,
  title,
  subtitle,
  onBack,
  onClose,
  children,
  footer,
  testID,
}: SheetProps): React.ReactElement {
  const { tokens, typography, isDark } = useTheme();
  const { width } = useWindowDimensions();
  const layout = planSheetLayout(width);
  const closeRef = useRef<View | null>(null);
  const layer = useModalLayer(visible);

  useEffect(() => {
    if (!visible) {
      return;
    }
    const timer = setTimeout(() => {
      (closeRef.current as unknown as { focus?: () => void } | null)?.focus?.();
    }, 40);
    return () => clearTimeout(timer);
  }, [visible, title]);

  if (!visible) {
    return <></>;
  }

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={layer.guardClose(onClose)}
    >
      <View style={[styles.backdrop, layout.fullScreen && styles.backdropFull]}>
        {!layout.fullScreen && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Dismiss ${title}`}
            onPress={onClose}
            style={StyleSheet.absoluteFill}
          />
        )}
        <View
          testID={testID}
          accessibilityRole="none"
          accessibilityLabel={title}
          style={[
            styles.panel,
            glassBlurStyle(),
            layout.fullScreen
              ? styles.panelFull
              : { width: layout.width as number, borderLeftWidth: 1 },
            webViewStyle({
              boxShadow: isDark
                ? '-16px 0 48px rgba(0, 0, 0, 0.55)'
                : '-12px 0 36px rgba(20, 22, 43, 0.16)',
            }),
            {
              backgroundColor: isDark ? tokens.glassStrong : tokens.elevated,
              borderLeftColor: tokens.borderHover,
            },
          ]}
        >
          <View style={[styles.header, { borderBottomColor: tokens.border }]}>
            <View style={styles.headerLeft}>
              {onBack ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Back"
                  onPress={onBack}
                  style={[
                    styles.iconBtn,
                    webViewStyle({ cursor: 'pointer' }),
                    { borderColor: tokens.border },
                  ]}
                >
                  <Text style={[styles.iconGlyph, { color: tokens.textSecondary }]}>
                    ‹
                  </Text>
                </Pressable>
              ) : (
                <Text style={[styles.sparkle, { color: tokens.goldText }]}>✦</Text>
              )}
              <View style={styles.titleCol}>
                <Text
                  accessibilityRole="header"
                  numberOfLines={1}
                  style={[
                    styles.title,
                    { fontFamily: typography.uiFont, color: tokens.textPrimary },
                  ]}
                >
                  {title}
                </Text>
                {subtitle ? (
                  <Text
                    numberOfLines={2}
                    style={[
                      styles.subtitle,
                      { fontFamily: typography.uiFont, color: tokens.textSecondary },
                    ]}
                  >
                    {subtitle}
                  </Text>
                ) : null}
              </View>
            </View>
            <Pressable
              ref={closeRef as React.Ref<View>}
              accessibilityRole="button"
              accessibilityLabel={`Close ${title}`}
              onPress={onClose}
              style={[
                styles.iconBtn,
                webViewStyle({ cursor: 'pointer' }),
                { borderColor: tokens.border },
              ]}
            >
              <Text style={[styles.iconGlyph, { color: tokens.textSecondary }]}>
                ✕
              </Text>
            </Pressable>
          </View>

          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
          >
            {children}
          </ScrollView>

          {footer ? (
            <View style={[styles.footer, { borderTopColor: tokens.border }]}>
              {footer}
            </View>
          ) : null}
        </View>
        {layer.isTop ? <SheetToastDock sheetWidthPx={layout.width as number} /> : null}
      </View>
    </Modal>
  );
}

export function SectionLabel({ children }: { children: string }): React.ReactElement {
  const { tokens, typography } = useTheme();
  return (
    <Text
      accessibilityRole="header"
      style={[
        styles.sectionLabel,
        { fontFamily: typography.uiFont, color: tokens.textTertiary },
      ]}
    >
      {children}
    </Text>
  );
}

export interface ToggleProps {
  value: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
  testID?: string;
}

/** Accessible switch (role=switch) in Hoshizora gold. */
export function Toggle({
  value,
  onChange,
  label,
  disabled = false,
  testID,
}: ToggleProps): React.ReactElement {
  const { tokens } = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="switch"
      accessibilityLabel={label}
      aria-checked={value} aria-disabled={disabled}
      disabled={disabled}
      onPress={() => onChange(!value)}
      style={[
        styles.toggleTrack,
        webViewStyle({
          cursor: disabled ? 'not-allowed' : 'pointer',
          transition: 'background-color 140ms ease',
        }),
        {
          backgroundColor: value ? tokens.gold : tokens.surface,
          borderColor: value ? tokens.gold : tokens.textTertiary,
          opacity: disabled ? 0.5 : 1,
        },
      ]}
    >
      <View
        style={[
          styles.toggleThumb,
          {
            backgroundColor: value ? tokens.sky : tokens.textSecondary,
            transform: [{ translateX: value ? 18 : 0 }],
          },
        ]}
      />
    </Pressable>
  );
}

export interface ChipButtonProps {
  label: string;
  onPress: () => void;
  active?: boolean;
  tone?: 'gold' | 'teal' | 'coral' | 'neutral';
  disabled?: boolean;
  accessibilityLabel?: string;
  testID?: string;
}

export function ChipButton({
  label,
  onPress,
  active = false,
  tone = 'gold',
  disabled = false,
  accessibilityLabel,
  testID,
}: ChipButtonProps): React.ReactElement {
  const { tokens, typography } = useTheme();
  const palette = {
    gold: { soft: tokens.goldSoft, edge: tokens.gold, text: tokens.goldText },
    teal: { soft: tokens.tealSoft, edge: tokens.teal, text: tokens.tealText },
    coral: { soft: tokens.coralSoft, edge: tokens.coral, text: tokens.coralText },
    neutral: {
      soft: tokens.surface,
      edge: tokens.border,
      text: tokens.textPrimary,
    },
    // A selected neutral chip takes the gold accent so the choice is visible at a glance.
  }[active && tone === 'neutral' ? 'gold' : tone];
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      aria-selected={active} aria-disabled={disabled}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.chip,
        webViewStyle({ cursor: disabled ? 'not-allowed' : 'pointer' }),
        {
          backgroundColor: active || tone !== 'neutral' ? palette.soft : tokens.surface,
          borderColor: active || tone !== 'neutral' ? palette.edge : tokens.border,
          opacity: disabled ? 0.5 : pressed ? 0.8 : 1,
        },
      ]}
    >
      <Text
        style={[
          styles.chipText,
          {
            fontFamily: typography.uiFont,
            color: active || tone !== 'neutral' ? palette.text : tokens.textSecondary,
            fontWeight: active ? '700' : '600',
          },
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(6, 7, 16, 0.55)',
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  backdropFull: {
    backgroundColor: 'transparent',
  },
  panel: {
    height: '100%',
    maxWidth: '100%',
    flexDirection: 'column',
  },
  panelFull: {
    width: '100%',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
    minWidth: 0,
  },
  titleCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  sparkle: {
    fontSize: 15,
  },
  title: {
    fontSize: 16,
    fontWeight: '600',
  },
  subtitle: {
    fontSize: 12,
    lineHeight: 17,
  },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: 9,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconGlyph: {
    fontSize: 15,
    fontWeight: '600',
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    padding: 16,
    gap: 16,
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderTopWidth: 1,
    flexWrap: 'wrap',
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1,
    textTransform: 'uppercase',
  },
  toggleTrack: {
    width: 44,
    height: 26,
    borderRadius: 13,
    borderWidth: 1,
    padding: 3,
    justifyContent: 'center',
  },
  toggleThumb: {
    width: 18,
    height: 18,
    borderRadius: 9,
  },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    minHeight: 34,
    justifyContent: 'center',
  },
  chipText: {
    fontSize: 12.5,
  },
});
