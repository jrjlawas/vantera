import { describe, it, expect, vi } from 'vitest';

vi.mock('@/services/firebase/config', () => ({
  db: {},
  auth: {},
  storage: {},
  firebaseConfig: {},
}));

import { evaluateCalculatedFormula, resolveEffectiveRetentionMs } from '@/services/operations/governanceService';
import { CommunicationRetentionPolicy } from '@/types/communications';

describe('Deterministic Calculated Field Engine', () => {
  it('computes ADD, SUBTRACT, MULTIPLY, DIVIDE, PERCENTAGE, AVERAGE with rounding', () => {
    expect(evaluateCalculatedFormula('ADD', [100.255, 50.1], 2, 'HALF_UP').result).toBe(150.36);
    expect(evaluateCalculatedFormula('SUBTRACT', [100, 30], 2, 'HALF_UP').result).toBe(70);
    expect(evaluateCalculatedFormula('MULTIPLY', [12, 3.5], 2, 'HALF_UP').result).toBe(42);
    expect(evaluateCalculatedFormula('DIVIDE', [10, 3], 2, 'FLOOR').result).toBe(3.33);
    expect(evaluateCalculatedFormula('PERCENTAGE', [25, 200], 2, 'HALF_UP').result).toBe(12.5);
    expect(evaluateCalculatedFormula('AVERAGE', [10, 20, 30], 2, 'HALF_UP').result).toBe(20);
  });

  it('prevents division by zero safely', () => {
    const res = evaluateCalculatedFormula('DIVIDE', [100, 0], 2, 'HALF_UP');
    expect(res.result).toBeNull();
    expect(res.error).toContain('Division by zero');
  });

  it('computes DATE_DIFF in days', () => {
    const res = evaluateCalculatedFormula('DATE_DIFF', ['2026-01-01', '2026-01-11'], 0, 'HALF_UP');
    expect(res.result).toBe(10);
  });
});

describe('Communication Retention Policy Precedence', () => {
  const baseOrg: CommunicationRetentionPolicy = {
    id: 'org',
    policyName: 'Org Baseline',
    dataCategory: 'channel_messages',
    scopeLevel: 'organization',
    retentionDuration: 90,
    durationUnit: 'days',
    retentionBasis: 'createdAt',
    expirationAction: 'archive',
    enabled: true,
    effectiveDate: '2026-01-01',
    createdAt: '2026-01-01',
    updatedAt: '2026-01-01',
    createdBy: 'system',
  };

  it('never allows a department or channel policy to weaken organizational retention', () => {
    const weakerDept: CommunicationRetentionPolicy = {
      ...baseOrg,
      id: 'dept',
      scopeLevel: 'department',
      retentionDuration: 30,
    };
    const effective = resolveEffectiveRetentionMs(baseOrg, weakerDept, undefined);
    expect(effective).toBe(90 * 86_400_000);
  });

  it('allows department or channel policy to impose stricter (longer) retention', () => {
    const stricterChannel: CommunicationRetentionPolicy = {
      ...baseOrg,
      id: 'chan',
      scopeLevel: 'channel',
      retentionDuration: 365,
    };
    const effective = resolveEffectiveRetentionMs(baseOrg, undefined, stricterChannel);
    expect(effective).toBe(365 * 86_400_000);
  });
});
