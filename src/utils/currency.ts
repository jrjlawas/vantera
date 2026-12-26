const SYMBOL_MAP: Record<string, string> = {
  USD: '$',
  PHP: '₱',
  EUR: '€',
  GBP: '£',
  JPY: '¥',
  SGD: 'S$',
  AUD: 'A$',
  CAD: 'C$',
};

export function getCurrencySymbol(currency = 'USD'): string {
  const code = currency.trim().toUpperCase() || 'USD';
  return SYMBOL_MAP[code] ?? `${code} `;
}

export function formatMoney(amount: number, currency = 'USD'): string {
  const sym = getCurrencySymbol(currency);
  const val = Number.isFinite(amount) ? amount : 0;
  return `${sym}${val.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
