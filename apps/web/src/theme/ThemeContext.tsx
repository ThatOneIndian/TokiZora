import React, { createContext, useContext, useEffect, useMemo } from 'react';
import {
  getThemeTokens,
  TYPOGRAPHY,
  uiFont,
  type ThemeMode,
  type ThemeTokens,
} from './tokens';

const GOOGLE_FONTS_LINK_ID = 'tokizora-google-fonts';
const THEME_STYLE_ID = 'tokizora-theme-styles';
const GOOGLE_FONTS_HREF =
  'https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@400;500;600&family=Noto+Sans+JP:wght@400;500;700&family=Outfit:wght@300;400;500;600;700&display=swap';

export interface ThemeContextValue {
  mode: ThemeMode;
  tokens: ThemeTokens;
  typography: typeof TYPOGRAPHY;
  isDark: boolean;
  onToggle: () => void;
  onSetMode: (mode: ThemeMode) => void;
  toggleTheme: () => void;
  setMode: (mode: ThemeMode) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export interface ThemeProviderProps {
  mode: ThemeMode;
  onToggle: () => void;
  onSetMode: (mode: ThemeMode) => void;
  children: React.ReactNode;
}

function buildHatchPattern(stripeColor: string, baseColor: string): string {
  return `repeating-linear-gradient(-45deg, ${stripeColor} 0px, ${stripeColor} 4px, ${baseColor} 4px, ${baseColor} 8px)`;
}

export function ThemeProvider({
  mode,
  onToggle,
  onSetMode,
  children,
}: ThemeProviderProps): React.ReactElement {
  const tokens = useMemo(() => getThemeTokens(mode), [mode]);
  const isDark = mode === 'yozora';

  useEffect(() => {
    if (typeof document === 'undefined') {
      return;
    }

    if (!document.getElementById(GOOGLE_FONTS_LINK_ID)) {
      const link = document.createElement('link');
      link.id = GOOGLE_FONTS_LINK_ID;
      link.rel = 'stylesheet';
      link.href = GOOGLE_FONTS_HREF;
      document.head.appendChild(link);
    }

    const themeColorMeta = document.querySelector('meta[name="theme-color"]');
    if (themeColorMeta) {
      themeColorMeta.setAttribute('content', tokens.sky);
    }

    document.body.style.backgroundColor = tokens.sky;
    document.body.style.color = tokens.textPrimary;
    document.body.style.fontFamily = uiFont;

    const rootStyle = document.documentElement.style;
    rootStyle.colorScheme = isDark ? 'dark' : 'light';
    rootStyle.setProperty(
      '--tz-hatch-prep',
      buildHatchPattern(
        isDark ? 'rgba(232, 200, 122, 0.16)' : 'rgba(181, 139, 46, 0.18)',
        isDark ? 'rgba(232, 200, 122, 0.04)' : 'rgba(181, 139, 46, 0.05)',
      ),
    );
    rootStyle.setProperty(
      '--tz-hatch-travel',
      buildHatchPattern(
        isDark ? 'rgba(100, 210, 197, 0.18)' : 'rgba(30, 143, 133, 0.18)',
        isDark ? 'rgba(100, 210, 197, 0.04)' : 'rgba(30, 143, 133, 0.05)',
      ),
    );
    rootStyle.setProperty(
      '--tz-hatch-recovery',
      buildHatchPattern(
        isDark ? 'rgba(124, 158, 248, 0.16)' : 'rgba(74, 111, 224, 0.16)',
        isDark ? 'rgba(124, 158, 248, 0.04)' : 'rgba(74, 111, 224, 0.05)',
      ),
    );
    rootStyle.setProperty('--tz-scrollbar-thumb', tokens.borderHover);
    rootStyle.setProperty('--tz-scrollbar-track', tokens.surface);

    let styleEl = document.getElementById(THEME_STYLE_ID) as HTMLStyleElement | null;
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = THEME_STYLE_ID;
      document.head.appendChild(styleEl);
    }
    styleEl.textContent = `
      html, body, #root {
        background-color: ${tokens.sky};
        color: ${tokens.textPrimary};
        font-family: ${uiFont};
        margin: 0;
        padding: 0;
      }
      /* Visible keyboard focus ring (Celestial Gold) on every interactive element. */
      :focus-visible {
        outline: 2px solid ${tokens.gold} !important;
        outline-offset: 2px !important;
      }
      input:focus-visible, textarea:focus-visible {
        outline-offset: 0 !important;
      }
      @media (prefers-reduced-motion: reduce) {
        *, *::before, *::after {
          animation-duration: 0.01ms !important;
          animation-iteration-count: 1 !important;
          transition-duration: 0.01ms !important;
        }
      }
      * {
        scrollbar-width: thin;
        scrollbar-color: ${tokens.border} transparent;
      }
      *::-webkit-scrollbar {
        width: 8px;
        height: 8px;
      }
      *::-webkit-scrollbar-track {
        background: transparent;
      }
      *::-webkit-scrollbar-thumb {
        background-color: ${tokens.border};
        border-radius: 999px;
      }
      *::-webkit-scrollbar-thumb:hover {
        background-color: ${tokens.borderHover};
      }
    `;
  }, [isDark, tokens]);

  const value = useMemo<ThemeContextValue>(
    () => ({
      mode,
      tokens,
      typography: TYPOGRAPHY,
      isDark,
      onToggle,
      onSetMode,
      toggleTheme: onToggle,
      setMode: onSetMode,
    }),
    [mode, tokens, isDark, onToggle, onSetMode],
  );

  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('useTheme must be used inside a ThemeProvider');
  }
  return ctx;
}
