import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from '@/services/firebase/config';
import { recordAuditLog } from '@/services/operations/auditService';
import {
  addParticipantsToWorkOrderChannel,
  closeWorkOrderChannel,
  postWorkOrderActivityToChannel,
} from '@/services/operations/workOrderChannelService';

async function appendWorkOrderActionLog(
  workOrderId: string | undefined,
  action: string,
  actorUid: string,
  actorName: string,
  notes: string,
  taggedUsers?: { uid: string; name: string }[],
) {
  if (!workOrderId) return;
  await setDoc(doc(collection(db, 'workOrderHistory')), {
    workOrderId,
    action,
    actorUid,
    actorName,
    notes,
    timestamp: serverTimestamp(),
  });
  await postWorkOrderActivityToChannel({
    workOrderId,
    action,
    actorUid,
    actorName,
    details: notes,
    taggedUsers,
  });
}

export function computeWorkflowProgressPercent(
  stepProgress: { stepId: string; state: string }[] | undefined,
  currentStepId?: string,
  state?: string,
): number {
  if (!stepProgress || stepProgress.length === 0) return 0;
  const totalSteps = stepProgress.length;
  if (state === 'Completed') return 100;
  const activeIdxById = currentStepId ? stepProgress.findIndex((s) => s.stepId === currentStepId) : -1;
  const activeIdx = activeIdxById >= 0 ? activeIdxById : stepProgress.findIndex((s) => s.state === 'Current');
  const completedSteps = stepProgress.filter((s) => s.state === 'Completed').length;
  const currentStepNumber = activeIdx >= 0 ? activeIdx + 1 : Math.max(1, completedSteps);
  return Math.round((currentStepNumber / Math.max(1, totalSteps)) * 100);
}

async function syncPublicTrackingWorkflowProgress(
  workOrderId: string,
  progressPercent: number,
  statusName?: string,
) {
  try {
    const woSnap = await getDoc(doc(db, 'workOrders', workOrderId));
    if (!woSnap.exists()) return;
    const wo = woSnap.data();
    const wrId = wo?.linkedWorkRequestId as string | undefined;
    if (!wrId) return;
    const wrSnap = await getDoc(doc(db, 'workRequests', wrId));
    if (!wrSnap.exists()) return;
    const tokenHash = wrSnap.data()?.publicTrackingTokenHash as string | undefined;
    if (!tokenHash) return;
    const pubRef = doc(db, 'publicTrackingTokens', tokenHash);
    const pubSnap = await getDoc(pubRef);
    if (!pubSnap.exists()) return;
    const pubData = pubSnap.data() ?? {};
    const serviceItems = (pubData.serviceItems ?? []) as Record<string, unknown>[];
    if (serviceItems.length === 0) return;
    const updatedItems = serviceItems.map((it) => {
      if (it.workOrderId === workOrderId || (wo?.serviceItemId && it.id === wo.serviceItemId)) {
        return {
          ...it,
          progressPercent,
          ...(statusName ? { status: statusName } : {}),
        };
      }
      return it;
    });
    await updateDoc(pubRef, {
      serviceItems: updatedItems,
      ...(statusName ? { workOrderStatus: statusName } : {}),
    });
  } catch {
    // Public tracking token may not exist yet
  }
}
import { UserProfile } from '@/types/auth';
import {
  ApprovalStage,
  CategoryApprovalLevel,
  CategoryApprovalRule,
  DesignSubmission,
  EscalationActionType,
  ReassignmentHistoryEntry,
  StageAssignmentType,
  StatusAssignmentMethod,
  WorkAssignment,
  WorkCategoryApprovalVersion,
  WorkCategoryStatus,
  WorkCategoryWorkflowVersion,
  WorkflowAssignmentRule,
  WorkflowConditionGroup,
  WorkflowConditionRule,
  WorkflowStep,
  WorkflowTask,
  WorkflowTransition,
  WorkRequestCategory,
  WorkWorkflowInstance,
  WorkWorkflowStepProgress,
} from '@/types/work';

export interface WorkflowEvaluationContext {
  categoryId?: string;
  priority?: string;
  requesterDepartmentId?: string;
  assignedDepartmentId?: string;
  estimatedCost?: number;
  actualCost?: number;
  assetId?: string;
  workType?: string;
  approvalResult?: string;
  customFields?: Record<string, unknown>;
}

export function evaluateConditionRule(
  rule: WorkflowConditionRule,
  ctx: WorkflowEvaluationContext,
): boolean {
  let actual: unknown;
  switch (rule.field) {
    case 'categoryId':
      actual = ctx.categoryId;
      break;
    case 'priority':
      actual = ctx.priority;
      break;
    case 'requesterDepartmentId':
      actual = ctx.requesterDepartmentId;
      break;
    case 'assignedDepartmentId':
      actual = ctx.assignedDepartmentId;
      break;
    case 'estimatedCost':
      actual = Number(ctx.estimatedCost ?? 0);
      break;
    case 'actualCost':
      actual = Number(ctx.actualCost ?? 0);
      break;
    case 'assetId':
      actual = ctx.assetId;
      break;
    case 'workType':
      actual = ctx.workType;
      break;
    case 'approvalResult':
      actual = ctx.approvalResult;
      break;
    case 'customField':
      actual = rule.customFieldKey ? ctx.customFields?.[rule.customFieldKey] : undefined;
      break;
  }

  switch (rule.operator) {
    case 'equals':
      return String(actual ?? '').toLowerCase() === String(rule.value ?? '').toLowerCase();
    case 'not_equals':
      return String(actual ?? '').toLowerCase() !== String(rule.value ?? '').toLowerCase();
    case 'gt':
      return Number(actual ?? 0) > Number(rule.value ?? 0);
    case 'gte':
      return Number(actual ?? 0) >= Number(rule.value ?? 0);
    case 'lt':
      return Number(actual ?? 0) < Number(rule.value ?? 0);
    case 'lte':
      return Number(actual ?? 0) <= Number(rule.value ?? 0);
    case 'between': {
      const num = Number(actual ?? 0);
      const min = Number(rule.value ?? 0);
      const max = Number(rule.secondaryValue ?? Number.MAX_SAFE_INTEGER);
      return num >= min && num <= max;
    }
    case 'contains':
      return String(actual ?? '').toLowerCase().includes(String(rule.value ?? '').toLowerCase());
    case 'in': {
      const arr = Array.isArray(rule.value)
        ? rule.value.map((v) => String(v).toLowerCase())
        : String(rule.value ?? '')
            .split(',')
            .map((v) => v.trim().toLowerCase());
      return arr.includes(String(actual ?? '').toLowerCase());
    }
    default:
      return false;
  }
}

export function evaluateConditionGroup(
  group: WorkflowConditionGroup | undefined,
  ctx: WorkflowEvaluationContext,
): boolean {
  if (!group || !Array.isArray(group.rules) || group.rules.length === 0) return true;
  if (group.logic === 'OR') {
    return group.rules.some((r) => evaluateConditionRule(r, ctx));
  }
  return group.rules.every((r) => evaluateConditionRule(r, ctx));
}

export function selectMatchingApprovalRules(
  rules: CategoryApprovalRule[],
  stage: ApprovalStage,
  ctx: WorkflowEvaluationContext,
): CategoryApprovalRule[] {
  return rules
    .filter((r) => r.isActive && r.stage === stage && evaluateConditionGroup(r.conditionGroup, ctx))
    .sort((a, b) => a.priority - b.priority);
}

export function resolveAvailableTransitions(
  version: Pick<WorkCategoryWorkflowVersion, 'steps' | 'transitions'>,
  currentStepId: string,
  ctx: WorkflowEvaluationContext,
): { transition: WorkflowTransition; targetStep: WorkflowStep }[] {
  const stepMap = new Map(version.steps.map((s) => [s.id, s]));
  const explicit = version.transitions
    .filter((t) => t.fromStepId === currentStepId && evaluateConditionGroup(t.conditionGroup, ctx))
    .sort((a, b) => a.priority - b.priority);

  const results: { transition: WorkflowTransition; targetStep: WorkflowStep }[] = [];
  for (const t of explicit) {
    const targetStep = stepMap.get(t.toStepId);
    if (targetStep) results.push({ transition: t, targetStep });
  }

  // Fallback to step.nextStepIds if no explicit transitions defined for this step
  if (results.length === 0) {
    const cur = stepMap.get(currentStepId);
    if (cur) {
      cur.nextStepIds.forEach((nextId, idx) => {
        const targetStep = stepMap.get(nextId);
        if (targetStep) {
          results.push({
            transition: {
              id: `auto_${cur.id}_${nextId}`,
              fromStepId: cur.id,
              toStepId: nextId,
              label: `Proceed to ${targetStep.stepName}`,
              priority: idx + 1,
            },
            targetStep,
          });
        }
      });
    }
  }
  return results;
}

export function validateStatusTransitionGate(
  targetStatus: Partial<WorkCategoryStatus> | undefined,
  step: Partial<WorkflowStep> | undefined,
  input: { remarks?: string; attachments?: string[]; checklistCompleted?: boolean; approvalGranted?: boolean },
): void {
  const needsRemarks = Boolean(targetStatus?.requiresRemarks || step?.requiresRemarks);
  if (needsRemarks && !input.remarks?.trim()) {
    throw new Error(`Remarks are required before transitioning to "${targetStatus?.statusName ?? step?.stepName ?? 'next step'}".`);
  }
  const needsAttachment = Boolean(targetStatus?.requiresAttachment || step?.requiresAttachment);
  if (needsAttachment && (!input.attachments || input.attachments.length === 0)) {
    throw new Error(`At least one attachment is required before transitioning to "${targetStatus?.statusName ?? step?.stepName ?? 'next step'}".`);
  }
  if (targetStatus?.requiresChecklist && input.checklistCompleted === false) {
    throw new Error(`Checklist completion is required before transitioning to "${targetStatus.statusName}".`);
  }
  if (step?.approvalRequired && input.approvalGranted === false) {
    throw new Error(`Approval is required before completing step "${step.stepName}".`);
  }
}

export function evaluateLevelApprovalCompletion(
  level: CategoryApprovalLevel,
  approvedUids: string[],
  rejectedUids: string[],
): 'Pending' | 'Approved' | 'Rejected' {
  if (rejectedUids.length > 0) return 'Rejected';
  const uniqueApproved = new Set(approvedUids);
  if (level.completionRule === 'ANY_ONE') {
    return uniqueApproved.size >= 1 ? 'Approved' : 'Pending';
  }
  const required =
    level.requiredCount && level.requiredCount > 0
      ? Math.min(level.requiredCount, level.approverUids.length)
      : level.approverUids.length;
  if (required === 0) return 'Approved';
  return uniqueApproved.size >= required ? 'Approved' : 'Pending';
}

// ---------- Category-Specific Work Statuses ----------

export async function getCategoryStatuses(categoryId: string): Promise<WorkCategoryStatus[]> {
  const snap = await getDocs(
    query(collection(db, 'workCategoryStatuses'), where('categoryId', '==', categoryId)),
  );
  return snap.docs
    .map((d) => ({ id: d.id, ...d.data() }) as WorkCategoryStatus)
    .sort((a, b) => a.sequenceNumber - b.sequenceNumber);
}

