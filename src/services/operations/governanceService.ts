import {
  collection,
  doc,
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

export async function getOperationalSummaryReport(scope: DataScope | null, user: UserProfile) {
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

  const [wrSnap, woSnap, paySnap, assetSnap] = await Promise.all([
    getDocs(buildScopedQuery('workRequests')),
    getDocs(buildScopedQuery('workOrders')),
    getDocs(query(collection(db, 'paymentTransactions'), limit(500))),
    getDocs(query(collection(db, 'assets'), limit(500))),
  ]);

  const wrByStatus: Record<string, number> = {};
  wrSnap.forEach((d) => {
    const s = (d.data().status as string) || 'Unknown';
    wrByStatus[s] = (wrByStatus[s] ?? 0) + 1;
  });

  const woByStatus: Record<string, number> = {};
  let totalWoCost = 0;
  woSnap.forEach((d) => {
    const data = d.data();
    const s = (data.status as string) || 'Unknown';
    woByStatus[s] = (woByStatus[s] ?? 0) + 1;
    totalWoCost += Number(data.totalCost ?? 0);
  });

  let totalPaid = 0;
  paySnap.forEach((d) => {
    const data = d.data();
    if (data.status === 'Paid') totalPaid += Number(data.amount ?? 0);
  });

  const assetsByStatus: Record<string, number> = {};
  assetSnap.forEach((d) => {
    const s = (d.data().status as string) || 'Active';
    assetsByStatus[s] = (assetsByStatus[s] ?? 0) + 1;
  });

  return {
    scopeApplied: scope ?? 'All Records',
    workRequests: { total: wrSnap.size, byStatus: wrByStatus },
    workOrders: { total: woSnap.size, byStatus: woByStatus, totalCost: Number(totalWoCost.toFixed(2)) },
    payments: { totalTransactions: paySnap.size, totalPaid: Number(totalPaid.toFixed(2)) },
    assets: { total: assetSnap.size, byStatus: assetsByStatus },
  };
}
