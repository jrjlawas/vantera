import { AppearanceSettings } from '@/types/common';

export const DEFAULT_APPEARANCE_SETTINGS: AppearanceSettings = {
  defaultMode: 'light',
  activePreset: 'Vantera Executive Navy & Gold',
  light: {
    primary: '#0F1E36',      // Dark Navy
    secondary: '#1E3A5F',    // Slate Navy
    accent: '#C5A059',       // Muted Gold / Champagne
    background: '#F4F6F9',   // Crisp Enterprise Off-White
    sidebar: '#0B1629',      // Deep Navy Sidebar
    text: '#111827',         // Charcoal
    border: '#E2E8F0',       // Subtle Cool Grey
    success: '#15803D',
    warning: '#B45309',
    error: '#B91C1C',
  },
  dark: {
    primary: '#C5A059',      // Champagne Gold accent in dark mode
    secondary: '#334E68',    // Muted Steel Blue
    accent: '#D4B475',       // Warm Champagne
    background: '#090F1A',   // Midnight Navy
    sidebar: '#060B14',      // Obsidian Navy
    text: '#F1F5F9',         // Crisp Light Slate
    border: '#1E293B',       // Dark Slate Border
    success: '#22C55E',
    warning: '#F59E0B',
    error: '#EF4444',
  },
};

export const THEME_PRESETS: { name: string; settings: Omit<AppearanceSettings, 'updatedAt' | 'updatedBy'> }[] = [
  {
    name: 'Vantera Executive Navy & Gold',
    settings: DEFAULT_APPEARANCE_SETTINGS,
  },
  {
    name: 'Obsidian & Champagne',
    settings: {
      defaultMode: 'dark',
      activePreset: 'Obsidian & Champagne',
      light: {
        ...DEFAULT_APPEARANCE_SETTINGS.light,
        primary: '#18181B',
        secondary: '#3F3F46',
        accent: '#B89550',
        sidebar: '#121215',
      },
      dark: {
        ...DEFAULT_APPEARANCE_SETTINGS.dark,
        background: '#09090B',
        sidebar: '#050507',
        border: '#27272A',
      },
    },
  },
  {
    name: 'Royal Slate & Bronze',
    settings: {
      defaultMode: 'light',
      activePreset: 'Royal Slate & Bronze',
      light: {
        ...DEFAULT_APPEARANCE_SETTINGS.light,
        primary: '#1E293B',
        secondary: '#475569',
        accent: '#A17C47',
        sidebar: '#0F172A',
      },
      dark: DEFAULT_APPEARANCE_SETTINGS.dark,
    },
  },
];
