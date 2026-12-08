import React from 'react';
import Svg, { G, Path, Rect } from 'react-native-svg';

export interface TokizoraIconProps {
  size?: number;
}

export function TokizoraIcon({ size = 32 }: TokizoraIconProps): React.ReactElement {
  return (
    <Svg width={size} height={size} viewBox="0 0 64 64" fill="none">
      {/* Midnight rounded square backdrop */}
      <Rect x={0} y={0} width={64} height={64} rx={14} fill="#0B0C1A" />

      {/* Celestial Gold calendar frame + solid header bar */}
      <Rect x={11} y={13} width={42} height={40} rx={8} fill="#E8C87A" />

      {/* Top pill binding cutouts */}
      <Rect x={20.5} y={9.5} width={5.5} height={9.5} rx={2.75} fill="#0B0C1A" />
      <Rect x={38} y={9.5} width={5.5} height={9.5} rx={2.75} fill="#0B0C1A" />

      {/* Deep indigo interior */}
      <Rect x={14} y={24} width={36} height={26} rx={5} fill="#151830" />

      {/* 3 staggered horizontal schedule bars */}
      <G>
        <Rect x={18} y={29} width={18} height={3.5} rx={1.75} fill="#686C8E" />
        <Rect x={24} y={36} width={21} height={3.5} rx={1.75} fill="#7C9EF8" />
        <Rect x={18} y={43} width={16} height={3.5} rx={1.75} fill="#E8C87A" />
      </G>

      {/* Pure white 4-pointed sparkle at upper-right corner */}
      <Path
        d="M52 5 Q52.6 11.4 59 12 Q52.6 12.6 52 19 Q51.4 12.6 45 12 Q51.4 11.4 52 5 Z"
        fill="#FFFFFF"
      />
    </Svg>
  );
}

export default TokizoraIcon;
