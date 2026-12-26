import { collection, doc, runTransaction, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '@/services/firebase/config';

const SENSITIVE_KEYS = new Set([
  'password',
  'passwordHash',
  'token',
  'secret',
  'apiKey',
  'bearerToken',
  'cvv',
  'cardNumber',
  'webhookSecret',
  'smtpPassword',
]);

function redactSensitive(obj?: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!obj) return null;
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (SENSITIVE_KEYS.has(k) || k.toLowerCase().includes('secret') || k.toLowerCase().includes('password')) {
      clean[k] = '[REDACTED]';
    } else if (v && typeof v === 'object' && !Array.isArray(v)) {
      clean[k] = redactSensitive(v as Record<string, unknown>);
    } else {
      clean[k] = v;
    }
  }
  return clean;
}

export interface AuditInput {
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
  source?: 'WEB' | 'SYSTEM';
}

export async function recordAuditLog(input: AuditInput): Promise<string> {
  const ref = doc(collection(db, 'auditLogs'));
  await setDoc(ref, {
    id: ref.id,
    actorUid: input.actorUid,
    actorName: input.actorName,
    action: input.action,
    module: input.module,
    feature: input.feature,
    targetRecordId: input.targetRecordId,
    targetDisplayName: input.targetDisplayName,
    description: input.description,
    previousValues: redactSensitive(input.previousValues),
    newValues: redactSensitive(input.newValues),
    metadata: {},
    source: input.source ?? 'WEB',
    timestamp: serverTimestamp(),
  });
  return ref.id;
}

export async function generateSequenceNumber(
  counterKey: 'workRequest' | 'workOrder' | 'serviceCounter' | 'payment',
  defaultPrefix: string,
  includeYear = true,
): Promise<string> {
  const year = new Date().getFullYear();
  const seqDocRef = doc(db, 'systemSettings', `seq_${counterKey}_${includeYear ? year : 'all'}`);

  const nextVal = await runTransaction(db, async (tx) => {
    const snap = await tx.get(seqDocRef);
    const current = snap.exists() ? ((snap.data()?.value as number) ?? 0) : 0;
    const updated = current + 1;
    tx.set(
      seqDocRef,
      {
        value: updated,
        prefix: defaultPrefix,
        year: includeYear ? year : null,
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
    return updated;
  });

  const padded = String(nextVal).padStart(6, '0');
  return includeYear ? `${defaultPrefix}-${year}-${padded}` : `${defaultPrefix}-${padded}`;
}

export async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function generateRandomToken(byteLength = 24): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
