import React from 'react';
import Svg, { Circle, Path } from 'react-native-svg';
import { useTheme } from '../theme/ThemeContext';
import { moonLitOnRight, moonLitPath } from '../utils/moon';

export interface MoonDiscProps {
  size: number;
  /** Lit share of the disc, 0 to 1. */
  lit: number;
  isWaxing: boolean;
  /** Latitude of the city: south of the equator the lit side is the other one. */
  lat: number;
}

/** A small moon: the lit share in gold as its true shape, the rest a faint outline. Decorative. */
export function MoonDisc({ size, lit, isWaxing, lat }: MoonDiscProps): React.ReactElement {
  const { tokens } = useTheme();
  const r = 10;
  const path = moonLitPath(lit, moonLitOnRight(isWaxing, lat), r, 12, 12);
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Circle cx={12} cy={12} r={r} fill="none" stroke={tokens.textTertiary} strokeOpacity={0.55} strokeWidth={1.6} />
      {path ? <Path d={path} fill={tokens.gold} /> : null}
    </Svg>
  );
}
