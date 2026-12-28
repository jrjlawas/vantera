export type TimestampLike = {
  seconds: number;
  nanoseconds: number;
  toDate?: () => Date;
};

export type ThemeMode = 'light' | 'dark' | 'system';

export interface BusinessProfile {
  businessName: string;
  businessDescription: string;
  businessLogo?: string; // Validated Base64 data URL (PNG/JPEG/WebP, < 512KB)
  browserTabLogo?: string; // Validated Base64 data URL for browser tab favicon
  currency?: string; // e.g. 'USD', 'PHP', or custom ISO code
  country?: string; // ISO country code for mobile number masking, e.g. 'PH', 'US'
  assetLabel?: string; // Configurable label for "Asset" (e.g. "Product", "Service", "Equipment")
  workCategoryLabel?: string; // Configurable label for "Work Category" (e.g. "Product Category", "Service Category")
  updatedAt?: TimestampLike | string;
  updatedBy?: string;
}

export interface ThemeColorPalette {
  primary: string;
  secondary: string;
  accent: string;
  background: string;
  sidebar: string;
  text: string;
  border: string;
  success: string;
  warning: string;
  error: string;
}

export interface AppearanceSettings {
  defaultMode: ThemeMode;
  light: ThemeColorPalette;
  dark: ThemeColorPalette;
  activePreset?: string;
  updatedAt?: TimestampLike | string;
  updatedBy?: string;
}

export interface AuthenticationSettings {
  enableEmailPassword: boolean;
  enableUsernamePassword: boolean;
  enableMagicLink: boolean;
  enableGoogleAuth: boolean;
  updatedAt?: TimestampLike | string;
  updatedBy?: string;
}

export interface AuditLogEntry {
  id: string;
  actorUid: string;
  actorName: string;
  action: string;
  module: string;
  feature: string;
  targetRecordId: string;
  targetDisplayName: string;
  description: string;
  previousValues?: Record<string, unknown> | null;
  newValues?: Record<string, unknown> | null;
  timestamp: TimestampLike | string;
  metadata?: Record<string, unknown>;
  source: 'WEB' | 'API' | 'SCHEDULED' | 'WEBHOOK' | 'SYSTEM';
}

export interface PaginatedResult<T> {
  items: T[];
  nextCursor: string | null;
  hasMore: boolean;
  totalEstimate?: number;
}
