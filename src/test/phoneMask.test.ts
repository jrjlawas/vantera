import { describe, it, expect } from 'vitest';
import { formatPhoneInput, maskPhoneNumber } from '@/utils/phoneMask';

describe('Country Mobile Number Masking', () => {
  it('formats Philippines (+63) mobile numbers incrementally without duplicating 63', () => {
    const step1 = formatPhoneInput('9', 'PH');
    expect(step1).toBe('+63 9');
    const step2 = formatPhoneInput(`${step1}1`, 'PH');
    expect(step2).toBe('+63 91');
    const step3 = formatPhoneInput(`${step2}71234567`, 'PH');
    expect(step3).toBe('+63 917 123 4567');
  });

  it('formats Philippines (+63) mobile numbers and masks sensitive digits', () => {
    expect(formatPhoneInput('09171234567', 'PH')).toBe('+63 917 123 4567');
    expect(maskPhoneNumber('+63 917 123 4567', 'PH')).toBe('+63 ••• ••• 4567');
  });

  it('formats US (+1) mobile numbers and masks sensitive digits', () => {
    expect(formatPhoneInput('5551234567', 'US')).toBe('+1 (555) 123-4567');
    expect(maskPhoneNumber('5551234567', 'US')).toBe('+1 (•••) •••-4567');
  });

  it('formats Singapore (+65) 8-digit mobile numbers', () => {
    expect(formatPhoneInput('81234567', 'SG')).toBe('+65 8123 4567');
  });
});
