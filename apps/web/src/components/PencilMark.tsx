import React from 'react';
import Svg, { Path } from 'react-native-svg';

/** A small pencil, drawn: the mark of a day note. */
export function PencilMark({ size = 12, color }: { size?: number; color: string }): React.ReactElement {
  return (
    <Svg width={size} height={size} viewBox="0 0 12 12" fill="none" aria-hidden>
      <Path d="M2 10 L2.6 7.6 L8.2 2 L10 3.8 L4.4 9.4 Z M7.2 3 L9 4.8" stroke={color} strokeWidth={1} strokeLinejoin="round" strokeLinecap="round" />
    </Svg>
  );
}
