import type { ThemeTokens } from '../theme/tokens';

const YOZORA_ACCENT_TO_TOKEN: Record<string, 'gold' | 'blue' | 'teal' | 'rose' | 'coral'> = {
  '#E8C87A': 'gold',
  '#7C9EF8': 'blue',
  '#64D2C5': 'teal',
  '#E684A7': 'rose',
  '#F07178': 'coral',
};

/**
 * Item colours are stored as the canonical Yozora accent hexes. When rendering, map them onto
 * the active theme's accent so Asazora shows its own (darker) gold/blue/teal/rose/coral
 * instead of washed-out dark-theme pastels. Unknown custom hexes pass through unchanged.
 */
export function resolveThemeAccent(hex: string, tokens: ThemeTokens): string {
  const key = YOZORA_ACCENT_TO_TOKEN[hex.trim().toUpperCase()];
  return key ? tokens[key] : hex;
}

/** Text-safe (AA) variant of an item accent for the active theme. */
export function resolveThemeAccentText(hex: string, tokens: ThemeTokens): string {
  const key = YOZORA_ACCENT_TO_TOKEN[hex.trim().toUpperCase()];
  return key ? tokens[`${key}Text` as const] : hex;
}
