import { create } from 'zustand';
import { AppearanceSettings, BusinessProfile, ThemeMode } from '@/types/common';
import { DEFAULT_APPEARANCE_SETTINGS } from '@/theme/defaultThemes';

interface UiState {
  sidebarCollapsed: boolean;
  mobileDrawerOpen: boolean;
  themeModeOverride: ThemeMode | null;
  appearance: AppearanceSettings;
  businessProfile: BusinessProfile;
  globalSearchOpen: boolean;
  pendingRequestsCount: number;
  loadingMessage: string;
  toggleSidebar: () => void;
  setMobileDrawerOpen: (open: boolean) => void;
  setThemeModeOverride: (mode: ThemeMode | null) => void;
  setAppearance: (appearance: AppearanceSettings) => void;
  setBusinessProfile: (profile: BusinessProfile) => void;
  setGlobalSearchOpen: (open: boolean) => void;
  withLoading: <T>(fn: () => Promise<T>, message?: string) => Promise<T>;
}

export const useUiStore = create<UiState>((set) => ({
  sidebarCollapsed: false,
  mobileDrawerOpen: false,
  themeModeOverride: (typeof window !== 'undefined'
    ? (localStorage.getItem('vantera_theme_mode') as ThemeMode | null)
    : null),
  appearance: DEFAULT_APPEARANCE_SETTINGS,
  businessProfile: {
    businessName: 'VANTERA',
    businessDescription: 'One Platform. Every Operation. Total Control.',
    currency: 'USD',
    country: 'US',
  },
  globalSearchOpen: false,
  pendingRequestsCount: 0,
  loadingMessage: 'Processing, please wait...',
  toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
  setMobileDrawerOpen: (mobileDrawerOpen) => set({ mobileDrawerOpen }),
  setThemeModeOverride: (mode) => {
    if (typeof window !== 'undefined') {
      if (mode) localStorage.setItem('vantera_theme_mode', mode);
      else localStorage.removeItem('vantera_theme_mode');
    }
    set({ themeModeOverride: mode });
  },
  setAppearance: (appearance) => set({ appearance }),
  setBusinessProfile: (businessProfile) => set({ businessProfile }),
  setGlobalSearchOpen: (globalSearchOpen) => set({ globalSearchOpen }),
  withLoading: async (fn, message = 'Processing, please wait...') => {
    set((s) => ({
      pendingRequestsCount: s.pendingRequestsCount + 1,
      loadingMessage: message,
    }));
    try {
      return await fn();
    } finally {
      set((s) => ({
        pendingRequestsCount: Math.max(0, s.pendingRequestsCount - 1),
      }));
    }
  },
}));
