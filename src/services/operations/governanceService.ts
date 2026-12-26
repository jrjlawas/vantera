import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from '@/services/firebase/config';
import { DataScope, UserProfile } from '@/types/auth';
import { CommunicationRetentionPolicy } from '@/types/communications';
import { WorkOrderStatusCategory, WorkOrderStatusOption } from '@/types/dynamicFields';
import { recordAuditLog } from './auditService';

export type CalcOp = 'ADD' | 'SUBTRACT' | 'MULTIPLY' | 'DIVIDE' | 'PERCENTAGE' | 'DATE_DIFF' | 'SUM' | 'AVERAGE';
export type RoundingMode = 'HALF_UP' | 'FLOOR' | 'CEIL';

function applyRounding(val: number, precision: number, mode: RoundingMode): number {
  const factor = Math.pow(10, precision);
  if (mode === 'FLOOR') return Math.floor(val * factor + 1e-9) / factor;
  if (mode === 'CEIL') return Math.ceil(val * factor - 1e-9) / factor;
  return Math.round(val * factor + 1e-9) / factor;
}

export function evaluateCalculatedFormula(
  operation: CalcOp,
  values: (number | string | null | undefined)[],
  precision = 2,
  rounding: RoundingMode = 'HALF_UP',
): { result: number | null; error?: string } {
  if (operation === 'DATE_DIFF') {
    if (values.length < 2 || !values[0] || !values[1]) {
      return { result: null, error: 'DATE_DIFF requires two valid dates.' };
    }
    const d1 = new Date(String(values[0])).getTime();
    const d2 = new Date(String(values[1])).getTime();
    if (Number.isNaN(d1) || Number.isNaN(d2)) {
      return { result: null, error: 'Invalid date input.' };
    }
    const days = (d2 - d1) / (1000 * 60 * 60 * 24);
    return { result: applyRounding(days, precision, rounding) };
  }

  const nums = values.map((v) => (typeof v === 'number' ? v : Number(v)));
  if (nums.some((n) => Number.isNaN(n))) {
    return { result: null, error: 'Non-numeric input provided.' };
  }
  if (nums.length === 0) return { result: 0 };

  let raw = 0;
  switch (operation) {
    case 'ADD':
    case 'SUM':
      raw = nums.reduce((a, b) => a + b, 0);
      break;
    case 'SUBTRACT':
      raw = nums.slice(1).reduce((a, b) => a - b, nums[0]);
      break;
    case 'MULTIPLY':
      raw = nums.reduce((a, b) => a * b, 1);
      break;
    case 'DIVIDE':
      if (nums.length < 2 || nums[1] === 0) {
        return { result: null, error: 'Division by zero.' };
      }
      raw = nums[0] / nums[1];
      break;
    case 'PERCENTAGE':
      if (nums.length < 2 || nums[1] === 0) {
        return { result: null, error: 'Division by zero in percentage.' };
      }
      raw = (nums[0] / nums[1]) * 100;
      break;
    case 'AVERAGE':
      raw = nums.reduce((a, b) => a + b, 0) / nums.length;
      break;
  }

  return { result: applyRounding(raw, precision, rounding) };
}

const UNIT_TO_MS: Record<string, number> = {
  hours: 3600_000,
  days: 86_400_000,
  months: 30 * 86_400_000,
  years: 365 * 86_400_000,
};

export function resolveEffectiveRetentionMs(
  orgPolicy?: CommunicationRetentionPolicy,
  deptPolicy?: CommunicationRetentionPolicy,
  channelPolicy?: CommunicationRetentionPolicy,
): number {
  const toMs = (p?: CommunicationRetentionPolicy) =>
    p && p.enabled ? p.retentionDuration * (UNIT_TO_MS[p.durationUnit] ?? UNIT_TO_MS.days) : 0;

  return Math.max(toMs(orgPolicy), toMs(deptPolicy), toMs(channelPolicy));
}