export async function saveCategoryStatus(
  input: Omit<WorkCategoryStatus, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
  actor: UserProfile,
): Promise<string> {
  const ref = input.id
    ? doc(db, 'workCategoryStatuses', input.id)
    : doc(collection(db, 'workCategoryStatuses'));
  const isUpdate = Boolean(input.id);

  await setDoc(
    ref,
    {
      ...input,
      id: ref.id,
      updatedAt: serverTimestamp(),
      ...(isUpdate ? {} : { createdAt: serverTimestamp(), createdBy: actor.uid }),
    },
    { merge: true },
  );

  await recordAuditLog({
    actorUid: actor.uid,
    actorName: `${actor.firstName} ${actor.lastName}`,
    action: isUpdate ? 'UPDATE_STATUS' : 'CREATE_STATUS',
    module: 'Workflow Management',
    feature: 'Category Statuses',
    targetRecordId: ref.id,
    targetDisplayName: `${input.statusName} (${input.statusCode})`,
    description: `${isUpdate ? 'Updated' : 'Created'} category status "${input.statusName}" for category ${input.categoryId}`,
  });

  return ref.id;
}

export async function reorderCategoryStatuses(
  orderedIds: string[],
  actor: UserProfile,
  categoryId: string,
): Promise<void> {
  const batch = writeBatch(db);
  orderedIds.forEach((id, idx) => {
    batch.update(doc(db, 'workCategoryStatuses', id), {
      sequenceNumber: idx + 1,
      updatedAt: serverTimestamp(),
    });
  });
  await batch.commit();

  await recordAuditLog({
    actorUid: actor.uid,
    actorName: `${actor.firstName} ${actor.lastName}`,
    action: 'REORDER_STATUSES',
    module: 'Workflow Management',
    feature: 'Category Statuses',
    targetRecordId: categoryId,
    targetDisplayName: categoryId,
    description: `Reordered ${orderedIds.length} statuses for category ${categoryId}`,
  });
}

export async function deleteCategoryStatus(
  statusId: string,
  categoryId: string,
  statusName: string,
  actor: UserProfile,
): Promise<void> {
  const [wrSnap, woSnap, wfSnap] = await Promise.all([
    getDocs(query(collection(db, 'workRequests'), where('categoryStatusId', '==', statusId), limit(1))),
    getDocs(query(collection(db, 'workOrders'), where('categoryStatusId', '==', statusId), limit(1))),
    getDocs(query(collection(db, 'workWorkflowInstances'), where('currentStatusId', '==', statusId), limit(1))),
  ]);

  if (!wrSnap.empty || !woSnap.empty || !wfSnap.empty) {
    throw new Error(
      `Status "${statusName}" is already referenced by existing transactions and cannot be deleted. Deactivate it instead.`,
    );
  }

  await deleteDoc(doc(db, 'workCategoryStatuses', statusId));

  await recordAuditLog({
    actorUid: actor.uid,
    actorName: `${actor.firstName} ${actor.lastName}`,
    action: 'DELETE_STATUS',
    module: 'Workflow Management',
    feature: 'Category Statuses',
    targetRecordId: statusId,
    targetDisplayName: statusName,
    description: `Deleted unused status "${statusName}" from category ${categoryId}`,
  });
}

// ---------- Workflow Versioning & Publishing ----------

