import { describe, it, expect, vi } from 'vitest';

vi.mock('@/services/firebase/config', () => ({
  db: {},
  auth: {},
  storage: {},
  firebaseConfig: {},
}));

import {
  computeOperationalForecast,
  computeWorkOrderAndDepartmentKpis,
  evaluateCalculatedFormula,
  resolveEffectiveRetentionMs,
} from '@/services/operations/governanceService';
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

describe('Operational Forecasting Engine', () => {
  it('computes 30-day projections and upward trend direction', () => {
    const forecast = computeOperationalForecast(
      [
        { date: '2026-12-01', requests: 2, workOrders: 1, revenue: 100, cost: 40 },
        { date: '2026-12-02', requests: 4, workOrders: 2, revenue: 200, cost: 80 },
      ],
      30,
    );
    expect(forecast.sampleDays).toBe(2);
    expect(forecast.dailyAvgRequests).toBe(3);
    expect(forecast.projectedRequests).toBeGreaterThan(90);
    expect(forecast.projectedRevenue).toBeGreaterThan(4500);
    expect(forecast.trendDirection).toBe('up');
  });
});

describe('Operational Work Order & Department KPIs', () => {
  it('computes open, completed, overdue, completion rate, avg resolution, SLA compliance, cost, and department breakdown', () => {
    const nowMs = new Date('2026-12-26T12:00:00Z').getTime();
    const res = computeWorkOrderAndDepartmentKpis(
      [
        // Completed within SLA (10 hours)
        {
          status: 'Completed',
          departmentId: 'dept-it',
          createdAt: '2026-12-20T00:00:00Z',
          actualCompletionDate: '2026-12-20T10:00:00Z',
          targetCompletionDate: '2026-12-21',
          totalCost: 150,
        },
        // Completed late (30 hours, target was 2026-12-20)
        {
          status: 'Closed',
          departmentId: 'dept-it',
          createdAt: '2026-12-20T00:00:00Z',
          actualCompletionDate: '2026-12-21T06:00:00Z',
          targetCompletionDate: '2026-12-20',
          totalCost: 250,
        },
        // Open & overdue
        {
          status: 'In Progress',
          departmentId: 'dept-fac',
          createdAt: '2026-12-22T00:00:00Z',
          targetCompletionDate: '2026-12-24',
          laborTotal: 80,
          materialsTotal: 20,
        },
        // Open & on track
        {
          status: 'Pending',
          departmentId: 'dept-fac',
          createdAt: '2026-12-25T00:00:00Z',
          targetCompletionDate: '2026-12-30',
          totalCost: 0,
        },
      ],
      [
        { departmentId: 'dept-it' },
        { assignedDepartmentId: 'dept-it' },
        { departmentId: 'dept-fac' },
      ],
      { 'dept-it': 'IT Support', 'dept-fac': 'Facilities' },
      undefined,
      nowMs,
    );

    expect(res.openCount).toBe(2);
    expect(res.completedCount).toBe(2);
    expect(res.overdueCount).toBe(1);
    expect(res.completionRate).toBe(50);
    expect(res.avgResolutionHours).toBe(20);
    expect(res.slaTrackedCount).toBe(2);
    expect(res.slaMetCount).toBe(1);
    expect(res.slaComplianceRate).toBe(50);
    expect(res.totalCost).toBe(500);

    const itDept = res.byDepartment.find((d) => d.departmentId === 'dept-it');
    const facDept = res.byDepartment.find((d) => d.departmentId === 'dept-fac');
    expect(itDept).toMatchObject({
      departmentName: 'IT Support',
      workRequests: 2,
      totalWorkOrders: 2,
      completedWorkOrders: 2,
      completionRate: 100,
      slaComplianceRate: 50,
      totalCost: 400,
    });
    expect(facDept).toMatchObject({
      departmentName: 'Facilities',
      workRequests: 1,
      totalWorkOrders: 2,
      openWorkOrders: 2,
      overdueWorkOrders: 1,
      completionRate: 0,
      totalCost: 100,
    });
  });
});