export async function runCommunicationRetention(dryRun: boolean, actor: UserProfile) {
  const [policiesSnap, holdsSnap, convsSnap] = await Promise.all([
    getDocs(query(collection(db, 'communicationRetentionPolicies'), where('enabled', '==', true))),
    getDocs(query(collection(db, 'communicationLegalHolds'), where('status', '==', 'Active'))),
    getDocs(query(collection(db, 'conversations'), limit(100))),
  ]);

  const protectedConvIds = new Set<string>();
  const protectedUserIds = new Set<string>();
  holdsSnap.forEach((h) => {
    const hd = h.data();
    (hd.targetConversationIds ?? []).forEach((id: string) => protectedConvIds.add(id));
    (hd.targetUserUids ?? []).forEach((id: string) => protectedUserIds.add(id));
  });

  const policies = policiesSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as CommunicationRetentionPolicy);
  const orgPolicies = policies.filter((p) => p.scopeLevel === 'organization');

  let eligibleCount = 0;
  let skippedLegalHoldCount = 0;
  let processedCount = 0;
  const now = Date.now();

  for (const convDoc of convsSnap.docs) {
    const conv = convDoc.data();
    if (protectedConvIds.has(convDoc.id)) {
      skippedLegalHoldCount++;
      continue;
    }
    const hasHeldUser = (conv.participantUids ?? []).some((u: string) => protectedUserIds.has(u));
    if (hasHeldUser) {
      skippedLegalHoldCount++;
      continue;
    }

    const category =
      conv.type === 'direct'
        ? 'direct_messages'
        : conv.type === 'group'
          ? 'group_messages'
          : conv.type === 'announcement'
            ? 'announcement_messages'
            : 'channel_messages';

    const orgP = orgPolicies.find((p) => p.dataCategory === category);
    const deptP = policies.find(
      (p) => p.scopeLevel === 'department' && p.scopeTargetId === conv.departmentId && p.dataCategory === category,
    );
    const chanP = policies.find(
      (p) => p.scopeLevel === 'channel' && p.scopeTargetId === convDoc.id && p.dataCategory === category,
    );

    const effectiveMs = resolveEffectiveRetentionMs(orgP, deptP, chanP);
    if (effectiveMs <= 0) continue;

    const cutoff = new Date(now - effectiveMs);
    const expiredMsgs = await getDocs(
      query(collection(db, 'conversations', convDoc.id, 'messages'), where('createdAt', '<', cutoff), limit(50)),
    );

    eligibleCount += expiredMsgs.size;
    if (!dryRun && !expiredMsgs.empty) {
      const action = chanP?.expirationAction ?? deptP?.expirationAction ?? orgP?.expirationAction ?? 'archive';
      const batch = writeBatch(db);
      for (const msgDoc of expiredMsgs.docs) {
        if (action === 'archive') {
          batch.set(doc(db, 'communicationArchives', msgDoc.id), {
            ...msgDoc.data(),
            originalConversationId: convDoc.id,
            archivedAt: serverTimestamp(),
          });
          batch.delete(msgDoc.ref);
        } else if (action === 'anonymization') {
          batch.update(msgDoc.ref, {
            senderName: 'Anonymized User',
            text: '[Anonymized per retention policy]',
            anonymizedAt: serverTimestamp(),
          });
        } else {
          batch.delete(msgDoc.ref);
        }
        processedCount++;
      }
      await batch.commit();
    }
  }

  const execRef = doc(collection(db, 'communicationRetentionExecutions'));
  await setDoc(execRef, {
    id: execRef.id,
    dryRun,
    eligibleCount,
    skippedLegalHoldCount,
    processedCount: dryRun ? 0 : processedCount,
    status: 'Completed',
    triggeredBy: actor.uid,
    executedAt: serverTimestamp(),
  });

  await recordAuditLog({
    actorUid: actor.uid,
    actorName: `${actor.firstName} ${actor.lastName}`,
    action: dryRun ? 'RETENTION_DRY_RUN' : 'RETENTION_EXECUTE',
    module: 'Communications',
    feature: 'Retention',
    targetRecordId: execRef.id,
    targetDisplayName: execRef.id,
    description: `Retention run (dryRun=${dryRun}): ${eligibleCount} eligible, ${processedCount} processed`,
  });

  return { executionId: execRef.id, dryRun, eligibleCount, skippedLegalHoldCount, processedCount };
}

export interface OperationalReportFilter {
  startDate?: string; // YYYY-MM-DD
  endDate?: string;   // YYYY-MM-DD
}

export interface OperationalForecast {
  horizonDays: number;
  sampleDays: number;
  dailyAvgRequests: number;
  dailyAvgRevenue: number;
  dailyAvgCost: number;
  projectedRequests: number;
  projectedWorkOrders: number;
  projectedRevenue: number;
  projectedExecutionCost: number;
  trendDirection: 'up' | 'down' | 'flat';
}

