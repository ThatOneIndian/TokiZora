export type ThemeMode = 'yozora' | 'asazora';

export interface ThemeTokens {
  mode: ThemeMode;
  sky: string;
  surface: string;
  elevated: string;
  glass: string;
  glassStrong: string;
  border: string;
  borderHover: string;
  gridLine: string;
  gridHalfLine: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  /** AA-safe (>= 4.5:1 on canvas, surface and glass) muted text for meaningful labels. */
  textTertiary: string;
  gold: string;
  /** Accent variants safe for small text (>= 4.5:1). Fills/borders keep the spec accent. */
  goldText: string;
  goldSoft: string;
  blue: string;
  blueText: string;
  blueSoft: string;
  teal: string;
  tealText: string;
  tealSoft: string;
  rose: string;
  roseText: string;
  roseSoft: string;
  coral: string;
  coralText: string;
  coralSoft: string;
}

export const YOZORA_TOKENS: ThemeTokens = {
  mode: 'yozora',
  sky: '#0B0C1A',
  surface: '#101224',
  elevated: '#171A33',
  glass: 'rgba(21, 24, 48, 0.72)',
  glassStrong: 'rgba(21, 24, 48, 0.88)',
  border: 'rgba(255, 255, 255, 0.08)',
  borderHover: 'rgba(232, 200, 122, 0.32)',
  gridLine: 'rgba(255, 255, 255, 0.05)',
  gridHalfLine: 'rgba(255, 255, 255, 0.025)',
  textPrimary: '#F3F4FA',
  textSecondary: '#9CA3C4',
  textMuted: '#5B6282',
  textTertiary: '#8189B0',
  gold: '#E8C87A',
  goldText: '#E8C87A',
  goldSoft: 'rgba(232, 200, 122, 0.14)',
  blue: '#7C9EF8',
  blueText: '#7C9EF8',
  blueSoft: 'rgba(124, 158, 248, 0.14)',
  teal: '#64D2C5',
  tealText: '#64D2C5',
  tealSoft: 'rgba(100, 210, 197, 0.14)',
  rose: '#E684A7',
  roseText: '#E684A7',
  roseSoft: 'rgba(230, 132, 167, 0.14)',
  coral: '#F07178',
  coralText: '#F07178',
  coralSoft: 'rgba(240, 113, 120, 0.16)',
};

export const ASAZORA_TOKENS: ThemeTokens = {
  mode: 'asazora',
  sky: '#F6F5F0',
  surface: '#EFEDE6',
  elevated: '#FFFFFF',
  glass: 'rgba(255, 255, 255, 0.85)',
  glassStrong: 'rgba(255, 255, 255, 0.96)',
  border: 'rgba(20, 22, 43, 0.10)',
  borderHover: 'rgba(181, 139, 46, 0.42)',
  gridLine: 'rgba(20, 22, 43, 0.07)',
  gridHalfLine: 'rgba(20, 22, 43, 0.035)',
  textPrimary: '#14162B',
  textSecondary: '#525874',
  textMuted: '#8A90AB',
  textTertiary: '#5F6684',
  gold: '#B58B2E',
  goldText: '#7A5A10',
  goldSoft: 'rgba(181, 139, 46, 0.14)',
  blue: '#4A6FE0',
  blueText: '#2F52C4',
  blueSoft: 'rgba(74, 111, 224, 0.12)',
  teal: '#1E8F85',
  tealText: '#116A64',
  tealSoft: 'rgba(30, 143, 133, 0.12)',
  rose: '#C7537F',
  roseText: '#A33A64',
  roseSoft: 'rgba(199, 83, 127, 0.12)',
  coral: '#D94B54',
  coralText: '#AE2F38',
  coralSoft: 'rgba(217, 75, 84, 0.14)',
};

export function getThemeTokens(mode: ThemeMode): ThemeTokens {
  return mode === 'asazora' ? ASAZORA_TOKENS : YOZORA_TOKENS;
}

export const editorialFont =
  "'Cormorant Garamond', Georgia, 'Times New Roman', serif";

export const uiFont =
  "'Outfit', 'Noto Sans JP', -apple-system, BlinkMacSystemFont, sans-serif";

export const tabularNumsStyle: {
  fontVariant: ('tabular-nums')[];
  fontFeatureSettings?: string;
} = {
  fontVariant: ['tabular-nums'],
  fontFeatureSettings: '"tnum"',
};

export const TYPOGRAPHY = {
  editorialFont,
  uiFont,
  tabularNumsStyle,
} as const;
