import type { Layer, ProjectedTimedItem } from '../bridge';
import type { ThemeTokens } from '../theme/tokens';
import { resolveThemeAccent } from './accent';
import { layerEffectiveColor } from './layers';

export interface CardAccent {
  /** Left-border / swatch colour. */
  color: string;
  /** `busy` blocks render hatched and neutral (never an unlabeled dot). */
  tone: 'busy' | 'layer' | 'item' | 'floating' | 'default';
}

/**
 * Accent for a projected card. Order: busy blocks are neutral; FloatingLocal trip events keep
 * Moonlit Teal; otherwise the effective layer colour (override, else layer colour) beats the
 * item's own accent, which beats kind defaults.
 */
export function resolveCardAccent(
  projected: Pick<ProjectedTimedItem, 'item' | 'isFloating' | 'layerColor' | 'busyOnly'>,
  tokens: ThemeTokens,
): CardAccent {
  if (projected.busyOnly) {
    return { color: tokens.textTertiary, tone: 'busy' };
  }
  if (projected.isFloating) {
    return { color: tokens.teal, tone: 'floating' };
  }
  if (projected.layerColor) {
    return { color: resolveThemeAccent(projected.layerColor, tokens), tone: 'layer' };
  }
  if (projected.item.colorHex) {
    return { color: resolveThemeAccent(projected.item.colorHex, tokens), tone: 'item' };
  }
  return {
    color: projected.item.kind === 'task' ? tokens.gold : tokens.blue,
    tone: 'default',
  };
}

/** calendarId -> effective colour, for surfaces that only have CalendarItems (all-day pills). */
export function buildLayerColorMap(layers: Layer[]): Record<string, string> {
  const map: Record<string, string> = {};
  for (const layer of layers) {
    const color = layerEffectiveColor(layer);
    if (color) {
      map[layer.id] = color;
    }
  }
  return map;
}

/** Translucent tint for a pill background from a #RRGGBB accent (falls back for rgba/tokens). */
export function softTint(color: string, fallback: string, alphaHex: string = '26'): string {
  return /^#[0-9a-fA-F]{6}$/.test(color) ? `${color}${alphaHex}` : fallback;
}