export function computeOperationalForecast(
  dailyBuckets: { date: string; requests: number; workOrders: number; revenue: number; cost: number }[],
  horizonDays = 30,
): OperationalForecast {
  const n = dailyBuckets.length;
  if (n === 0) {
    return {
      horizonDays,
      sampleDays: 0,
      dailyAvgRequests: 0,
      dailyAvgRevenue: 0,
      dailyAvgCost: 0,
      projectedRequests: 0,
      projectedWorkOrders: 0,
      projectedRevenue: 0,
      projectedExecutionCost: 0,
      trendDirection: 'flat',
    };
  }

  const totalReq = dailyBuckets.reduce((s, b) => s + b.requests, 0);
  const totalWo = dailyBuckets.reduce((s, b) => s + b.workOrders, 0);
  const totalRev = dailyBuckets.reduce((s, b) => s + b.revenue, 0);
  const totalCost = dailyBuckets.reduce((s, b) => s + b.cost, 0);

  const dailyAvgRequests = totalReq / n;
  const dailyAvgWo = totalWo / n;
  const dailyAvgRevenue = totalRev / n;
  const dailyAvgCost = totalCost / n;

  // Compare second half vs first half to determine trend direction
  let trendFactor = 1;
  let trendDirection: 'up' | 'down' | 'flat' = 'flat';
  if (n >= 2) {
    const mid = Math.floor(n / 2);
    const firstHalf = dailyBuckets.slice(0, mid).reduce((s, b) => s + b.requests + b.revenue, 0) / mid;
    const secondHalf = dailyBuckets.slice(mid).reduce((s, b) => s + b.requests + b.revenue, 0) / (n - mid);
    if (firstHalf > 0) {
      const ratio = secondHalf / firstHalf;
      trendFactor = Math.min(1.35, Math.max(0.65, 1 + (ratio - 1) * 0.5));
      if (ratio > 1.05) trendDirection = 'up';
      else if (ratio < 0.95) trendDirection = 'down';
    } else if (secondHalf > 0) {
      trendDirection = 'up';
      trendFactor = 1.15;
    }
  }

  return {
    horizonDays,
    sampleDays: n,
    dailyAvgRequests: Number(dailyAvgRequests.toFixed(2)),
    dailyAvgRevenue: Number(dailyAvgRevenue.toFixed(2)),
    dailyAvgCost: Number(dailyAvgCost.toFixed(2)),
    projectedRequests: Math.round(dailyAvgRequests * horizonDays * trendFactor),
    projectedWorkOrders: Math.round(dailyAvgWo * horizonDays * trendFactor),
    projectedRevenue: Number((dailyAvgRevenue * horizonDays * trendFactor).toFixed(2)),
    projectedExecutionCost: Number((dailyAvgCost * horizonDays * trendFactor).toFixed(2)),
    trendDirection,
  };
}

function getDocTimestampMs(raw: unknown): number | null {
  if (!raw) return null;
  if (typeof raw === 'object' && 'toDate' in raw && typeof (raw as { toDate: () => Date }).toDate === 'function') {
    return (raw as { toDate: () => Date }).toDate().getTime();
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const t = new Date(trimmed).getTime();
    return Number.isNaN(t) ? null : t;
  }
  return null;
}

function parseTargetEndMs(raw: unknown): number | null {
  if (typeof raw !== 'string') return getDocTimestampMs(raw);
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Date-only strings (YYYY-MM-DD) should be treated as end-of-day local time
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const t = new Date(`${trimmed}T23:59:59.999`).getTime();
    return Number.isNaN(t) ? null : t;
  }
  const t = new Date(trimmed).getTime();
  return Number.isNaN(t) ? null : t;
}

export type ClassifiedWoState = 'open' | 'completed' | 'cancelled';

export function classifyWorkOrderStatus(
  status: string,
  configuredStatuses?: WorkOrderStatusOption[],
): ClassifiedWoState {
  const normalized = status.trim().toLowerCase();
  if (normalized === 'cancelled' || normalized === 'canceled') {
    return 'cancelled';
  }
  if (configuredStatuses && configuredStatuses.length > 0) {
    const match = configuredStatuses.find((s) => s.label.trim().toLowerCase() === normalized);
    if (match) {
      const cat: WorkOrderStatusCategory = match.category;
      if (cat === 'Completed' || cat === 'Closed') return 'completed';
      return 'open';
    }
  }
  if (normalized === 'completed' || normalized === 'closed' || normalized === 'verified') {
    return 'completed';
  }
  return 'open';
}