export async function saveWorkflowDraft(
  input: {
    id?: string;
    categoryId: string;
    name: string;
    steps: WorkflowStep[];
    transitions: WorkflowTransition[];
  },
  actor: UserProfile,
): Promise<WorkCategoryWorkflowVersion> {
  const existingSnap = await getDocs(
    query(collection(db, 'workCategoryWorkflowVersions'), where('categoryId', '==', input.categoryId)),
  );
  const existingVersions = existingSnap.docs.map((d) => d.data() as WorkCategoryWorkflowVersion);
  const maxVersion = existingVersions.reduce((m, v) => Math.max(m, v.version ?? 0), 0);

  let ref = input.id
    ? doc(db, 'workCategoryWorkflowVersions', input.id)
    : doc(collection(db, 'workCategoryWorkflowVersions'));
  let nextVersion = maxVersion + 1;

  if (input.id) {
    const curSnap = await getDoc(ref);
    if (curSnap.exists() && curSnap.data().state === 'Published') {
      // Never mutate a Published version — create a new Draft version
      ref = doc(collection(db, 'workCategoryWorkflowVersions'));
    } else if (curSnap.exists()) {
      nextVersion = Number(curSnap.data().version ?? nextVersion);
    }
  }

  const payload: Omit<WorkCategoryWorkflowVersion, 'createdAt' | 'updatedAt'> = {
    id: ref.id,
    categoryId: input.categoryId,
    name: input.name.trim(),
    version: nextVersion,
    state: 'Draft',
    steps: input.steps,
    transitions: input.transitions,
    createdBy: actor.uid,
  };

  await setDoc(
    ref,
    {
      ...payload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );

  await recordAuditLog({
    actorUid: actor.uid,
    actorName: `${actor.firstName} ${actor.lastName}`,
    action: 'SAVE_WORKFLOW_DRAFT',
    module: 'Workflow Management',
    feature: 'Workflow Designer',
    targetRecordId: ref.id,
    targetDisplayName: `${input.name} (v${nextVersion})`,
    description: `Saved workflow draft v${nextVersion} for category ${input.categoryId}`,
  });

  return { ...payload, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
}

export async function publishWorkflowVersion(versionId: string, actor: UserProfile): Promise<void> {
  const targetRef = doc(db, 'workCategoryWorkflowVersions', versionId);
  const targetSnap = await getDoc(targetRef);
  if (!targetSnap.exists()) throw new Error('Workflow version not found.');
  const target = targetSnap.data() as WorkCategoryWorkflowVersion;
  if (!target.steps || target.steps.length === 0) {
    throw new Error('Cannot publish an empty workflow. Add at least one workflow step.');
  }

  const prevPubSnap = await getDocs(
    query(
      collection(db, 'workCategoryWorkflowVersions'),
      where('categoryId', '==', target.categoryId),
      where('state', '==', 'Published'),
    ),
  );

  await runTransaction(db, async (tx) => {
    for (const d of prevPubSnap.docs) {
      if (d.id !== versionId) {
        tx.update(d.ref, { state: 'Archived', updatedAt: serverTimestamp() });
      }
    }
    tx.update(targetRef, {
      state: 'Published',
      publishedAt: serverTimestamp(),
      publishedBy: actor.uid,
      publishedByName: `${actor.firstName} ${actor.lastName}`,
      updatedAt: serverTimestamp(),
    });
    tx.update(doc(db, 'workRequestCategories', target.categoryId), {
      activeWorkflowVersionId: versionId,
      activeWorkflowVersionNumber: target.version,
    });
  });

  await recordAuditLog({
    actorUid: actor.uid,
    actorName: `${actor.firstName} ${actor.lastName}`,
    action: 'PUBLISH_WORKFLOW',
    module: 'Workflow Management',
    feature: 'Workflow Designer',
    targetRecordId: versionId,
    targetDisplayName: `${target.name} (v${target.version})`,
    description: `Published workflow v${target.version} for category ${target.categoryId}. Ongoing transactions retain their original version.`,
  });
}

export async function migrateWorkflowInstance(
  instanceId: string,
  targetVersionId: string,
  actor: UserProfile,
): Promise<void> {
  const [instSnap, verSnap] = await Promise.all([
    getDoc(doc(db, 'workWorkflowInstances', instanceId)),
    getDoc(doc(db, 'workCategoryWorkflowVersions', targetVersionId)),
  ]);
  if (!instSnap.exists()) throw new Error('Workflow instance not found.');
  if (!verSnap.exists()) throw new Error('Target workflow version not found.');
  const inst = instSnap.data() as WorkWorkflowInstance;
  const ver = verSnap.data() as WorkCategoryWorkflowVersion;
  if (ver.state !== 'Published') throw new Error('Can only migrate to a Published workflow version.');
  if (ver.categoryId !== inst.categoryId) throw new Error('Workflow version belongs to a different category.');

  const matchedStep = ver.steps.find((s) => s.associatedStatusCode === inst.currentStatusCode) ?? ver.steps[0];
  await updateDoc(doc(db, 'workWorkflowInstances', instanceId), {
    workflowVersionId: ver.id,
    workflowVersionNumber: ver.version,
    currentStepId: matchedStep.id,
    currentStepName: matchedStep.stepName,
    updatedAt: serverTimestamp(),
  });

  await setDoc(doc(collection(db, 'workWorkflowHistory')), {
    workflowInstanceId: instanceId,
    recordType: inst.recordType,
    recordId: inst.recordId,
    categoryId: inst.categoryId,
    fromStepName: inst.currentStepName,
    toStepName: matchedStep.stepName,
    fromStatusName: inst.currentStatusName,
    toStatusName: inst.currentStatusName,
    action: `MIGRATED_TO_V${ver.version}`,
    actorUid: actor.uid,
    actorName: `${actor.firstName} ${actor.lastName}`,
    remarks: `Explicitly migrated from v${inst.workflowVersionNumber} to v${ver.version}`,
    timestamp: serverTimestamp(),
  });

  await recordAuditLog({
    actorUid: actor.uid,
    actorName: `${actor.firstName} ${actor.lastName}`,
    action: 'MIGRATE_WORKFLOW',
    module: 'Workflow Management',
    feature: 'Workflow Monitoring',
    targetRecordId: instanceId,
    targetDisplayName: inst.recordNumber,
    description: `Migrated ${inst.recordNumber} from workflow v${inst.workflowVersionNumber} to v${ver.version}`,
  });
}

// ---------- Approval Versioning & Publishing ----------

export async function saveApprovalDraft(
  input: {
    id?: string;
    categoryId: string;
    name: string;
    rules: CategoryApprovalRule[];
  },
  actor: UserProfile,
): Promise<WorkCategoryApprovalVersion> {
  const existingSnap = await getDocs(
    query(collection(db, 'workCategoryApprovalVersions'), where('categoryId', '==', input.categoryId)),
  );
  const existingVersions = existingSnap.docs.map((d) => d.data() as WorkCategoryApprovalVersion);
  const maxVersion = existingVersions.reduce((m, v) => Math.max(m, v.version ?? 0), 0);

  let ref = input.id
    ? doc(db, 'workCategoryApprovalVersions', input.id)
    : doc(collection(db, 'workCategoryApprovalVersions'));
  let nextVersion = maxVersion + 1;

  if (input.id) {
    const curSnap = await getDoc(ref);
    if (curSnap.exists() && curSnap.data().state === 'Published') {
      ref = doc(collection(db, 'workCategoryApprovalVersions'));
    } else if (curSnap.exists()) {
      nextVersion = Number(curSnap.data().version ?? nextVersion);
    }
  }

  const payload: Omit<WorkCategoryApprovalVersion, 'createdAt' | 'updatedAt'> = {
    id: ref.id,
    categoryId: input.categoryId,
    name: input.name.trim(),
    version: nextVersion,
    state: 'Draft',
    rules: input.rules,
    createdBy: actor.uid,
  };

  await setDoc(
    ref,
    { ...payload, createdAt: serverTimestamp(), updatedAt: serverTimestamp() },
    { merge: true },
  );

  await recordAuditLog({
    actorUid: actor.uid,
    actorName: `${actor.firstName} ${actor.lastName}`,
    action: 'SAVE_APPROVAL_DRAFT',
    module: 'Workflow Management',
    feature: 'Approval Rules',
    targetRecordId: ref.id,
    targetDisplayName: `${input.name} (v${nextVersion})`,
    description: `Saved category approval draft v${nextVersion} for category ${input.categoryId}`,
  });

  return { ...payload, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
}

export async function publishApprovalVersion(versionId: string, actor: UserProfile): Promise<void> {
  const targetRef = doc(db, 'workCategoryApprovalVersions', versionId);
  const targetSnap = await getDoc(targetRef);
  if (!targetSnap.exists()) throw new Error('Approval version not found.');
  const target = targetSnap.data() as WorkCategoryApprovalVersion;

  const prevPubSnap = await getDocs(
    query(
      collection(db, 'workCategoryApprovalVersions'),
      where('categoryId', '==', target.categoryId),
      where('state', '==', 'Published'),
    ),
  );

  await runTransaction(db, async (tx) => {
    for (const d of prevPubSnap.docs) {
      if (d.id !== versionId) {
        tx.update(d.ref, { state: 'Archived', updatedAt: serverTimestamp() });
      }
    }
    tx.update(targetRef, {
      state: 'Published',
      publishedAt: serverTimestamp(),
      publishedBy: actor.uid,
      publishedByName: `${actor.firstName} ${actor.lastName}`,
      updatedAt: serverTimestamp(),
    });
    tx.update(doc(db, 'workRequestCategories', target.categoryId), {
      activeApprovalVersionId: versionId,
      activeApprovalVersionNumber: target.version,
    });
  });

  await recordAuditLog({
    actorUid: actor.uid,
    actorName: `${actor.firstName} ${actor.lastName}`,
    action: 'PUBLISH_APPROVAL_WORKFLOW',
    module: 'Workflow Management',
    feature: 'Approval Rules',
    targetRecordId: versionId,
    targetDisplayName: `${target.name} (v${target.version})`,
    description: `Published approval workflow v${target.version} for category ${target.categoryId}`,
  });
}

// ---------- Personnel Assignment & Reassignment ----------

const PRIORITY_WORKLOAD_WEIGHT: Record<string, number> = {
  Critical: 4,
  Urgent: 4,
  High: 3,
  Medium: 2,
  Normal: 2,
  Low: 1,
};

async function computeWeightedWorkloadByUser(): Promise<Record<string, number>> {
  const [activeInstSnap, openWoSnap] = await Promise.all([
    getDocs(query(collection(db, 'workWorkflowInstances'), where('state', 'in', ['Active', 'Pending Approval']))),
    getDocs(collection(db, 'workOrders')),
  ]);
  const woPriorityById: Record<string, string> = {};
  openWoSnap.docs.forEach((d) => {
    const data = d.data();
    if (data?.priority) woPriorityById[d.id] = String(data.priority);
  });
  const counts: Record<string, number> = {};
  activeInstSnap.docs.forEach((d) => {
    const inst = d.data() as WorkWorkflowInstance;
    const weight = PRIORITY_WORKLOAD_WEIGHT[woPriorityById[inst.recordId] ?? 'Low'] ?? 1;
    (inst.assignedPersonnelUids ?? []).forEach((uid) => {
      counts[uid] = (counts[uid] ?? 0) + weight;
    });
  });
  return counts;
}

export async function resolveDynamicAssignment(
  category: WorkRequestCategory,
  step: WorkflowStep | undefined,
  ctx: WorkflowEvaluationContext,
): Promise<{ personnelUids: string[]; teamId?: string; departmentId?: string }> {
  if (step && step.assignmentType === 'DEPARTMENT_BASED' && step.responsiblePersonnelUids.length === 0) {
    const [usersSnap, workloadCounts] = await Promise.all([
      getDocs(collection(db, 'users')),
      computeWeightedWorkloadByUser(),
    ]);
    const usersList = usersSnap.docs.map((d) => ({ uid: d.id, ...d.data() }) as UserProfile);
    const deptId = step.assignedDepartmentId ?? category.defaultDepartmentId;
    const teamId = step.responsibleTeamId ?? category.defaultTeamId;
    const picked = resolveDepartmentStatusAssignment(
      { departmentId: deptId, teamId, assignmentMethod: 'RANDOM_AUTOMATIC' },
      {},
      usersList,
      Math.random,
      workloadCounts,
    );
    return {
      personnelUids: picked.userIds,
      teamId,
      departmentId: deptId,
    };
  }

  if (step && (step.responsiblePersonnelUids.length > 0 || step.responsibleTeamId)) {
    return {
      personnelUids: step.responsiblePersonnelUids,
      teamId: step.responsibleTeamId ?? category.defaultTeamId,
      departmentId: category.defaultDepartmentId,
    };
  }

  const rulesSnap = await getDocs(
    query(collection(db, 'workflowAssignmentRules'), where('categoryId', '==', category.id)),
  );
  const rules = rulesSnap.docs
    .map((d) => ({ id: d.id, ...d.data() }) as WorkflowAssignmentRule)
    .filter((r) => r.isActive && evaluateConditionGroup(r.conditionGroup, ctx))
    .sort((a, b) => a.priority - b.priority);

  if (rules.length > 0) {
    const matched = rules[0];
    if (matched.strategy === 'CATEGORY_COORDINATOR' && category.coordinatorUid) {
      return {
        personnelUids: [category.coordinatorUid],
        teamId: matched.targetTeamId ?? category.defaultTeamId,
        departmentId: matched.targetDepartmentId ?? category.defaultDepartmentId,
      };
    }
    if (matched.targetPersonnelUids.length > 0 || matched.targetTeamId) {
      return {
        personnelUids: matched.targetPersonnelUids,
        teamId: matched.targetTeamId ?? category.defaultTeamId,
        departmentId: matched.targetDepartmentId ?? category.defaultDepartmentId,
      };
    }
  }

  return {
    personnelUids: category.defaultPersonnelUids ?? (category.coordinatorUid ? [category.coordinatorUid] : []),
    teamId: category.defaultTeamId,
    departmentId: category.defaultDepartmentId,
  };
}

export async function assignOrReassignWork(
  input: {
    recordType: 'workRequest' | 'workOrder';
    recordId: string;
    recordNumber: string;
    categoryId: string;
    workflowInstanceId?: string;
    stepId?: string;
    newPersonnelUids: string[];
    newTeamId?: string;
    assignmentType: 'Manual' | 'Automatic';
    remarks?: string;
  },
  actor: UserProfile,
): Promise<string> {
  const existingSnap = await getDocs(
    query(
      collection(db, 'workAssignments'),
      where('recordId', '==', input.recordId),
      where('status', '==', 'Active'),
      limit(1),
    ),
  );

  const actorName = `${actor.firstName} ${actor.lastName}`;
  const nowIso = new Date().toISOString();
  let previousUids: string[] = [];
  let assignmentId = '';

  if (!existingSnap.empty) {
    const prevDoc = existingSnap.docs[0];
    const prev = prevDoc.data() as WorkAssignment;
    previousUids = prev.assignedPersonnelUids ?? [];
    assignmentId = prevDoc.id;

    const historyEntry: ReassignmentHistoryEntry = {
      previousPersonnelUids: previousUids,
      previousTeamId: prev.assignedTeamId,
      newPersonnelUids: input.newPersonnelUids,
      newTeamId: input.newTeamId,
      assignedByUid: actor.uid,
      assignedByName: actorName,
      assignmentType: input.assignmentType,
      remarks: input.remarks,
      timestamp: nowIso,
    };

    await updateDoc(prevDoc.ref, {
      assignedPersonnelUids: input.newPersonnelUids,
      ...(input.newTeamId ? { assignedTeamId: input.newTeamId } : {}),
      assignmentType: input.assignmentType,
      assignedByUid: actor.uid,
      assignedByName: actorName,
      remarks: input.remarks ?? '',
      history: [...(prev.history ?? []), historyEntry],
      updatedAt: serverTimestamp(),
    });
  } else {
    const ref = doc(collection(db, 'workAssignments'));
    assignmentId = ref.id;
    const initialEntry: ReassignmentHistoryEntry = {
      previousPersonnelUids: [],
      newPersonnelUids: input.newPersonnelUids,
      newTeamId: input.newTeamId,
      assignedByUid: actor.uid,
      assignedByName: actorName,
      assignmentType: input.assignmentType,
      remarks: input.remarks,
      timestamp: nowIso,
    };

    await setDoc(ref, {
      id: ref.id,
      recordType: input.recordType,
      recordId: input.recordId,
      categoryId: input.categoryId,
      workflowInstanceId: input.workflowInstanceId ?? '',
      stepId: input.stepId ?? '',
      assignedPersonnelUids: input.newPersonnelUids,
      assignedTeamId: input.newTeamId ?? '',
      assignmentType: input.assignmentType,
      assignedByUid: actor.uid,
      assignedByName: actorName,
      remarks: input.remarks ?? '',
      status: 'Active',
      history: [initialEntry],
      assignedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  // Update target record & workflow instance
  const targetCol = input.recordType === 'workRequest' ? 'workRequests' : 'workOrders';
  await updateDoc(doc(db, targetCol, input.recordId), {
    ...(input.recordType === 'workOrder'
      ? { technicianUids: input.newPersonnelUids }
      : { assignedPersonnelUids: input.newPersonnelUids }),
    ...(input.newTeamId ? { teamId: input.newTeamId } : {}),
    updatedAt: serverTimestamp(),
  });

  if (input.workflowInstanceId) {
    await updateDoc(doc(db, 'workWorkflowInstances', input.workflowInstanceId), {
      assignedPersonnelUids: input.newPersonnelUids,
      ...(input.newTeamId ? { assignedTeamId: input.newTeamId } : {}),
      updatedAt: serverTimestamp(),
    });
  }

  // Notify new assignees
  for (const uid of input.newPersonnelUids) {
    await setDoc(doc(collection(db, 'inAppNotifications')), {
      recipientUid: uid,
      type: 'assignment',
      title: `${previousUids.length > 0 ? 'Work Reassigned' : 'Work Assigned'}: ${input.recordNumber}`,
      body: `You have been assigned to ${input.recordNumber}${input.remarks ? ` (${input.remarks})` : ''}.`,
      targetPath: input.recordType === 'workRequest' ? `/work-requests/${input.recordId}` : `/work-orders/${input.recordId}`,
      relatedId: input.recordId,
      isRead: false,
      createdAt: serverTimestamp(),
    });
  }

  await recordAuditLog({
    actorUid: actor.uid,
    actorName,
    action: previousUids.length > 0 ? 'REASSIGN_WORK' : 'ASSIGN_WORK',
    module: input.recordType === 'workRequest' ? 'Work Requests' : 'Work Orders',
    feature: 'Personnel Assignment',
    targetRecordId: input.recordId,
    targetDisplayName: input.recordNumber,
    description: `${previousUids.length > 0 ? 'Reassigned' : 'Assigned'} ${input.recordNumber} (${input.assignmentType})`,
    previousValues: { assignedPersonnelUids: previousUids },
    newValues: { assignedPersonnelUids: input.newPersonnelUids, teamId: input.newTeamId },
  });

  if (input.recordType === 'workOrder') {
    await addParticipantsToWorkOrderChannel(input.recordId, input.newPersonnelUids);
    const taggedAssignees = await Promise.all(
      input.newPersonnelUids.map(async (uid) => {
        const uSnap = await getDoc(doc(db, 'users', uid));
        const u = uSnap.exists() ? (uSnap.data() as UserProfile) : null;
        return { uid, name: u ? `${u.firstName} ${u.lastName}` : uid };
      }),
    );
    await appendWorkOrderActionLog(
      input.recordId,
      previousUids.length > 0 ? 'Workflow Reassigned' : 'Workflow Assigned',
      actor.uid,
      actorName,
      `${previousUids.length > 0 ? 'Reassigned' : 'Assigned'} (${input.assignmentType})${input.remarks ? `: ${input.remarks}` : ''}`,
      taggedAssignees,
    );
  }

  return assignmentId;
}

// ---------- Workflow Runtime Initialization & Transitions ----------

export function resolveStageAssignment(
  step: WorkflowStep,
  instance: Partial<WorkWorkflowInstance>,
  users: UserProfile[],
): { userIds: string[]; assignmentType: StageAssignmentType } {
  const activeUsers = users.filter((u) => u.status === 'Active');
  const activeUidSet = new Set(activeUsers.map((u) => u.uid));
  const type = step.assignmentType ?? 'FIXED_USER';

  const resolveByType = (t: StageAssignmentType): string[] => {
    switch (t) {
      case 'ORIGINAL_CREATOR': {
        const originUid = instance.originCounterUserId;
        if (originUid && (users.length === 0 || activeUidSet.has(originUid))) {
          return [originUid];
        }
        return [];
      }
      case 'PREVIOUS_STAGE_ACTOR': {
        const prevUid = instance.previousStageActorUid;
        if (prevUid && (users.length === 0 || activeUidSet.has(prevUid))) {
          return [prevUid];
        }
        return [];
      }
      case 'ROLE_BASED': {
        if (!step.assignedRoleId) return [];
        return activeUsers.filter((u) => u.roleId === step.assignedRoleId).map((u) => u.uid);
      }
      case 'DEPARTMENT_BASED': {
        if (!step.assignedDepartmentId) return [];
        return activeUsers.filter((u) => u.departmentId === step.assignedDepartmentId).map((u) => u.uid);
      }
      case 'WORK_ORDER_ASSIGNEE': {
        return (instance.assignedPersonnelUids ?? []).filter((uid) => users.length === 0 || activeUidSet.has(uid));
      }
      case 'MANAGER_APPROVER': {
        const subjectUid = instance.originCounterUserId || instance.assignedPersonnelUids?.[0];
        const subject = users.find((u) => u.uid === subjectUid);
        if (subject?.reportsToUid && (users.length === 0 || activeUidSet.has(subject.reportsToUid))) {
          return [subject.reportsToUid];
        }
        return [];
      }
      case 'FIXED_USER':
      default:
        return (step.responsiblePersonnelUids ?? []).filter((uid) => users.length === 0 || activeUidSet.has(uid));
    }
  };

  let resolved = resolveByType(type);
  if (resolved.length === 0 && step.fallbackUserId && (users.length === 0 || activeUidSet.has(step.fallbackUserId))) {
    resolved = [step.fallbackUserId];
  } else if (resolved.length === 0 && step.fallbackAssignmentType) {
    resolved = resolveByType(step.fallbackAssignmentType);
  } else if (resolved.length === 0 && (step.responsiblePersonnelUids ?? []).length > 0) {
    resolved = step.responsiblePersonnelUids;
  }

  return { userIds: Array.from(new Set(resolved)), assignmentType: type };
}

export function selectEligibleDepartmentUsers(
  users: UserProfile[],
  filter: { departmentId?: string; teamId?: string; requiredRoleId?: string },
): UserProfile[] {
  return users.filter((u) => {
    if (u.status !== 'Active') return false;
    if (filter.departmentId && u.departmentId !== filter.departmentId) return false;
    if (filter.teamId && u.teamId !== filter.teamId) return false;
    if (filter.requiredRoleId && u.roleId !== filter.requiredRoleId) return false;
    return true;
  });
}

export function resolveDepartmentStatusAssignment(
  config: {
    departmentId?: string;
    teamId?: string;
    assignmentMethod?: StatusAssignmentMethod;
    defaultAssigneeUid?: string;
    requiredRoleId?: string;
  },
  instance: Partial<WorkWorkflowInstance>,
  users: UserProfile[],
  rng: () => number = Math.random,
  activeTaskCounts?: Record<string, number>,
): { userIds: string[]; method: StatusAssignmentMethod; unassignedReason?: string } {
  const method = config.assignmentMethod ?? 'MANUAL';
  const eligible = selectEligibleDepartmentUsers(users, {
    departmentId: config.departmentId,
    teamId: config.teamId,
    requiredRoleId: config.requiredRoleId,
  });
  const eligibleSet = new Set(eligible.map((u) => u.uid));

  switch (method) {
    case 'RANDOM_AUTOMATIC': {
      if (eligible.length === 0) {
        return {
          userIds: [],
          method,
          unassignedReason: 'No eligible active personnel available in the configured Department/Team.',
        };
      }
      let pool = eligible;
      if (activeTaskCounts) {
        const minCount = Math.min(...eligible.map((u) => activeTaskCounts[u.uid] ?? 0));
        pool = eligible.filter((u) => (activeTaskCounts[u.uid] ?? 0) === minCount);
      }
      const idx = Math.min(pool.length - 1, Math.max(0, Math.floor(rng() * pool.length)));
      return { userIds: [pool[idx].uid], method };
    }
    case 'DEFAULT_ASSIGNEE': {
      if (config.defaultAssigneeUid) {
        const hasDeptOrTeam = Boolean(config.departmentId || config.teamId);
        const isEligible = hasDeptOrTeam
          ? eligibleSet.has(config.defaultAssigneeUid)
          : users.some((u) => u.uid === config.defaultAssigneeUid && u.status === 'Active');
        if (isEligible) {
          return { userIds: [config.defaultAssigneeUid], method };
        }
      }
      if (eligible.length > 0) {
        return { userIds: [eligible[0].uid], method };
      }
      return {
        userIds: [],
        method,
        unassignedReason: 'Configured default assignee is inactive or unavailable.',
      };
    }
    case 'ORIGINAL_CREATOR': {
      const originUid = instance.originCounterUserId;
      if (originUid && users.some((u) => u.uid === originUid && u.status === 'Active')) {
        return { userIds: [originUid], method };
      }
      return {
        userIds: [],
        method,
        unassignedReason: 'Original request creator is inactive or unavailable.',
      };
    }
    case 'PREVIOUS_ASSIGNEE': {
      const prevUid = instance.previousStageActorUid || instance.assignedPersonnelUids?.[0];
      if (prevUid && users.some((u) => u.uid === prevUid && u.status === 'Active')) {
        return { userIds: [prevUid], method };
      }
      return { userIds: [], method };
    }
    case 'MANUAL':
    default:
      return { userIds: [], method: 'MANUAL' };
  }
}

export async function initializeWorkflowInstance(
  input: {
    recordType: 'workRequest' | 'workOrder';
    recordId: string;
    recordNumber: string;
    categoryId: string;
    originCounterUserId?: string;
    originCounterUserName?: string;
    originTransactionId?: string;
    originalWorkRequestId?: string;
    workOrderId?: string;
    context: WorkflowEvaluationContext;
  },
  actor: UserProfile,
): Promise<WorkWorkflowInstance | null> {
  const catSnap = await getDoc(doc(db, 'workRequestCategories', input.categoryId));
  if (!catSnap.exists()) return null;
  const category = { id: catSnap.id, ...catSnap.data() } as WorkRequestCategory;
  if (!category.activeWorkflowVersionId) return null;

  const verSnap = await getDoc(doc(db, 'workCategoryWorkflowVersions', category.activeWorkflowVersionId));
  if (!verSnap.exists()) return null;
  const ver = { id: verSnap.id, ...verSnap.data() } as WorkCategoryWorkflowVersion;
  if (ver.state !== 'Published' || ver.steps.length === 0) return null;

  const orderedSteps = [...ver.steps].sort((a, b) => a.sequence - b.sequence);
  const firstStep = orderedSteps[0];
  const resolvedAssign = await resolveDynamicAssignment(category, firstStep, input.context);
  const nowIso = new Date().toISOString();

  const stepProgress: WorkWorkflowStepProgress[] = orderedSteps.map((st, idx) => {
    const teamId = idx === 0 ? resolvedAssign.teamId : st.responsibleTeamId;
    return {
      stepId: st.id,
      stepName: st.stepName,
      statusName: st.associatedStatusName,
      statusCode: st.associatedStatusCode,
      state: idx === 0 ? 'Current' : 'Pending',
      responsiblePersonnelUids: idx === 0 ? resolvedAssign.personnelUids : (st.responsiblePersonnelUids ?? []),
      ...(teamId ? { responsibleTeamId: teamId } : {}),
      ...(idx === 0 ? { startedAt: nowIso } : {}),
    };
  });

  const instRef = doc(collection(db, 'workWorkflowInstances'));
  const slaDueAt =
    firstStep.slaHours && firstStep.slaHours > 0
      ? new Date(Date.now() + firstStep.slaHours * 3600 * 1000).toISOString()
      : undefined;

  const instancePayload: Omit<WorkWorkflowInstance, 'createdAt' | 'updatedAt'> = {
    id: instRef.id,
    recordType: input.recordType,
    recordId: input.recordId,
    recordNumber: input.recordNumber,
    categoryId: category.id,
    categoryName: category.name,
    originCounterUserId: input.originCounterUserId ?? actor.uid,
    originCounterUserName: input.originCounterUserName ?? `${actor.firstName} ${actor.lastName}`,
    ...(input.originTransactionId ? { originTransactionId: input.originTransactionId } : {}),
    ...(input.originalWorkRequestId ? { originalWorkRequestId: input.originalWorkRequestId } : {}),
    ...(input.workOrderId ? { workOrderId: input.workOrderId } : {}),
    workflowVersionId: ver.id,
    workflowVersionNumber: ver.version,
    ...(category.activeApprovalVersionId ? { approvalVersionId: category.activeApprovalVersionId } : {}),
    ...(category.activeApprovalVersionNumber ? { approvalVersionNumber: category.activeApprovalVersionNumber } : {}),
    currentStepId: firstStep.id,
    currentStepName: firstStep.stepName,
    currentStatusId: firstStep.associatedStatusId,
    currentStatusName: firstStep.associatedStatusName,
    currentStatusCode: firstStep.associatedStatusCode,
    ...(resolvedAssign.teamId ? { assignedTeamId: resolvedAssign.teamId } : {}),
    assignedPersonnelUids: resolvedAssign.personnelUids,
    previousStageActorUid: actor.uid,
    stepProgress,
    ...(slaDueAt ? { slaDueAt } : {}),
    isSlaBreached: false,
    state: firstStep.approvalRequired ? 'Pending Approval' : 'Active',
  };

  await setDoc(instRef, {
    ...instancePayload,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  if (resolvedAssign.personnelUids.length > 0) {
    const usersSnap = await getDocs(collection(db, 'users'));
    const usersList = usersSnap.docs.map((d) => ({ uid: d.id, ...d.data() }) as UserProfile);
    for (const uid of resolvedAssign.personnelUids) {
      const targetUser = usersList.find((u) => u.uid === uid);
      const taskRef = doc(collection(db, 'workflowTasks'));
      await setDoc(taskRef, {
        id: taskRef.id,
        workRequestId: input.originalWorkRequestId ?? (input.recordType === 'workRequest' ? input.recordId : ''),
        workOrderId: input.workOrderId ?? (input.recordType === 'workOrder' ? input.recordId : ''),
        recordNumber: input.recordNumber,
        workflowInstanceId: instRef.id,
        workflowStageId: firstStep.id,
        workflowStageName: firstStep.stepName,
        assignedUserId: uid,
        assignedUserName: targetUser ? `${targetUser.firstName} ${targetUser.lastName}` : uid,
        assignedRole: firstStep.responsibility ?? '',
        assignmentType: firstStep.assignmentType ?? 'FIXED_USER',
        status: 'Pending',
        assignedDate: nowIso,
        reassignmentHistory: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  }

  const initProgressPct =
    input.recordType === 'workOrder'
      ? computeWorkflowProgressPercent(stepProgress, firstStep.id, instancePayload.state)
      : undefined;

  const targetCol = input.recordType === 'workRequest' ? 'workRequests' : 'workOrders';
  await updateDoc(doc(db, targetCol, input.recordId), {
    workflowInstanceId: instRef.id,
    workflowVersionId: ver.id,
    workflowVersionNumber: ver.version,
    categoryStatusId: firstStep.associatedStatusId,
    categoryStatusCode: firstStep.associatedStatusCode,
    ...(input.recordType === 'workOrder'
      ? {
          status: firstStep.associatedStatusName,
          progressPercent: initProgressPct ?? 0,
          ...(resolvedAssign.personnelUids.length > 0 ? { technicianUids: resolvedAssign.personnelUids } : {}),
        }
      : resolvedAssign.personnelUids.length > 0
        ? { assignedPersonnelUids: resolvedAssign.personnelUids }
        : {}),
    updatedAt: serverTimestamp(),
  });

  if (input.recordType === 'workOrder' && typeof initProgressPct === 'number') {
    await syncPublicTrackingWorkflowProgress(input.recordId, initProgressPct, firstStep.associatedStatusName);
  }

  await setDoc(doc(collection(db, 'workWorkflowHistory')), {
    workflowInstanceId: instRef.id,
    recordType: input.recordType,
    recordId: input.recordId,
    categoryId: category.id,
    toStepName: firstStep.stepName,
    toStatusName: firstStep.associatedStatusName,
    action: 'WORKFLOW_INITIALIZED',
    actorUid: actor.uid,
    actorName: `${actor.firstName} ${actor.lastName}`,
    remarks: `Initialized workflow "${ver.name}" v${ver.version}`,
    timestamp: serverTimestamp(),
  });

  if (input.recordType === 'workOrder') {
    await appendWorkOrderActionLog(
      input.recordId,
      'Workflow Initialized',
      actor.uid,
      `${actor.firstName} ${actor.lastName}`,
      `Started "${ver.name}" v${ver.version} at "${firstStep.stepName}" (${firstStep.associatedStatusName})`,
    );
  }

  return { ...instancePayload, createdAt: nowIso, updatedAt: nowIso };
}

export function canActorTransitionStep(
  instance: Pick<WorkWorkflowInstance, 'assignedPersonnelUids' | 'assignedTeamId' | 'originCounterUserId'>,
  currentStep: WorkflowStep | undefined,
  actor: Pick<UserProfile, 'uid' | 'roleId' | 'departmentId' | 'teamId'> | null | undefined,
): boolean {
  if (!actor?.uid) return false;
  const assignedUids = instance.assignedPersonnelUids ?? [];
  if (assignedUids.length > 0) return assignedUids.includes(actor.uid);
  if (!currentStep) return false;

  if (currentStep.assignmentType === 'ORIGINAL_CREATOR') {
    return instance.originCounterUserId === actor.uid;
  }
  if (currentStep.assignmentType === 'ROLE_BASED') {
    return Boolean(currentStep.assignedRoleId && actor.roleId === currentStep.assignedRoleId);
  }
  if (currentStep.assignmentType === 'DEPARTMENT_BASED') {
    if ((currentStep.responsiblePersonnelUids?.length ?? 0) > 0) {
      return currentStep.responsiblePersonnelUids.includes(actor.uid);
    }
    const targetTeamId = currentStep.responsibleTeamId || instance.assignedTeamId;
    if (targetTeamId) {
      return Boolean(actor.teamId && actor.teamId === targetTeamId);
    }
    if (currentStep.assignedDepartmentId) {
      return Boolean(actor.departmentId && actor.departmentId === currentStep.assignedDepartmentId);
    }
    return assignedUids.length === 0;
  }
  if ((currentStep.responsiblePersonnelUids?.length ?? 0) > 0) {
    return currentStep.responsiblePersonnelUids.includes(actor.uid);
  }
  return assignedUids.length === 0;
}

export async function transitionWorkflowStep(
  input: {
    workflowInstanceId: string;
    targetStepId: string;
    remarks?: string;
    attachments?: string[];
    checklistCompleted?: boolean;
    approvalGranted?: boolean;
  },
  actor: UserProfile,
): Promise<void> {
  const instRef = doc(db, 'workWorkflowInstances', input.workflowInstanceId);
  const instSnap = await getDoc(instRef);
  if (!instSnap.exists()) throw new Error('Workflow instance not found.');
  const inst = instSnap.data() as WorkWorkflowInstance;

  const verSnap = await getDoc(doc(db, 'workCategoryWorkflowVersions', inst.workflowVersionId));
  if (!verSnap.exists()) throw new Error('Pinned workflow version not found.');
  const ver = verSnap.data() as WorkCategoryWorkflowVersion;

  const currentStep = ver.steps.find((s) => s.id === inst.currentStepId);
  const targetStep = ver.steps.find((s) => s.id === input.targetStepId);
  if (!targetStep) throw new Error('Target workflow step not found.');

  if (!canActorTransitionStep(inst, currentStep, actor)) {
    throw new Error('Only assigned personnel or members of the assigned department/team can transition this step.');
  }

  if ((currentStep?.isDesignReviewStage || currentStep?.requiresDesignApproval) && !inst.designApproved) {
    throw new Error('Design Review approval is required before advancing to the next workflow stage.');
  }

  const statuses = await getCategoryStatuses(inst.categoryId);
  const targetStatus = statuses.find((s) => s.id === targetStep.associatedStatusId);

  validateStatusTransitionGate(targetStatus, currentStep, {
    remarks: input.remarks,
    attachments: input.attachments,
    checklistCompleted: input.checklistCompleted,
    approvalGranted: input.approvalGranted,
  });

  const [usersSnap, workloadCounts] = await Promise.all([
    getDocs(collection(db, 'users')),
    computeWeightedWorkloadByUser(),
  ]);
  const usersList = usersSnap.docs.map((d) => ({ uid: d.id, ...d.data() }) as UserProfile);

  let nextPersonnelUids: string[] = [];
  let assignmentTypeUsed: StageAssignmentType = targetStep.assignmentType ?? 'FIXED_USER';
  let unassignedNotifyReason: string | undefined;

  if (targetStatus?.assignmentMethod) {
    const deptAssign = resolveDepartmentStatusAssignment(
      {
        departmentId: targetStatus.departmentId,
        teamId: targetStatus.teamId ?? targetStep.responsibleTeamId,
        assignmentMethod: targetStatus.assignmentMethod,
        defaultAssigneeUid: targetStatus.defaultAssigneeUid,
      },
      inst,
      usersList,
      Math.random,
      workloadCounts,
    );
    nextPersonnelUids = deptAssign.userIds;
    unassignedNotifyReason = deptAssign.unassignedReason;
    if (targetStatus.assignmentMethod === 'ORIGINAL_CREATOR') assignmentTypeUsed = 'ORIGINAL_CREATOR';
    else if (targetStatus.assignmentMethod === 'PREVIOUS_ASSIGNEE') assignmentTypeUsed = 'PREVIOUS_STAGE_ACTOR';
    else if (targetStatus.assignmentMethod === 'DEFAULT_ASSIGNEE') assignmentTypeUsed = 'FIXED_USER';
    else if (targetStatus.assignmentMethod === 'RANDOM_AUTOMATIC') assignmentTypeUsed = 'DEPARTMENT_BASED';
  } else {
    const resolvedStageAssign = resolveStageAssignment(targetStep, inst, usersList);
    assignmentTypeUsed = resolvedStageAssign.assignmentType;
    nextPersonnelUids =
      resolvedStageAssign.userIds.length > 0 ? resolvedStageAssign.userIds : targetStep.responsiblePersonnelUids;
  }

  if (nextPersonnelUids.length === 0 && unassignedNotifyReason) {
    const catSnap = await getDoc(doc(db, 'workRequestCategories', inst.categoryId));
    const coordUid = catSnap.exists() ? (catSnap.data()?.coordinatorUid as string | undefined) : undefined;
    const notifyTarget = coordUid || actor.uid;
    await setDoc(doc(collection(db, 'inAppNotifications')), {
      recipientUid: notifyTarget,
      type: 'unassigned_task',
      title: `Unassigned Task Alert: ${inst.recordNumber}`,
      body: `${targetStep.stepName}: ${unassignedNotifyReason}`,
      targetPath:
        inst.recordType === 'workRequest' ? `/work-requests/${inst.recordId}` : `/work-orders/${inst.recordId}`,
      relatedId: inst.recordId,
      isRead: false,
      createdAt: serverTimestamp(),
    });
  }

  const nowIso = new Date().toISOString();
  const actorName = `${actor.firstName} ${actor.lastName}`;
  const updatedProgress = (inst.stepProgress ?? []).map((sp) => {
    if (sp.stepId === inst.currentStepId) {
      const durationMinutes = sp.startedAt
        ? Math.max(0, Math.round((Date.now() - new Date(sp.startedAt).getTime()) / 60000))
        : 0;
      return {
        ...sp,
        state: 'Completed' as const,
        completedAt: nowIso,
        durationMinutes,
        remarks: input.remarks ?? sp.remarks,
        actorName,
      };
    }
    if (sp.stepId === targetStep.id) {
      return {
        ...sp,
        state: 'Current' as const,
        responsiblePersonnelUids: nextPersonnelUids,
        startedAt: nowIso,
      };
    }
    return sp;
  });

  const nextState: WorkWorkflowInstance['state'] = targetStatus?.isCancelled
    ? 'Cancelled'
    : targetStatus?.isFinal
      ? 'Completed'
      : targetStep.approvalRequired || targetStep.isDesignReviewStage
        ? 'Pending Approval'
        : 'Active';

  await runTransaction(db, async (tx) => {
    tx.update(instRef, {
      currentStepId: targetStep.id,
      currentStepName: targetStep.stepName,
      currentStatusId: targetStep.associatedStatusId,
      currentStatusName: targetStep.associatedStatusName,
      currentStatusCode: targetStep.associatedStatusCode,
      stepProgress: updatedProgress,
      previousStageActorUid: actor.uid,
      state: nextState,
      ...(nextPersonnelUids.length > 0 ? { assignedPersonnelUids: nextPersonnelUids } : {}),
      ...(targetStep.responsibleTeamId ? { assignedTeamId: targetStep.responsibleTeamId } : {}),
      updatedAt: serverTimestamp(),
    });

    const targetCol = inst.recordType === 'workRequest' ? 'workRequests' : 'workOrders';
    const nextProgressPct = computeWorkflowProgressPercent(updatedProgress, targetStep.id, nextState);
    tx.update(doc(db, targetCol, inst.recordId), {
      categoryStatusId: targetStep.associatedStatusId,
      categoryStatusCode: targetStep.associatedStatusCode,
      ...(inst.recordType === 'workOrder'
        ? { status: targetStep.associatedStatusName, progressPercent: nextProgressPct }
        : {}),
      updatedAt: serverTimestamp(),
    });
  });

  if (inst.recordType === 'workOrder') {
    if (nextPersonnelUids.length > 0) {
      await addParticipantsToWorkOrderChannel(inst.recordId, nextPersonnelUids);
    }
    const nextProgressPct = computeWorkflowProgressPercent(updatedProgress, targetStep.id, nextState);
    await syncPublicTrackingWorkflowProgress(inst.recordId, nextProgressPct, targetStep.associatedStatusName);
    if (nextState === 'Completed' || targetStatus?.isFinal || targetStep.nextStepIds.length === 0) {
      await closeWorkOrderChannel(inst.recordId, actor);
    }
  }

  // Create workflow task for next stage assignees (idempotent check)
  for (const uid of nextPersonnelUids) {
    const existingTask = await getDocs(
      query(
        collection(db, 'workflowTasks'),
        where('workflowInstanceId', '==', inst.id),
        where('workflowStageId', '==', targetStep.id),
        where('assignedUserId', '==', uid),
        limit(1),
      ),
    );
    if (existingTask.empty) {
      const targetUser = usersList.find((u) => u.uid === uid);
      const taskRef = doc(collection(db, 'workflowTasks'));
      await setDoc(taskRef, {
        id: taskRef.id,
        workRequestId: inst.originalWorkRequestId ?? '',
        workOrderId: inst.workOrderId ?? (inst.recordType === 'workOrder' ? inst.recordId : ''),
        recordNumber: inst.recordNumber,
        workflowInstanceId: inst.id,
        workflowStageId: targetStep.id,
        workflowStageName: targetStep.stepName,
        assignedUserId: uid,
        assignedUserName: targetUser ? `${targetUser.firstName} ${targetUser.lastName}` : uid,
        assignedRole: targetStep.responsibility ?? '',
        assignmentType: assignmentTypeUsed,
        status: targetStep.isDesignReviewStage ? 'For Review' : 'Pending',
        assignedDate: nowIso,
        previousAssigneeUid: inst.assignedPersonnelUids?.[0] ?? '',
        reassignmentHistory: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  }

  await setDoc(doc(collection(db, 'workWorkflowHistory')), {
    workflowInstanceId: inst.id,
    recordType: inst.recordType,
    recordId: inst.recordId,
    categoryId: inst.categoryId,
    fromStepName: inst.currentStepName,
    toStepName: targetStep.stepName,
    fromStatusName: inst.currentStatusName,
    toStatusName: targetStep.associatedStatusName,
    action: 'STEP_TRANSITION',
    actorUid: actor.uid,
    actorName,
    remarks: input.remarks ?? '',
    attachments: input.attachments ?? [],
    timestamp: serverTimestamp(),
  });

  await recordAuditLog({
    actorUid: actor.uid,
    actorName,
    action: 'WORKFLOW_TRANSITION',
    module: inst.recordType === 'workRequest' ? 'Work Requests' : 'Work Orders',
    feature: 'Workflow Execution',
    targetRecordId: inst.recordId,
    targetDisplayName: inst.recordNumber,
    description: `Transitioned ${inst.recordNumber} from "${inst.currentStepName}" (${inst.currentStatusName}) to "${targetStep.stepName}" (${targetStep.associatedStatusName})`,
  });

  if (inst.recordType === 'workOrder') {
    const nextTagged = nextPersonnelUids.map((uid) => {
      const u = usersList.find((usr) => usr.uid === uid);
      return { uid, name: u ? `${u.firstName} ${u.lastName}` : uid };
    });
    await appendWorkOrderActionLog(
      inst.recordId,
      `Workflow: ${targetStep.associatedStatusName}`,
      actor.uid,
      actorName,
      `Transitioned from "${inst.currentStepName}" (${inst.currentStatusName}) to "${targetStep.stepName}" (${targetStep.associatedStatusName})${input.remarks ? ` — ${input.remarks}` : ''}`,
      nextTagged,
    );

    if (nextState === 'Completed' || targetStatus?.isFinal || targetStep.nextStepIds.length === 0) {
      const woSnap = await getDoc(doc(db, 'workOrders', inst.recordId));
      const wrId =
        inst.originalWorkRequestId ||
        (woSnap.exists() ? (woSnap.data()?.linkedWorkRequestId as string | undefined) : undefined);
      if (wrId) {
        const [wrSnap, linkedWosSnap] = await Promise.all([
          getDoc(doc(db, 'workRequests', wrId)),
          getDocs(query(collection(db, 'workOrders'), where('linkedWorkRequestId', '==', wrId))),
        ]);
        if (wrSnap.exists()) {
          const wrData = wrSnap.data();
          const items = (wrData?.serviceItems ?? []) as { linkedWorkOrderId?: string }[];
          const allItemsConverted = items.length === 0 || items.every((it) => Boolean(it.linkedWorkOrderId));
          const closedSet = new Set(['completed', 'closed', 'completed & closed']);
          const allWosClosed =
            linkedWosSnap.docs.length > 0 &&
            linkedWosSnap.docs.every((d) => {
              if (d.id === inst.recordId) return true;
              const st = String(d.data()?.status ?? '').trim().toLowerCase();
              return closedSet.has(st);
            });
          if (allItemsConverted && allWosClosed && wrData?.status !== 'Closed') {
            await updateDoc(doc(db, 'workRequests', wrId), {
              status: 'Closed',
              updatedAt: serverTimestamp(),
            });
            await setDoc(doc(collection(db, 'workRequestHistory')), {
              workRequestId: wrId,
              revisionNumber: wrData?.revisionNumber ?? 1,
              action: 'Closed',
              actorUid: actor.uid,
              actorName,
              publicNote: `All linked Work Orders completed & closed (${inst.recordNumber}).`,
              timestamp: serverTimestamp(),
            });
          }
        }
      }
    }
  }
}

export async function triggerWorkflowEscalation(
  input: {
    workflowInstanceId?: string;
    approvalInstanceId?: string;
    recordType: 'workRequest' | 'workOrder';
    recordId: string;
    recordNumber: string;
    categoryId: string;
    reason: string;
    actionTaken: EscalationActionType;
    escalatedToUid?: string;
  },
  actor: UserProfile,
): Promise<string> {
  const escRef = doc(collection(db, 'workflowEscalations'));
  const actorName = `${actor.firstName} ${actor.lastName}`;
  await setDoc(escRef, {
    id: escRef.id,
    workflowInstanceId: input.workflowInstanceId ?? '',
    approvalInstanceId: input.approvalInstanceId ?? '',
    recordType: input.recordType,
    recordId: input.recordId,
    categoryId: input.categoryId,
    reason: input.reason,
    actionTaken: input.actionTaken,
    escalatedToUid: input.escalatedToUid ?? '',
    triggeredByUid: actor.uid,
    triggeredByName: actorName,
    createdAt: serverTimestamp(),
  });

  if (input.workflowInstanceId) {
    await updateDoc(doc(db, 'workWorkflowInstances', input.workflowInstanceId), {
      isSlaBreached: true,
      updatedAt: serverTimestamp(),
    });
  }

  if (input.escalatedToUid) {
    await setDoc(doc(collection(db, 'inAppNotifications')), {
      recipientUid: input.escalatedToUid,
      type: 'escalation',
      title: `SLA Escalation: ${input.recordNumber}`,
      body: input.reason,
      targetPath:
        input.recordType === 'workRequest'
          ? `/work-requests/${input.recordId}`
          : `/work-orders/${input.recordId}`,
      relatedId: input.recordId,
      isRead: false,
      createdAt: serverTimestamp(),
    });
  }

  await recordAuditLog({
    actorUid: actor.uid,
    actorName,
    action: 'ESCALATION_TRIGGERED',
    module: 'Workflow Management',
    feature: 'Workflow Monitoring',
    targetRecordId: input.recordId,
    targetDisplayName: input.recordNumber,
    description: `Triggered SLA escalation (${input.actionTaken}) on ${input.recordNumber}: ${input.reason}`,
  });

  if (input.recordType === 'workOrder') {
    await appendWorkOrderActionLog(
      input.recordId,
      'Workflow Escalated',
      actor.uid,
      actorName,
      `${input.actionTaken}: ${input.reason}`,
    );
  }

  return escRef.id;
}

// ---------- Design Submission & Original-Creator Review Lifecycle ----------

export async function submitDesignForReview(
  input: {
    workOrderId: string;
    workOrderNumber: string;
    workflowInstanceId: string;
    fileUrl: string;
    fileName?: string;
    remarks: string;
  },
  actor: UserProfile,
): Promise<{ submissionId: string; versionNumber: number; reviewerUids: string[] }> {
  if (!input.fileUrl.trim()) throw new Error('Design file link or attachment URL is required.');

  const instRef = doc(db, 'workWorkflowInstances', input.workflowInstanceId);
  const instSnap = await getDoc(instRef);
  if (!instSnap.exists()) throw new Error('Workflow instance not found.');
  const inst = instSnap.data() as WorkWorkflowInstance;

  const [verSnap, prevSubsSnap, usersSnap] = await Promise.all([
    getDoc(doc(db, 'workCategoryWorkflowVersions', inst.workflowVersionId)),
    getDocs(query(collection(db, 'designSubmissions'), where('workOrderId', '==', input.workOrderId))),
    getDocs(collection(db, 'users')),
  ]);

  const ver = verSnap.exists() ? (verSnap.data() as WorkCategoryWorkflowVersion) : null;
  const usersList = usersSnap.docs.map((d) => ({ uid: d.id, ...d.data() }) as UserProfile);
  const prevSubs = prevSubsSnap.docs.map((d) => d.data() as DesignSubmission);
  const nextVersion = prevSubs.reduce((m, s) => Math.max(m, s.versionNumber ?? 0), 0) + 1;
  const revisionCycle = prevSubs.filter((s) => s.status === 'Revision Requested').length + 1;

  const orderedSteps = ver ? [...ver.steps].sort((a, b) => a.sequence - b.sequence) : [];
  const reviewStep =
    orderedSteps.find((s) => s.isDesignReviewStage) ??
    orderedSteps.find((s) => s.assignmentType === 'ORIGINAL_CREATOR');

  const resolvedReviewAssign = reviewStep
    ? resolveStageAssignment(
        { ...reviewStep, assignmentType: reviewStep.assignmentType ?? 'ORIGINAL_CREATOR' },
        { ...inst, previousStageActorUid: actor.uid },
        usersList,
      )
    : {
        userIds: inst.originCounterUserId ? [inst.originCounterUserId] : [],
        assignmentType: 'ORIGINAL_CREATOR' as StageAssignmentType,
      };

  const reviewerUids =
    resolvedReviewAssign.userIds.length > 0
      ? resolvedReviewAssign.userIds
      : inst.originCounterUserId
        ? [inst.originCounterUserId]
        : [];

  const actorName = `${actor.firstName} ${actor.lastName}`;
  const nowIso = new Date().toISOString();
  const subRef = doc(collection(db, 'designSubmissions'));

  await setDoc(subRef, {
    id: subRef.id,
    workOrderId: input.workOrderId,
    workRequestId: inst.originalWorkRequestId ?? '',
    workOrderNumber: input.workOrderNumber,
    workflowInstanceId: inst.id,
    versionNumber: nextVersion,
    revisionCycle,
    fileUrl: input.fileUrl.trim(),
    fileName: input.fileName?.trim() || '',
    remarks: input.remarks.trim(),
    submittedByUid: actor.uid,
    submittedByName: actorName,
    submittedAt: nowIso,
    status: 'Submitted',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // Mark any open designer tasks for this WO as Submitted
  const designerTasksSnap = await getDocs(
    query(
      collection(db, 'workflowTasks'),
      where('workflowInstanceId', '==', inst.id),
      where('assignedUserId', '==', actor.uid),
    ),
  );
  for (const td of designerTasksSnap.docs) {
    const tData = td.data() as WorkflowTask;
    if (tData.status === 'Pending' || tData.status === 'In Progress' || tData.status === 'Revision Requested') {
      await updateDoc(td.ref, {
        status: 'Submitted',
        completedDate: nowIso,
        actionTaken: `Submitted Design v${nextVersion}`,
        updatedAt: serverTimestamp(),
      });
    }
  }

  // Create Design Review task(s) assigned to the resolved reviewer (Original Service Counter creator)
  for (const rUid of reviewerUids) {
    const rUser = usersList.find((u) => u.uid === rUid);
    const taskRef = doc(collection(db, 'workflowTasks'));
    await setDoc(taskRef, {
      id: taskRef.id,
      workRequestId: inst.originalWorkRequestId ?? '',
      workOrderId: input.workOrderId,
      recordNumber: input.workOrderNumber,
      workflowInstanceId: inst.id,
      workflowStageId: reviewStep?.id ?? inst.currentStepId,
      workflowStageName: reviewStep?.stepName ?? 'Design Review',
      assignedUserId: rUid,
      assignedUserName: rUser ? `${rUser.firstName} ${rUser.lastName}` : inst.originCounterUserName ?? rUid,
      assignedRole: 'Design Reviewer',
      assignmentType: resolvedReviewAssign.assignmentType,
      status: 'For Review',
      assignedDate: nowIso,
      previousAssigneeUid: actor.uid,
      reassignmentHistory: [
        {
          previousPersonnelUids: [actor.uid],
          newPersonnelUids: reviewerUids,
          assignedByUid: actor.uid,
          assignedByName: actorName,
          assignmentType: 'Automatic',
          remarks: `Design v${nextVersion} submitted for review`,
          timestamp: nowIso,
        },
      ],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await setDoc(doc(collection(db, 'inAppNotifications')), {
      recipientUid: rUid,
      type: 'design_review',
      title: `Design Review Required: ${input.workOrderNumber}`,
      body: `Design Review Required: Work Order ${input.workOrderNumber} has a new design submission (v${nextVersion}) awaiting your review.`,
      targetPath: `/work-orders/${input.workOrderId}`,
      relatedId: subRef.id,
      isRead: false,
      createdAt: serverTimestamp(),
    });
  }

  const reviewIdx = reviewStep
    ? (inst.stepProgress ?? []).findIndex((sp) => sp.stepId === reviewStep.id)
    : -1;
  const updatedProgress = (inst.stepProgress ?? []).map((sp, idx) => {
    if (reviewStep && sp.stepId === reviewStep.id) {
      return {
        ...sp,
        state: 'Current' as const,
        startedAt: nowIso,
        responsiblePersonnelUids: reviewerUids,
        ...(reviewStep.responsibleTeamId ? { responsibleTeamId: reviewStep.responsibleTeamId } : {}),
      };
    }
    if (reviewIdx > 0 && idx < reviewIdx && sp.state !== 'Completed') {
      return { ...sp, state: 'Completed' as const, completedAt: sp.completedAt ?? nowIso, actorName };
    }
    return sp;
  });

  await updateDoc(instRef, {
    stepProgress: updatedProgress,
    assignedPersonnelUids: reviewerUids,
    ...(reviewStep?.responsibleTeamId ? { assignedTeamId: reviewStep.responsibleTeamId } : {}),
    ...(reviewStep ? { currentStepId: reviewStep.id, currentStepName: reviewStep.stepName } : {}),
    ...(reviewStep?.associatedStatusId ? { currentStatusId: reviewStep.associatedStatusId } : {}),
    ...(reviewStep?.associatedStatusName ? { currentStatusName: reviewStep.associatedStatusName } : {}),
    ...(reviewStep?.associatedStatusCode ? { currentStatusCode: reviewStep.associatedStatusCode } : {}),
    currentDesignVersion: nextVersion,
    designApproved: false,
    previousStageActorUid: actor.uid,
    state: 'Pending Approval',
    updatedAt: serverTimestamp(),
  });

  if (reviewStep) {
    const reviewPct = computeWorkflowProgressPercent(updatedProgress, reviewStep.id, 'Pending Approval');
    await updateDoc(doc(db, 'workOrders', input.workOrderId), {
      categoryStatusId: reviewStep.associatedStatusId,
      categoryStatusCode: reviewStep.associatedStatusCode,
      status: reviewStep.associatedStatusName,
      progressPercent: reviewPct,
      updatedAt: serverTimestamp(),
    });
    await syncPublicTrackingWorkflowProgress(input.workOrderId, reviewPct, reviewStep.associatedStatusName);
  }

  await setDoc(doc(collection(db, 'workWorkflowHistory')), {
    workflowInstanceId: inst.id,
    recordType: 'workOrder',
    recordId: input.workOrderId,
    categoryId: inst.categoryId,
    fromStepName: inst.currentStepName,
    toStepName: reviewStep?.stepName ?? 'Design Review',
    fromStatusName: inst.currentStatusName,
    toStatusName: reviewStep?.associatedStatusName ?? 'For Design Review',
    action: `DESIGN_SUBMITTED_V${nextVersion}`,
    actorUid: actor.uid,
    actorName,
    remarks: input.remarks.trim(),
    attachments: [input.fileUrl.trim()],
    timestamp: serverTimestamp(),
  });

  await recordAuditLog({
    actorUid: actor.uid,
    actorName,
    action: 'DESIGN_SUBMITTED',
    module: 'Work Orders',
    feature: 'Design Review',
    targetRecordId: input.workOrderId,
    targetDisplayName: input.workOrderNumber,
    description: `Submitted Design v${nextVersion} for ${input.workOrderNumber}; assigned review to ${reviewerUids.join(', ')}`,
  });

  await addParticipantsToWorkOrderChannel(input.workOrderId, reviewerUids);
  const taggedReviewers = reviewerUids.map((rUid) => {
    const u = usersList.find((usr) => usr.uid === rUid);
    return { uid: rUid, name: u ? `${u.firstName} ${u.lastName}` : inst.originCounterUserName ?? rUid };
  });

  await appendWorkOrderActionLog(
    input.workOrderId,
    `Design Submitted (v${nextVersion})`,
    actor.uid,
    actorName,
    `Submitted "${input.fileName?.trim() || input.fileUrl.trim()}" for review${input.remarks.trim() ? ` — ${input.remarks.trim()}` : ''}`,
    taggedReviewers,
  );

  return { submissionId: subRef.id, versionNumber: nextVersion, reviewerUids };
}

export async function reviewDesignSubmission(
  input: {
    submissionId: string;
    decision: 'Approve' | 'Request Revision' | 'Reject';
    remarks?: string;
    rejectionReason?: string;
  },
  actor: UserProfile,
): Promise<void> {
  const subRef = doc(db, 'designSubmissions', input.submissionId);
  const subSnap = await getDoc(subRef);
  if (!subSnap.exists()) throw new Error('Design submission not found.');
  const sub = subSnap.data() as DesignSubmission;

  const instRef = doc(db, 'workWorkflowInstances', sub.workflowInstanceId);
  const instSnap = await getDoc(instRef);
  if (!instSnap.exists()) throw new Error('Workflow instance not found.');
  const inst = instSnap.data() as WorkWorkflowInstance;

  const verSnap = await getDoc(doc(db, 'workCategoryWorkflowVersions', inst.workflowVersionId));
  const ver = verSnap.exists() ? (verSnap.data() as WorkCategoryWorkflowVersion) : null;
  const orderedSteps = ver ? [...ver.steps].sort((a, b) => a.sequence - b.sequence) : [];
  const reviewStep =
    orderedSteps.find((s) => s.id === inst.currentStepId) ??
    orderedSteps.find((s) => s.isDesignReviewStage);

  if (
    input.decision === 'Approve' &&
    sub.submittedByUid === actor.uid &&
    !reviewStep?.allowDesignerSelfApproval &&
    actor.roleId !== 'super_admin'
  ) {
    throw new Error('Self-approval of your own design is prohibited.');
  }
  if (input.decision === 'Request Revision' && !input.remarks?.trim()) {
    throw new Error('Revision instructions / remarks are required.');
  }
  if (input.decision === 'Reject' && !input.rejectionReason?.trim()) {
    throw new Error('Rejection reason is required.');
  }

  const actorName = `${actor.firstName} ${actor.lastName}`;
  const nowIso = new Date().toISOString();

  // Resolve reviewer's open For Review task
  const tasksSnap = await getDocs(
    query(collection(db, 'workflowTasks'), where('workflowInstanceId', '==', inst.id)),
  );
  for (const td of tasksSnap.docs) {
    const tData = td.data() as WorkflowTask;
    if (tData.status === 'For Review') {
      await updateDoc(td.ref, {
        status:
          input.decision === 'Approve'
            ? 'Approved'
            : input.decision === 'Request Revision'
              ? 'Revision Requested'
              : 'Rejected',
        completedDate: nowIso,
        actionTaken:
          input.decision === 'Approve'
            ? 'Approve Design'
            : input.decision === 'Request Revision'
              ? 'Request Revision'
              : 'Reject Design',
        remarks: input.remarks ?? input.rejectionReason ?? '',
        updatedAt: serverTimestamp(),
      });
    }
  }

  if (input.decision === 'Approve') {
    await updateDoc(subRef, {
      status: 'Approved',
      reviewedByUid: actor.uid,
      reviewedByName: actorName,
      reviewedAt: nowIso,
      reviewRemarks: input.remarks ?? '',
      updatedAt: serverTimestamp(),
    });

    const curIdx = orderedSteps.findIndex((s) => s.id === (reviewStep?.id ?? inst.currentStepId));
    const nextStep = curIdx >= 0 && curIdx + 1 < orderedSteps.length ? orderedSteps[curIdx + 1] : null;

    let nextPersonnelUids: string[] = [];
    const nextTeamId: string | undefined = nextStep?.responsibleTeamId;
    let nextAssignType: StageAssignmentType = nextStep?.assignmentType ?? 'DEPARTMENT_BASED';
    const usersSnap = await getDocs(collection(db, 'users'));
    const usersList = usersSnap.docs.map((d) => ({ uid: d.id, ...d.data() }) as UserProfile);

    if (nextStep) {
      if (nextStep.assignmentType === 'DEPARTMENT_BASED' && nextStep.responsiblePersonnelUids.length === 0) {
        const workloadCounts = await computeWeightedWorkloadByUser();
        const deptPick = resolveDepartmentStatusAssignment(
          {
            departmentId: nextStep.assignedDepartmentId,
            teamId: nextStep.responsibleTeamId,
            assignmentMethod: 'RANDOM_AUTOMATIC',
          },
          inst,
          usersList,
          Math.random,
          workloadCounts,
        );
        nextPersonnelUids = deptPick.userIds;
      } else {
        const resolved = resolveStageAssignment(nextStep, inst, usersList);
        nextAssignType = resolved.assignmentType;
        nextPersonnelUids =
          resolved.userIds.length > 0 ? resolved.userIds : nextStep.responsiblePersonnelUids;
      }
    }

    const updatedStepProgress = (inst.stepProgress ?? []).map((sp) => {
      if (sp.stepId === (reviewStep?.id ?? inst.currentStepId)) {
        return { ...sp, state: 'Completed' as const, completedAt: nowIso, actorName };
      }
      if (nextStep && sp.stepId === nextStep.id) {
        return {
          ...sp,
          state: 'Current' as const,
          startedAt: nowIso,
          responsiblePersonnelUids: nextPersonnelUids,
          ...(nextTeamId ? { responsibleTeamId: nextTeamId } : {}),
        };
      }
      return sp;
    });

    await updateDoc(instRef, {
      designApproved: true,
      previousStageActorUid: actor.uid,
      stepProgress: updatedStepProgress,
      ...(nextStep
        ? {
            currentStepId: nextStep.id,
            currentStepName: nextStep.stepName,
            currentStatusId: nextStep.associatedStatusId,
            currentStatusName: nextStep.associatedStatusName,
            currentStatusCode: nextStep.associatedStatusCode,
            assignedPersonnelUids: nextPersonnelUids,
            ...(nextTeamId ? { assignedTeamId: nextTeamId } : {}),
            state: nextStep.approvalRequired ? 'Pending Approval' : 'Active',
          }
        : { state: 'Active' }),
      updatedAt: serverTimestamp(),
    });

    if (nextStep) {
      const nextState = nextStep.approvalRequired ? 'Pending Approval' : 'Active';
      const approvedPct = computeWorkflowProgressPercent(updatedStepProgress, nextStep.id, nextState);
      await updateDoc(doc(db, 'workOrders', sub.workOrderId), {
        categoryStatusId: nextStep.associatedStatusId,
        categoryStatusCode: nextStep.associatedStatusCode,
        status: nextStep.associatedStatusName,
        progressPercent: approvedPct,
        updatedAt: serverTimestamp(),
      });
      await syncPublicTrackingWorkflowProgress(sub.workOrderId, approvedPct, nextStep.associatedStatusName);

      await addParticipantsToWorkOrderChannel(sub.workOrderId, nextPersonnelUids);
      for (const uid of nextPersonnelUids) {
        const targetUser = usersList.find((u) => u.uid === uid);
        const taskRef = doc(collection(db, 'workflowTasks'));
        await setDoc(taskRef, {
          id: taskRef.id,
          workRequestId: sub.workRequestId ?? '',
          workOrderId: sub.workOrderId,
          recordNumber: sub.workOrderNumber,
          workflowInstanceId: inst.id,
          workflowStageId: nextStep.id,
          workflowStageName: nextStep.stepName,
          assignedUserId: uid,
          assignedUserName: targetUser ? `${targetUser.firstName} ${targetUser.lastName}` : uid,
          assignedRole: nextStep.responsibility ?? '',
          assignmentType: nextAssignType,
          status: 'Pending',
          assignedDate: nowIso,
          previousAssigneeUid: actor.uid,
          reassignmentHistory: [],
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        await setDoc(doc(collection(db, 'inAppNotifications')), {
          recipientUid: uid,
          type: 'task_assigned',
          title: `Work Order Assigned: ${sub.workOrderNumber}`,
          body: `Design approved by ${actorName}. ${sub.workOrderNumber} is now in "${nextStep.stepName}" and assigned to you.`,
          targetPath: `/work-orders/${sub.workOrderId}`,
          relatedId: sub.workOrderId,
          isRead: false,
          createdAt: serverTimestamp(),
        });
      }
    }

    await setDoc(doc(collection(db, 'inAppNotifications')), {
      recipientUid: sub.submittedByUid,
      type: 'design_approved',
      title: `Design Approved: ${sub.workOrderNumber}`,
      body: `Design v${sub.versionNumber} for ${sub.workOrderNumber} was approved by ${actorName}.${nextStep ? ` Proceeding to ${nextStep.stepName}.` : ''}`,
      targetPath: `/work-orders/${sub.workOrderId}`,
      relatedId: sub.id,
      isRead: false,
      createdAt: serverTimestamp(),
    });

    await setDoc(doc(collection(db, 'workWorkflowHistory')), {
      workflowInstanceId: inst.id,
      recordType: 'workOrder',
      recordId: sub.workOrderId,
      categoryId: inst.categoryId,
      fromStepName: reviewStep?.stepName ?? 'Design Review',
      toStepName: nextStep?.stepName ?? 'Design Approved',
      toStatusName: nextStep?.associatedStatusName ?? 'Approved',
      action: `DESIGN_APPROVED_V${sub.versionNumber}`,
      actorUid: actor.uid,
      actorName,
      remarks: input.remarks ?? '',
      timestamp: serverTimestamp(),
    });

    await recordAuditLog({
      actorUid: actor.uid,
      actorName,
      action: 'DESIGN_APPROVED',
      module: 'Work Orders',
      feature: 'Design Review',
      targetRecordId: sub.workOrderId,
      targetDisplayName: sub.workOrderNumber,
      description: `Approved Design v${sub.versionNumber} for ${sub.workOrderNumber}`,
    });

    const nextApprovedTagged = nextPersonnelUids.map((uid) => {
      const u = usersList.find((usr) => usr.uid === uid);
      return { uid, name: u ? `${u.firstName} ${u.lastName}` : uid };
    });

    await appendWorkOrderActionLog(
      sub.workOrderId,
      `Design Approved (v${sub.versionNumber})`,
      actor.uid,
      actorName,
      `Approved Design v${sub.versionNumber}${nextStep ? `; moved to "${nextStep.stepName}" (${nextStep.associatedStatusName})` : ''}${input.remarks ? ` — ${input.remarks}` : ''}`,
      nextApprovedTagged,
    );
    return;
  }

  if (input.decision === 'Request Revision') {
    await updateDoc(subRef, {
      status: 'Revision Requested',
      reviewedByUid: actor.uid,
      reviewedByName: actorName,
      reviewedAt: nowIso,
      reviewRemarks: input.remarks ?? '',
      updatedAt: serverTimestamp(),
    });

    const designStep = orderedSteps.find((s) => s.isDesignStage) ?? orderedSteps[0];
    const revStepProgress = (inst.stepProgress ?? []).map((sp) => {
      if (designStep && sp.stepId === designStep.id) {
        return { ...sp, state: 'Current' as const, responsiblePersonnelUids: [sub.submittedByUid] };
      }
      if (reviewStep && sp.stepId === reviewStep.id) {
        return { ...sp, state: 'Pending' as const };
      }
      return sp;
    });
    await updateDoc(instRef, {
      designApproved: false,
      stepProgress: revStepProgress,
      assignedPersonnelUids: [sub.submittedByUid],
      ...(designStep?.responsibleTeamId ? { assignedTeamId: designStep.responsibleTeamId } : {}),
      ...(designStep
        ? {
            currentStepId: designStep.id,
            currentStepName: designStep.stepName,
            currentStatusId: designStep.associatedStatusId,
            currentStatusName: designStep.associatedStatusName,
            currentStatusCode: designStep.associatedStatusCode,
          }
        : {}),
      state: 'Active',
      updatedAt: serverTimestamp(),
    });
    if (designStep) {
      const revPct = computeWorkflowProgressPercent(revStepProgress, designStep.id, 'Active');
      await updateDoc(doc(db, 'workOrders', sub.workOrderId), {
        categoryStatusId: designStep.associatedStatusId,
        categoryStatusCode: designStep.associatedStatusCode,
        status: designStep.associatedStatusName,
        progressPercent: revPct,
        updatedAt: serverTimestamp(),
      });
      await syncPublicTrackingWorkflowProgress(sub.workOrderId, revPct, designStep.associatedStatusName);
    }

    // Return task to the designer
    const revTaskRef = doc(collection(db, 'workflowTasks'));
    await setDoc(revTaskRef, {
      id: revTaskRef.id,
      workRequestId: sub.workRequestId ?? '',
      workOrderId: sub.workOrderId,
      recordNumber: sub.workOrderNumber,
      workflowInstanceId: inst.id,
      workflowStageId: designStep?.id ?? inst.currentStepId,
      workflowStageName: designStep?.stepName ?? 'Design Revision',
      assignedUserId: sub.submittedByUid,
      assignedUserName: sub.submittedByName,
      assignedRole: 'Designer',
      assignmentType: 'PREVIOUS_STAGE_ACTOR',
      status: 'Revision Requested',
      assignedDate: nowIso,
      remarks: input.remarks ?? '',
      previousAssigneeUid: actor.uid,
      reassignmentHistory: [
        {
          previousPersonnelUids: [actor.uid],
          newPersonnelUids: [sub.submittedByUid],
          assignedByUid: actor.uid,
          assignedByName: actorName,
          assignmentType: 'Automatic',
          remarks: input.remarks ?? '',
          timestamp: nowIso,
        },
      ],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await addParticipantsToWorkOrderChannel(sub.workOrderId, [sub.submittedByUid]);

    await setDoc(doc(collection(db, 'inAppNotifications')), {
      recipientUid: sub.submittedByUid,
      type: 'design_revision',
      title: `Design Revision Requested: ${sub.workOrderNumber}`,
      body: `${actorName} requested a revision on Design v${sub.versionNumber}: ${input.remarks}`,
      targetPath: `/work-orders/${sub.workOrderId}`,
      relatedId: sub.id,
      isRead: false,
      createdAt: serverTimestamp(),
    });

    await setDoc(doc(collection(db, 'workWorkflowHistory')), {
      workflowInstanceId: inst.id,
      recordType: 'workOrder',
      recordId: sub.workOrderId,
      categoryId: inst.categoryId,
      fromStepName: reviewStep?.stepName ?? 'Design Review',
      toStepName: designStep?.stepName ?? 'Design Revision',
      toStatusName: 'Revision Requested',
      action: `DESIGN_REVISION_V${sub.versionNumber}`,
      actorUid: actor.uid,
      actorName,
      remarks: input.remarks ?? '',
      timestamp: serverTimestamp(),
    });

    await recordAuditLog({
      actorUid: actor.uid,
      actorName,
      action: 'DESIGN_REVISION_REQUESTED',
      module: 'Work Orders',
      feature: 'Design Review',
      targetRecordId: sub.workOrderId,
      targetDisplayName: sub.workOrderNumber,
      description: `Requested revision on Design v${sub.versionNumber} for ${sub.workOrderNumber}`,
    });

    await appendWorkOrderActionLog(
      sub.workOrderId,
      `Revision Requested (v${sub.versionNumber})`,
      actor.uid,
      actorName,
      `Returned Design v${sub.versionNumber} to ${sub.submittedByName}${input.remarks ? ` — ${input.remarks}` : ''}`,
      [{ uid: sub.submittedByUid, name: sub.submittedByName }],
    );
    return;
  }

  // Reject Design
  await updateDoc(subRef, {
    status: 'Rejected',
    reviewedByUid: actor.uid,
    reviewedByName: actorName,
    reviewedAt: nowIso,
    rejectionReason: input.rejectionReason ?? '',
    updatedAt: serverTimestamp(),
  });

  const nextInstanceState = reviewStep?.rejectionBehavior === 'CANCEL_WO' ? 'Cancelled' : 'Rejected';
  await updateDoc(instRef, {
    designApproved: false,
    state: nextInstanceState,
    updatedAt: serverTimestamp(),
  });

  if (reviewStep?.rejectionBehavior === 'CANCEL_WO') {
    await updateDoc(doc(db, 'workOrders', sub.workOrderId), {
      status: 'Cancelled',
      updatedAt: serverTimestamp(),
    });
  }

  await setDoc(doc(collection(db, 'inAppNotifications')), {
    recipientUid: sub.submittedByUid,
    type: 'design_rejected',
    title: `Design Rejected: ${sub.workOrderNumber}`,
    body: `${actorName} rejected Design v${sub.versionNumber}: ${input.rejectionReason}`,
    targetPath: `/work-orders/${sub.workOrderId}`,
    relatedId: sub.id,
    isRead: false,
    createdAt: serverTimestamp(),
  });

  await setDoc(doc(collection(db, 'workWorkflowHistory')), {
    workflowInstanceId: inst.id,
    recordType: 'workOrder',
    recordId: sub.workOrderId,
    categoryId: inst.categoryId,
    fromStepName: reviewStep?.stepName ?? 'Design Review',
    toStepName: 'Design Rejected',
    toStatusName: nextInstanceState,
    action: `DESIGN_REJECTED_V${sub.versionNumber}`,
    actorUid: actor.uid,
    actorName,
    remarks: input.rejectionReason ?? '',
    timestamp: serverTimestamp(),
  });

  await recordAuditLog({
    actorUid: actor.uid,
    actorName,
    action: 'DESIGN_REJECTED',
    module: 'Work Orders',
    feature: 'Design Review',
    targetRecordId: sub.workOrderId,
    targetDisplayName: sub.workOrderNumber,
    description: `Rejected Design v${sub.versionNumber} for ${sub.workOrderNumber}: ${input.rejectionReason}`,
  });
}
