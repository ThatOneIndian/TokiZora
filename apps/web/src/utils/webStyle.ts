import type { TextStyle, ViewStyle } from 'react-native';

export interface WebExtraCss {
  backdropFilter?: string;
  WebkitBackdropFilter?: string;
  backgroundImage?: string;
  cursor?:
    | 'pointer'
    | 'grab'
    | 'grabbing'
    | 'default'
    | 'text'
    | 'not-allowed'
    | 'ew-resize' | 'ns-resize';
  boxShadow?: string;
  transition?: string;
  userSelect?: 'none' | 'text' | 'auto';
  WebkitUserSelect?: 'none' | 'text' | 'auto';
  outlineStyle?: 'none' | 'solid' | 'dashed';
  outlineWidth?: number;
  outlineColor?: string;
  whiteSpace?: 'nowrap' | 'normal' | 'pre-wrap';
  textOverflow?: 'ellipsis' | 'clip';
  overflowX?: 'auto' | 'hidden' | 'scroll' | 'visible';
  overflowY?: 'auto' | 'hidden' | 'scroll' | 'visible';
  position?: 'sticky' | 'fixed' | 'relative' | 'absolute';
  pointerEvents?: 'none' | 'auto';
  borderStyle?: 'solid' | 'dashed' | 'dotted';
}

export function webViewStyle(css: WebExtraCss): ViewStyle {
  return css as unknown as ViewStyle;
}

export function webTextStyle(css: WebExtraCss): TextStyle {
  return css as unknown as TextStyle;
}

export function glassBlurStyle(blurPx: number = 14): ViewStyle {
  const filter = `blur(${blurPx}px)`;
  return webViewStyle({
    backdropFilter: filter,
    WebkitBackdropFilter: filter,
  });
}