export interface DepartmentPerformanceRow {
  departmentId: string;
  departmentName: string;
  workRequests: number;
  totalWorkOrders: number;
  openWorkOrders: number;
  completedWorkOrders: number;
  overdueWorkOrders: number;
  completionRate: number;
  avgResolutionHours: number | null;
  slaComplianceRate: number | null;
  slaTrackedCount: number;
  slaMetCount: number;
  totalCost: number;
}

export interface WorkOrderReportRecord {
  status?: string;
  departmentId?: string;
  categoryName?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
  targetCompletionDate?: unknown;
  actualCompletionDate?: unknown;
  verifiedAt?: unknown;
  totalCost?: unknown;
  laborTotal?: unknown;
  materialsTotal?: unknown;
  expensesTotal?: unknown;
}

export function computeWorkOrderAndDepartmentKpis(
  workOrders: WorkOrderReportRecord[],
  workRequests: { departmentId?: string; assignedDepartmentId?: string }[],
  departmentNames: Record<string, string>,
  configuredStatuses?: WorkOrderStatusOption[],
  nowMs = Date.now(),
) {
  const woByStatus: Record<string, number> = {};
  let totalWoCost = 0;
  let openWoCount = 0;
  let completedWoCount = 0;
  let overdueWoCount = 0;
  let resolutionHoursSum = 0;
  let resolutionSampleCount = 0;
  let slaTrackedCount = 0;
  let slaMetCount = 0;

  interface DeptAcc {
    departmentId: string;
    departmentName: string;
    workRequests: number;
    totalWorkOrders: number;
    openWorkOrders: number;
    completedWorkOrders: number;
    overdueWorkOrders: number;
    resolutionHoursSum: number;
    resolutionSampleCount: number;
    slaTrackedCount: number;
    slaMetCount: number;
    totalCost: number;
  }

  const deptMap = new Map<string, DeptAcc>();
  const ensureDept = (deptId?: string): DeptAcc => {
    const key = deptId && deptId.trim() ? deptId.trim() : '__unassigned__';
    if (!deptMap.has(key)) {
      deptMap.set(key, {
        departmentId: key,
        departmentName:
          key === '__unassigned__' ? 'Unassigned' : departmentNames[key] || key,
        workRequests: 0,
        totalWorkOrders: 0,
        openWorkOrders: 0,
        completedWorkOrders: 0,
        overdueWorkOrders: 0,
        resolutionHoursSum: 0,
        resolutionSampleCount: 0,
        slaTrackedCount: 0,
        slaMetCount: 0,
        totalCost: 0,
      });
    }
    return deptMap.get(key)!;
  };

  for (const wr of workRequests) {
    const d = ensureDept(wr.assignedDepartmentId || wr.departmentId);
    d.workRequests++;
  }

  for (const wo of workOrders) {
    const s = (wo.status as string) || 'Unknown';
    woByStatus[s] = (woByStatus[s] ?? 0) + 1;
    const state = classifyWorkOrderStatus(s, configuredStatuses);

    const explicitTotal = Number(wo.totalCost ?? 0);
    const componentSum =
      Number(wo.laborTotal ?? 0) + Number(wo.materialsTotal ?? 0) + Number(wo.expensesTotal ?? 0);
    const cost = explicitTotal > 0 ? explicitTotal : componentSum;
    totalWoCost += cost;

    const deptAcc = ensureDept(wo.departmentId);
    deptAcc.totalWorkOrders++;
    deptAcc.totalCost += cost;

    const createdMs = getDocTimestampMs(wo.createdAt);
    const targetMs = parseTargetEndMs(wo.targetCompletionDate);

    if (state === 'open') {
      openWoCount++;
      deptAcc.openWorkOrders++;
      if (targetMs !== null && nowMs > targetMs) {
        overdueWoCount++;
        deptAcc.overdueWorkOrders++;
      }
    } else if (state === 'completed') {
      completedWoCount++;
      deptAcc.completedWorkOrders++;

      const completedMs =
        parseTargetEndMs(wo.actualCompletionDate) ??
        getDocTimestampMs(wo.verifiedAt) ??
        getDocTimestampMs(wo.updatedAt);

      if (createdMs !== null && completedMs !== null && completedMs >= createdMs) {
        const hrs = (completedMs - createdMs) / 3_600_000;
        resolutionHoursSum += hrs;
        resolutionSampleCount++;
        deptAcc.resolutionHoursSum += hrs;
        deptAcc.resolutionSampleCount++;
      }

      if (targetMs !== null && completedMs !== null) {
        slaTrackedCount++;
        deptAcc.slaTrackedCount++;
        if (completedMs <= targetMs) {
          slaMetCount++;
          deptAcc.slaMetCount++;
        }
      }
    }
  }

  const woCount = workOrders.length;
  const completionRate = woCount > 0 ? Number(((completedWoCount / woCount) * 100).toFixed(1)) : 0;
  const avgResolutionHours =
    resolutionSampleCount > 0 ? Number((resolutionHoursSum / resolutionSampleCount).toFixed(1)) : null;
  const slaComplianceRate =
    slaTrackedCount > 0 ? Number(((slaMetCount / slaTrackedCount) * 100).toFixed(1)) : null;

  const byDepartment: DepartmentPerformanceRow[] = Array.from(deptMap.values())
    .map((d) => ({
      departmentId: d.departmentId,
      departmentName: d.departmentName,
      workRequests: d.workRequests,
      totalWorkOrders: d.totalWorkOrders,
      openWorkOrders: d.openWorkOrders,
      completedWorkOrders: d.completedWorkOrders,
      overdueWorkOrders: d.overdueWorkOrders,
      completionRate:
        d.totalWorkOrders > 0 ? Number(((d.completedWorkOrders / d.totalWorkOrders) * 100).toFixed(1)) : 0,
      avgResolutionHours:
        d.resolutionSampleCount > 0
          ? Number((d.resolutionHoursSum / d.resolutionSampleCount).toFixed(1))
          : null,
      slaComplianceRate:
        d.slaTrackedCount > 0 ? Number(((d.slaMetCount / d.slaTrackedCount) * 100).toFixed(1)) : null,
      slaTrackedCount: d.slaTrackedCount,
      slaMetCount: d.slaMetCount,
      totalCost: Number(d.totalCost.toFixed(2)),
    }))
    .sort((a, b) => b.totalWorkOrders + b.workRequests - (a.totalWorkOrders + a.workRequests));

  return {
    woByStatus,
    totalCost: Number(totalWoCost.toFixed(2)),
    openCount: openWoCount,
    completedCount: completedWoCount,
    overdueCount: overdueWoCount,
    completionRate,
    avgResolutionHours,
    slaComplianceRate,
    slaTrackedCount,
    slaMetCount,
    byDepartment,
  };
}

