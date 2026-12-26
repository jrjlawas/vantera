import React, { useEffect, useMemo } from 'react';
import { ThemeProvider, createTheme, CssBaseline, responsiveFontSizes, useMediaQuery } from '@mui/material';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '@/services/firebase/config';
import { AppearanceSettings } from '@/types/common';
import { DEFAULT_APPEARANCE_SETTINGS } from './defaultThemes';
import { useUiStore } from '@/stores/uiStore';

interface Props {
  children: React.ReactNode;
}

export const VanteraThemeProvider: React.FC<Props> = ({ children }) => {
  const prefersDark = useMediaQuery('(prefers-color-scheme: dark)');
  const { appearance, setAppearance, themeModeOverride } = useUiStore();

  useEffect(() => {
    const ref = doc(db, 'systemSettings', 'appearance');
    const unsub = onSnapshot(
      ref,
      (snap) => {
        if (snap.exists()) {
          setAppearance(snap.data() as AppearanceSettings);
        }
      },
      () => {
        // Fallback silently to default theme if unauthenticated or offline
      },
    );
    return () => unsub();
  }, [setAppearance]);

  const effectiveMode = useMemo(() => {
    const mode = themeModeOverride ?? appearance.defaultMode ?? 'light';
    if (mode === 'system') {
      return prefersDark ? 'dark' : 'light';
    }
    return mode;
  }, [themeModeOverride, appearance.defaultMode, prefersDark]);

  const theme = useMemo(() => {
    const paletteTokens =
      effectiveMode === 'dark' ? appearance.dark : appearance.light;

    const baseTheme = createTheme({
      palette: {
        mode: effectiveMode,
        primary: { main: paletteTokens.primary },
        secondary: { main: paletteTokens.secondary },
        success: { main: paletteTokens.success },
        warning: { main: paletteTokens.warning },
        error: { main: paletteTokens.error },
        background: {
          default: paletteTokens.background,
          paper: effectiveMode === 'dark' ? '#111A2B' : '#FFFFFF',
        },
        text: {
          primary: paletteTokens.text,
          secondary: effectiveMode === 'dark' ? '#94A3B8' : '#4B5563',
        },
        divider: paletteTokens.border,
        vantera: {
          accent: paletteTokens.accent,
          sidebar: paletteTokens.sidebar,
          border: paletteTokens.border,
        },
      },
      typography: {
        fontFamily: '"Inter", "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, sans-serif',
        h1: { fontFamily: '"Plus Jakarta Sans", sans-serif', fontWeight: 700, letterSpacing: '-0.02em' },
        h2: { fontFamily: '"Plus Jakarta Sans", sans-serif', fontWeight: 700, letterSpacing: '-0.015em' },
        h3: { fontFamily: '"Plus Jakarta Sans", sans-serif', fontWeight: 600, letterSpacing: '-0.01em' },
        h4: { fontFamily: '"Plus Jakarta Sans", sans-serif', fontWeight: 600 },
        h5: { fontFamily: '"Plus Jakarta Sans", sans-serif', fontWeight: 600 },
        h6: { fontFamily: '"Plus Jakarta Sans", sans-serif', fontWeight: 600 },
        button: { textTransform: 'none', fontWeight: 600 },
      },
      shape: {
        borderRadius: 10,
      },
      components: {
        MuiCard: {
          styleOverrides: {
            root: {
              backgroundImage: 'none',
              border: `1px solid ${paletteTokens.border}`,
              boxShadow:
                effectiveMode === 'dark'
                  ? '0 4px 20px rgba(0, 0, 0, 0.25)'
                  : '0 1px 3px rgba(15, 30, 54, 0.06), 0 1px 2px rgba(15, 30, 54, 0.04)',
            },
          },
        },
        MuiButton: {
          styleOverrides: {
            root: {
              borderRadius: 8,
              paddingInline: 16,
            },
          },
        },
        MuiPaper: {
          styleOverrides: {
            root: {
              backgroundImage: 'none',
            },
          },
        },
        MuiCssBaseline: {
          styleOverrides: {
            html: {
              overflowX: 'hidden',
            },
            body: {
              overflowX: 'hidden',
              WebkitTapHighlightColor: 'transparent',
            },
          },
        },
        MuiTableContainer: {
          styleOverrides: {
            root: {
              overflowX: 'auto',
              WebkitOverflowScrolling: 'touch',
            },
          },
        },
        MuiDialog: {
          styleOverrides: {
            paper: {
              margin: 12,
              width: 'calc(100% - 24px)',
            },
          },
        },
      },
    });
    return responsiveFontSizes(baseTheme);
  }, [effectiveMode, appearance]);

  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      {children}
    </ThemeProvider>
  );
};

declare module '@mui/material/styles' {
  interface Palette {
    vantera: {
      accent: string;
      sidebar: string;
      border: string;
    };
  }
  interface PaletteOptions {
    vantera?: {
      accent: string;
      sidebar: string;
      border: string;
    };
  }
}

export { DEFAULT_APPEARANCE_SETTINGS };
