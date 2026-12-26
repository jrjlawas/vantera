export interface CountryPhoneConfig {
  code: string;
  name: string;
  dialCode: string;
  placeholder: string;
  maxDigits: number;
  groups: number[];
}

export const COUNTRY_PHONE_CONFIGS: CountryPhoneConfig[] = [
  { code: 'PH', name: 'Philippines', dialCode: '+63', placeholder: '+63 917 123 4567', maxDigits: 10, groups: [3, 3, 4] },
  { code: 'US', name: 'United States', dialCode: '+1', placeholder: '+1 (555) 123-4567', maxDigits: 10, groups: [3, 3, 4] },
  { code: 'CA', name: 'Canada', dialCode: '+1', placeholder: '+1 (555) 123-4567', maxDigits: 10, groups: [3, 3, 4] },
  { code: 'GB', name: 'United Kingdom', dialCode: '+44', placeholder: '+44 7700 900123', maxDigits: 10, groups: [4, 6] },
  { code: 'SG', name: 'Singapore', dialCode: '+65', placeholder: '+65 8123 4567', maxDigits: 8, groups: [4, 4] },
  { code: 'AU', name: 'Australia', dialCode: '+61', placeholder: '+61 412 345 678', maxDigits: 9, groups: [3, 3, 3] },
  { code: 'JP', name: 'Japan', dialCode: '+81', placeholder: '+81 90 1234 5678', maxDigits: 10, groups: [2, 4, 4] },
  { code: 'IN', name: 'India', dialCode: '+91', placeholder: '+91 98765 43210', maxDigits: 10, groups: [5, 5] },
  { code: 'AE', name: 'United Arab Emirates', dialCode: '+971', placeholder: '+971 50 123 4567', maxDigits: 9, groups: [2, 3, 4] },
];

export function getCountryPhoneConfig(countryCode = 'US'): CountryPhoneConfig {
  return (
    COUNTRY_PHONE_CONFIGS.find((c) => c.code === countryCode.toUpperCase()) ??
    COUNTRY_PHONE_CONFIGS[1]
  );
}

function extractLocalDigits(raw: string, cfg: CountryPhoneConfig): string {
  const trimmed = raw.trim();
  let digits = trimmed.replace(/\D/g, '');
  const dialDigits = cfg.dialCode.replace(/\D/g, '');

  if (trimmed.startsWith(cfg.dialCode)) {
    digits = digits.slice(dialDigits.length);
  } else if (trimmed.startsWith('+') && dialDigits.startsWith(digits)) {
    // User is backspacing inside the dial code prefix
    digits = '';
  } else if (digits.startsWith(dialDigits) && digits.length > cfg.maxDigits) {
    digits = digits.slice(dialDigits.length);
  }

  if (cfg.code === 'PH' && digits.startsWith('0') && digits.length > 1) {
    digits = digits.slice(1);
  }
  return digits.slice(0, cfg.maxDigits);
}

/**
 * Formats a phone number input string according to the configured business country mask.
 */
export function formatPhoneInput(raw: string, countryCode = 'US'): string {
  const cfg = getCountryPhoneConfig(countryCode);
  const local = extractLocalDigits(raw, cfg);
  if (!local) return '';

  const parts: string[] = [];
  let cursor = 0;
  for (const size of cfg.groups) {
    if (cursor >= local.length) break;
    parts.push(local.slice(cursor, cursor + size));
    cursor += size;
  }

  if (cfg.code === 'US' || cfg.code === 'CA') {
    if (parts.length === 1) return `${cfg.dialCode} (${parts[0]}`;
    if (parts.length === 2) return `${cfg.dialCode} (${parts[0]}) ${parts[1]}`;
    return `${cfg.dialCode} (${parts[0]}) ${parts[1]}-${parts[2]}`;
  }

  return `${cfg.dialCode} ${parts.join(' ')}`;
}

/**
 * Masks all digits except the country code and last 4 digits for privacy.
 */
export function maskPhoneNumber(raw: string, countryCode = 'US'): string {
  const cfg = getCountryPhoneConfig(countryCode);
  const local = extractLocalDigits(raw, cfg);
  if (!local) return '';
  if (local.length <= 4) return `${cfg.dialCode} ${local}`;
  const maskedLocal = `${'•'.repeat(local.length - 4)}${local.slice(-4)}`;

  const parts: string[] = [];
  let cursor = 0;
  for (const size of cfg.groups) {
    if (cursor >= maskedLocal.length) break;
    parts.push(maskedLocal.slice(cursor, cursor + size));
    cursor += size;
  }

  if (cfg.code === 'US' || cfg.code === 'CA') {
    return `${cfg.dialCode} (${parts[0] ?? ''}) ${parts[1] ?? ''}-${parts[2] ?? ''}`;
  }
  return `${cfg.dialCode} ${parts.join(' ')}`;
}