export async function getOperationalSummaryReport(
  scope: DataScope | null,
  user: UserProfile,
  filter?: OperationalReportFilter,
) {
  const buildScopedQuery = (colName: string) => {
    const colRef = collection(db, colName);
    if (scope === 'Department' && user.departmentId) {
      return query(colRef, where('departmentId', '==', user.departmentId), limit(500));
    }
    if (scope === 'Team' && user.teamId) {
      return query(colRef, where('teamId', '==', user.teamId), limit(500));
    }
    if (scope === 'Created By Me') {
      return query(colRef, where('createdBy', '==', user.uid), limit(500));
    }
    return query(colRef, limit(500));
  };

  const [wrSnap, woSnap, paySnap, assetSnap, deptSnap, woFormConfigSnap] = await Promise.all([
    getDocs(buildScopedQuery('workRequests')),
    getDocs(buildScopedQuery('workOrders')),
    getDocs(query(collection(db, 'paymentTransactions'), limit(500))),
    getDocs(query(collection(db, 'assets'), limit(500))),
    getDocs(query(collection(db, 'departments'), limit(200))),
    getDoc(doc(db, 'dynamicFormVersions', 'work_orders_default')),
  ]);

  const departmentNames: Record<string, string> = {};
  deptSnap.forEach((d) => {
    const name = d.data()?.name as string | undefined;
    if (name) departmentNames[d.id] = name;
  });

  const configuredStatuses = woFormConfigSnap.exists()
    ? (woFormConfigSnap.data()?.workOrderStatuses as WorkOrderStatusOption[] | undefined)
    : undefined;

  const startMs = filter?.startDate ? new Date(`${filter.startDate}T00:00:00`).getTime() : null;
  const endMs = filter?.endDate ? new Date(`${filter.endDate}T23:59:59.999`).getTime() : null;

  const inRange = (rawTs: unknown): boolean => {
    if (startMs === null && endMs === null) return true;
    const ms = getDocTimestampMs(rawTs);
    if (ms === null) return true;
    if (startMs !== null && ms < startMs) return false;
    if (endMs !== null && ms > endMs) return false;
    return true;
  };

  const bucketMap = new Map<string, { date: string; requests: number; workOrders: number; revenue: number; cost: number }>();
  const ensureBucket = (rawTs: unknown) => {
    const ms = getDocTimestampMs(rawTs) ?? Date.now();
    const dateKey = new Date(ms).toISOString().slice(0, 10);
    if (!bucketMap.has(dateKey)) {
      bucketMap.set(dateKey, { date: dateKey, requests: 0, workOrders: 0, revenue: 0, cost: 0 });
    }
    return bucketMap.get(dateKey)!;
  };

  const wrByStatus: Record<string, number> = {};
  const byCategory: Record<string, { requests: number; workOrders: number; cost: number }> = {};
  const filteredWrList: { departmentId?: string; assignedDepartmentId?: string }[] = [];
  let wrCount = 0;

  wrSnap.forEach((d) => {
    const data = d.data();
    if (!inRange(data.createdAt)) return;
    wrCount++;
    filteredWrList.push({
      departmentId: data.departmentId as string | undefined,
      assignedDepartmentId: data.assignedDepartmentId as string | undefined,
    });
    const s = (data.status as string) || 'Unknown';
    wrByStatus[s] = (wrByStatus[s] ?? 0) + 1;

    const cat = (data.categoryName as string) || 'Uncategorized';
    if (!byCategory[cat]) byCategory[cat] = { requests: 0, workOrders: 0, cost: 0 };
    byCategory[cat].requests++;

    ensureBucket(data.createdAt).requests++;
  });

  const filteredWoList: WorkOrderReportRecord[] = [];
  woSnap.forEach((d) => {
    const data = d.data();
    if (!inRange(data.createdAt)) return;
    filteredWoList.push(data as WorkOrderReportRecord);

    const explicitTotal = Number(data.totalCost ?? 0);
    const componentSum =
      Number(data.laborTotal ?? 0) + Number(data.materialsTotal ?? 0) + Number(data.expensesTotal ?? 0);
    const cost = explicitTotal > 0 ? explicitTotal : componentSum;

    const cat = (data.categoryName as string) || 'Uncategorized';
    if (!byCategory[cat]) byCategory[cat] = { requests: 0, workOrders: 0, cost: 0 };
    byCategory[cat].workOrders++;
    byCategory[cat].cost += cost;

    const b = ensureBucket(data.createdAt);
    b.workOrders++;
    b.cost += cost;
  });

  const woKpis = computeWorkOrderAndDepartmentKpis(
    filteredWoList,
    filteredWrList,
    departmentNames,
    configuredStatuses,
  );

  let totalPaid = 0;
  let payCount = 0;
  const payByMethod: Record<string, { count: number; amount: number }> = {};

  paySnap.forEach((d) => {
    const data = d.data();
    if (!inRange(data.createdAt)) return;
    payCount++;
    const amt = Number(data.amount ?? 0);
    const method = (data.method as string) || 'Cash';
    if (!payByMethod[method]) payByMethod[method] = { count: 0, amount: 0 };
    payByMethod[method].count++;
    if (data.status === 'Paid') {
      totalPaid += amt;
      payByMethod[method].amount += amt;
      ensureBucket(data.createdAt).revenue += amt;
    }
  });

  const assetsByStatus: Record<string, number> = {};
  assetSnap.forEach((d) => {
    const s = (d.data().status as string) || 'Active';
    assetsByStatus[s] = (assetsByStatus[s] ?? 0) + 1;
  });

  const dailyBuckets = Array.from(bucketMap.values()).sort((a, b) => a.date.localeCompare(b.date));
  const forecast = computeOperationalForecast(dailyBuckets, 30);

  return {
    scopeApplied: scope ?? 'All Records',
    workRequests: { total: wrCount, byStatus: wrByStatus },
    workOrders: {
      total: filteredWoList.length,
      openCount: woKpis.openCount,
      completedCount: woKpis.completedCount,
      overdueCount: woKpis.overdueCount,
      completionRate: woKpis.completionRate,
      avgResolutionHours: woKpis.avgResolutionHours,
      slaComplianceRate: woKpis.slaComplianceRate,
      slaTrackedCount: woKpis.slaTrackedCount,
      slaMetCount: woKpis.slaMetCount,
      byStatus: woKpis.woByStatus,
      totalCost: woKpis.totalCost,
    },
    payments: { totalTransactions: payCount, totalPaid: Number(totalPaid.toFixed(2)), byMethod: payByMethod },
    assets: { total: assetSnap.size, byStatus: assetsByStatus },
    byDepartment: woKpis.byDepartment,
    byCategory,
    dailyBuckets,
    forecast,
  };
}
