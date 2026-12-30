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
import { UserProfile } from '@/types/auth';
import {
  ApprovalStage,
  CategoryApprovalLevel,
  CategoryApprovalRule,
  EscalationActionType,
  ReassignmentHistoryEntry,
  WorkAssignment,
  WorkCategoryApprovalVersion,
  WorkCategoryStatus,
  WorkCategoryWorkflowVersion,
  WorkflowAssignmentRule,
  WorkflowConditionGroup,
  WorkflowConditionRule,
  WorkflowStep,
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

export async function resolveDynamicAssignment(
  category: WorkRequestCategory,
  step: WorkflowStep | undefined,
  ctx: WorkflowEvaluationContext,
): Promise<{ personnelUids: string[]; teamId?: string; departmentId?: string }> {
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

  return assignmentId;
}

// ---------- Workflow Runtime Initialization & Transitions ----------

export async function initializeWorkflowInstance(
  input: {
    recordType: 'workRequest' | 'workOrder';
    recordId: string;
    recordNumber: string;
    categoryId: string;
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

  const stepProgress: WorkWorkflowStepProgress[] = orderedSteps.map((st, idx) => ({
    stepId: st.id,
    stepName: st.stepName,
    statusName: st.associatedStatusName,
    statusCode: st.associatedStatusCode,
    state: idx === 0 ? 'Current' : 'Pending',
    responsiblePersonnelUids: idx === 0 ? resolvedAssign.personnelUids : st.responsiblePersonnelUids,
    responsibleTeamId: idx === 0 ? resolvedAssign.teamId : st.responsibleTeamId,
    ...(idx === 0 ? { startedAt: nowIso } : {}),
  }));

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

  const targetCol = input.recordType === 'workRequest' ? 'workRequests' : 'workOrders';
  await updateDoc(doc(db, targetCol, input.recordId), {
    workflowInstanceId: instRef.id,
    workflowVersionId: ver.id,
    workflowVersionNumber: ver.version,
    categoryStatusId: firstStep.associatedStatusId,
    categoryStatusCode: firstStep.associatedStatusCode,
    ...(resolvedAssign.personnelUids.length > 0 && input.recordType === 'workRequest'
      ? { assignedPersonnelUids: resolvedAssign.personnelUids }
      : {}),
    updatedAt: serverTimestamp(),
  });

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

  return { ...instancePayload, createdAt: nowIso, updatedAt: nowIso };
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

  const statuses = await getCategoryStatuses(inst.categoryId);
  const targetStatus = statuses.find((s) => s.id === targetStep.associatedStatusId);

  validateStatusTransitionGate(targetStatus, currentStep, {
    remarks: input.remarks,
    attachments: input.attachments,
    checklistCompleted: input.checklistCompleted,
    approvalGranted: input.approvalGranted,
  });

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
        startedAt: nowIso,
      };
    }
    return sp;
  });

  const nextState: WorkWorkflowInstance['state'] = targetStatus?.isCancelled
    ? 'Cancelled'
    : targetStatus?.isFinal
      ? 'Completed'
      : targetStep.approvalRequired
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
      state: nextState,
      ...(targetStep.responsiblePersonnelUids.length > 0
        ? { assignedPersonnelUids: targetStep.responsiblePersonnelUids }
        : {}),
      ...(targetStep.responsibleTeamId ? { assignedTeamId: targetStep.responsibleTeamId } : {}),
      updatedAt: serverTimestamp(),
    });

    const targetCol = inst.recordType === 'workRequest' ? 'workRequests' : 'workOrders';
    tx.update(doc(db, targetCol, inst.recordId), {
      categoryStatusId: targetStep.associatedStatusId,
      categoryStatusCode: targetStep.associatedStatusCode,
      ...(inst.recordType === 'workOrder' ? { status: targetStep.associatedStatusName } : {}),
      updatedAt: serverTimestamp(),
    });
  });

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

  return escRef.id;
}
