import React from 'react';
import { Text } from 'react-native';
import type { CalendarItem } from '../bridge';
import { useTheme } from '../theme/ThemeContext';
import { isShownTentative } from '../utils/tentative';

/** The small "?" after the title of a tentative item. It sits beside the title, so it stays when the title is cut. */
export function TentativeMark({
  item,
  fontSize,
  lineHeight,
}: {
  item: Pick<CalendarItem, 'isTentative' | 'timeMode'>;
  fontSize: number;
  lineHeight: number;
}): React.ReactElement | null {
  const { tokens, typography } = useTheme();
  if (!isShownTentative(item)) {
    return null;
  }
  return (
    <Text
      testID="tentative-mark"
      aria-hidden
      style={{ fontFamily: typography.uiFont, fontSize, lineHeight, fontWeight: '600', color: tokens.textSecondary, flexShrink: 0 }}
    >
      ?
    </Text>
  );
}
