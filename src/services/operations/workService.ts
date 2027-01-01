import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, storage } from '@/services/firebase/config';
import { deleteObject, listAll, ref as storageRef } from 'firebase/storage';
import { UserProfile } from '@/types/auth';
import { PaymentMethod, PriorityLevel, ServiceRequestItem, WorkOrderStatus } from '@/types/work';
import { generateRandomToken, generateSequenceNumber, recordAuditLog, sha256Hex } from './auditService';
import { computeWorkflowProgressPercent, initializeWorkflowInstance } from './workflowEngineService';
import { closeWorkOrderChannel, ensureWorkOrderChannel } from './workOrderChannelService';

function maskName(name: string): string {
  return name
    .split(' ')
    .map((part) => (part.length <= 1 ? part : `${part[0]}${'*'.repeat(Math.min(4, part.length - 1))}`))
    .join(' ');
}

export async function submitWorkRequest(
  input: {
    title: string;
    description: string;
    categoryId: string;
    priority: PriorityLevel;
    dueDate?: string;
    estimatedCost?: number;
    dynamicData: Record<string, unknown>;
    serviceItems?: {
      id: string;
      categoryId: string;
      title: string;
      description: string;
      estimatedCost?: number;
      quantity?: number;
      assetId?: string;
      assetNameSnapshot?: string;
      dynamicData: Record<string, unknown>;
    }[];
    location?: { building?: string; floor?: string; room?: string; notes?: string };
    assetId?: string;
    assetNameSnapshot?: string;
  },
  actor: UserProfile,
) {
  const catSnap = await getDoc(doc(db, 'workRequestCategories', input.categoryId));
  if (!catSnap.exists() || !catSnap.data()?.isActive) {
    throw new Error('Selected category is invalid or inactive.');
  }
  const catData = catSnap.data()!;

  const resolvedItems: ServiceRequestItem[] = [];
  if (input.serviceItems && input.serviceItems.length > 0) {
    for (const item of input.serviceItems) {
      const cSnap = await getDoc(doc(db, 'workRequestCategories', item.categoryId));
      const cName = cSnap.exists() ? (cSnap.data()?.name as string) : catData.name;
      resolvedItems.push({
        id: item.id,
        categoryId: item.categoryId,
        categoryName: cName,
        title: item.title.trim(),
        description: item.description.trim(),
        estimatedCost: Number(item.estimatedCost ?? 0),
        quantity: Math.max(1, Number(item.quantity ?? 1)),
        ...(item.assetId ? { assetId: item.assetId } : {}),
        ...(item.assetNameSnapshot ? { assetNameSnapshot: item.assetNameSnapshot } : {}),
        dynamicData: item.dynamicData ?? {},
      });
    }
  } else {
    resolvedItems.push({
      id: crypto.randomUUID(),
      categoryId: input.categoryId,
      categoryName: catData.name,
      title: input.title.trim(),
      description: input.description.trim(),
      estimatedCost: Number(input.estimatedCost ?? 0),
      dynamicData: input.dynamicData ?? {},
    });
  }

  const totalEstCost =
    resolvedItems.length > 1
      ? resolvedItems.reduce(
          (sum, it) => sum + Number(it.estimatedCost ?? 0) * Math.max(1, Number(it.quantity ?? 1)),
          0,
        )
      : Number(
          input.estimatedCost ??
            Number(resolvedItems[0]?.estimatedCost ?? 0) * Math.max(1, Number(resolvedItems[0]?.quantity ?? 1)),
        );

  const requestNumber = await generateSequenceNumber('workRequest', 'WR', true);
  const rawToken = generateRandomToken(24);
  const tokenHash = await sha256Hex(rawToken);
  const reqRef = doc(collection(db, 'workRequests'));
  const actorName = `${actor.firstName} ${actor.lastName}`;
  const nowIso = new Date().toISOString();

  const batch = writeBatch(db);
  batch.set(reqRef, {
    id: reqRef.id,
    requestNumber,
    title: resolvedItems[0].title || input.title.trim(),
    description: resolvedItems[0].description || input.description.trim(),
    categoryId: resolvedItems[0].categoryId || input.categoryId,
    categoryName: resolvedItems[0].categoryName || catData.name,
    priority: input.priority,
    status: 'Submitted',
    source: 'Internal',
    requesterUid: actor.uid,
    requesterName: actorName,
    requesterEmail: actor.email,
    departmentId: actor.departmentId ?? '',
    teamId: actor.teamId ?? '',
    assignedDepartmentId: catData.defaultDepartmentId ?? '',
    assetId: resolvedItems[0]?.assetId ?? input.assetId ?? '',
    assetNameSnapshot: resolvedItems[0]?.assetNameSnapshot ?? input.assetNameSnapshot ?? '',
    location: input.location ?? {},
    dueDate: input.dueDate ?? '',
    estimatedCost: totalEstCost,
    dynamicData: resolvedItems[0].dynamicData ?? input.dynamicData,
    serviceItems: resolvedItems,
    linkedWorkOrders: [],
    approvalStatus: 'Pending',
    amountPaid: 0,
    balanceDue: totalEstCost,
    paymentStatus: 'Unpaid',
    originCounterUserId: actor.uid,
    originCounterUserName: actorName,
    originalWorkRequestId: reqRef.id,
    publicTrackingTokenHash: tokenHash,
    revisionNumber: 1,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdBy: actor.uid,
  });

  // Public projection stored in publicTrackingTokens (no private data exposed)
  batch.set(doc(db, 'publicTrackingTokens', tokenHash), {
    workRequestId: reqRef.id,
    requestNumber,
    maskedCustomerName: maskName(actorName),
    serviceRequested: catData.name,
    title: resolvedItems[0].title || input.title.trim(),
    submissionDate: nowIso,
    currentStatus: 'Submitted',
    paymentStatus: 'Unpaid',
    approvalStatus: 'Pending',
    workOrderNumber: null,
    workOrderStatus: null,
    estimatedCompletion: input.dueDate || null,
    serviceItems: resolvedItems.map((it) => ({
      id: it.id,
      title: it.title,
      categoryName: it.categoryName,
      status: 'Submitted',
      workOrderNumber: null,
    })),
    timeline: [{ status: 'Submitted', publicNote: 'Request received', timestamp: nowIso }],
    revoked: false,
    expiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
    createdAt: serverTimestamp(),
  });

  batch.set(doc(collection(db, 'workRequestHistory')), {
    workRequestId: reqRef.id,
    revisionNumber: 1,
    action: 'Submitted',
    actorUid: actor.uid,
    actorName,
    timestamp: serverTimestamp(),
  });

  await batch.commit();

  await recordAuditLog({
    actorUid: actor.uid,
    actorName,
    action: 'CREATE',
    module: 'Work Requests',
    feature: 'Requests',
    targetRecordId: reqRef.id,
    targetDisplayName: requestNumber,
    description: `Created Work Request ${requestNumber}: ${input.title}`,
  });

  // Automatically evaluate Work Category approval policy
  await evaluateApprovalForWorkRequest(reqRef.id, actor).catch((err) => {
    console.error('Approval evaluation failed for Work Request:', reqRef.id, err);
  });

  return { id: reqRef.id, requestNumber, publicTrackingToken: rawToken };
}

export async function transitionWorkRequestStatus(
  input: {
    workRequestId: string;
    newStatus: string;
    internalRemarks?: string;
    publicNote?: string;
  },
  actor: UserProfile,
) {
  const reqRef = doc(db, 'workRequests', input.workRequestId);
  const snap = await getDoc(reqRef);
  if (!snap.exists()) throw new Error('Work Request not found.');
  const current = snap.data()!;

  const updates: Record<string, unknown> = {
    status: input.newStatus,
    updatedAt: serverTimestamp(),
  };
  if (input.internalRemarks !== undefined) updates.internalRemarks = input.internalRemarks;
  if (input.newStatus === 'Approved') updates.approvalStatus = 'Approved';
  if (input.newStatus === 'Rejected') updates.approvalStatus = 'Rejected';

  await updateDoc(reqRef, updates);

  await setDoc(doc(collection(db, 'workRequestHistory')), {
    workRequestId: input.workRequestId,
    revisionNumber: current.revisionNumber ?? 1,
    action: input.newStatus,
    actorUid: actor.uid,
    actorName: `${actor.firstName} ${actor.lastName}`,
    publicNote: input.publicNote ?? '',
    timestamp: serverTimestamp(),
  });

  if (current.publicTrackingTokenHash) {
    const pubRef = doc(db, 'publicTrackingTokens', current.publicTrackingTokenHash);
    const pubSnap = await getDoc(pubRef);
    if (pubSnap.exists()) {
      const prevTimeline = (pubSnap.data()?.timeline ?? []) as unknown[];
      const prevItems = (pubSnap.data()?.serviceItems ?? []) as { id: string; status: string; workOrderNumber?: string | null }[];
      await updateDoc(pubRef, {
        currentStatus: input.newStatus,
        serviceItems: prevItems.map((it) => (it.workOrderNumber ? it : { ...it, status: input.newStatus })),
        timeline: [
          ...prevTimeline,
          {
            status: input.newStatus,
            publicNote: input.publicNote ?? '',
            timestamp: new Date().toISOString(),
          },
        ],
      });
    }
  }

  await recordAuditLog({
    actorUid: actor.uid,
    actorName: `${actor.firstName} ${actor.lastName}`,
    action: 'STATUS_CHANGE',
    module: 'Work Requests',
    feature: 'Requests',
    targetRecordId: input.workRequestId,
    targetDisplayName: current.requestNumber,
    description: `Transitioned ${current.requestNumber} from ${current.status} to ${input.newStatus}`,
  });
}

export async function resubmitWorkRequest(
  input: {
    workRequestId: string;
    title?: string;
    description?: string;
    clarificationNotes?: string;
    attachmentLink?: string;
  },
  actor: UserProfile,
): Promise<void> {
  const wrRef = doc(db, 'workRequests', input.workRequestId);
  const wrSnap = await getDoc(wrRef);
  if (!wrSnap.exists()) throw new Error('Work Request not found.');
  const wr = wrSnap.data()!;

  const creatorUid = (wr.originCounterUserId as string) || (wr.createdBy as string);
  if (creatorUid !== actor.uid && actor.roleId !== 'super_admin') {
    throw new Error('Only the original request creator or an administrator can resubmit this Work Request.');
  }

  const nextRevision = Number(wr.revisionNumber ?? 1) + 1;
  const actorName = `${actor.firstName} ${actor.lastName}`;
  const nowIso = new Date().toISOString();

  await updateDoc(wrRef, {
    ...(input.title?.trim() ? { title: input.title.trim() } : {}),
    ...(input.description?.trim() ? { description: input.description.trim() } : {}),
    ...(input.clarificationNotes?.trim() ? { clarificationNotes: input.clarificationNotes.trim() } : {}),
    ...(input.attachmentLink?.trim() ? { attachmentLink: input.attachmentLink.trim() } : {}),
    status: 'Resubmitted',
    approvalStatus: 'Pending',
    returnedToCreator: false,
    revisionNumber: nextRevision,
    resubmittedAt: nowIso,
    updatedAt: serverTimestamp(),
  });

  await setDoc(doc(collection(db, 'workRequestHistory')), {
    workRequestId: wr.id,
    revisionNumber: nextRevision,
    action: 'Resubmitted',
    actorUid: actor.uid,
    actorName,
    publicNote: input.clarificationNotes?.trim() || 'Work Request updated and resubmitted for approval.',
    timestamp: serverTimestamp(),
  });

  await recordAuditLog({
    actorUid: actor.uid,
    actorName,
    action: 'RESUBMIT_WORK_REQUEST',
    module: 'Work Requests',
    feature: 'Requests',
    targetRecordId: wr.id,
    targetDisplayName: wr.requestNumber,
    description: `Resubmitted Work Request ${wr.requestNumber} (Revision #${nextRevision})`,
  });

  await evaluateApprovalForWorkRequest(wr.id, actor);
}

export async function evaluateApprovalForWorkRequest(workRequestId: string, actor: UserProfile) {
  const wrRef = doc(db, 'workRequests', workRequestId);
  const wrSnap = await getDoc(wrRef);
  if (!wrSnap.exists()) throw new Error('Work Request not found.');
  const wr = wrSnap.data()!;

  const rulesSnap = await getDocs(query(collection(db, 'approvalRules'), where('isActive', '==', true)));
  const activeRules: Record<string, unknown>[] = rulesSnap.docs.map((d) => ({
    id: d.id,
    ...(d.data() as Record<string, unknown>),
  }));

  const findRuleForCategory = (catId?: string) => {
    if (!catId) return null;
    return (
      activeRules.find((rule) => {
        const ruleCatIds = (rule.categoryIds ?? []) as string[];
        return ruleCatIds.includes(catId);
      }) ?? null
    );
  };

  const items = (wr.serviceItems ?? []) as ServiceRequestItem[];
  const nowIso = new Date().toISOString();

  // Evaluate per-item policies when serviceItems exist
  if (items.length > 0) {
    const autoItems: { item: ServiceRequestItem; rule: Record<string, unknown> }[] = [];
    const manualGroups = new Map<
      string,
      { rule: Record<string, unknown> | null; items: ServiceRequestItem[] }
    >();

    for (const it of items) {
      const rule = findRuleForCategory(it.categoryId || (wr.categoryId as string));
      if (rule && rule.method === 'SYSTEM') {
        autoItems.push({ item: it, rule });
      } else {
        const groupKey = rule ? String(rule.id) : '__default_manual__';
        if (!manualGroups.has(groupKey)) {
          manualGroups.set(groupKey, { rule, items: [] });
        }
        manualGroups.get(groupKey)!.items.push(it);
      }
    }

    const autoIdSet = new Set(autoItems.map((x) => x.item.id));
    const updatedItems: ServiceRequestItem[] = items.map((it) =>
      autoIdSet.has(it.id)
        ? { ...it, approvalStatus: 'Approved', approvalTag: 'System Auto-Approval' }
        : { ...it, approvalStatus: 'Pending' },
    );

    const hasAuto = autoItems.length > 0;
    const hasManual = manualGroups.size > 0;

    let firstInstId: string | null = null;

    if (hasAuto) {
      const sysInstRef = doc(collection(db, 'approvalInstances'));
      firstInstId = sysInstRef.id;
      await setDoc(sysInstRef, {
        id: sysInstRef.id,
        workRequestId,
        requestNumber: wr.requestNumber,
        requestTitle: wr.title,
        matchedRuleId: autoItems[0].rule.id,
        ruleVersion: autoItems[0].rule.version ?? 1,
        method: 'SYSTEM',
        approvalTag: 'System Auto-Approval',
        serviceItemIds: autoItems.map((x) => x.item.id),
        status: 'Approved',
        actions: [
          {
            actorUid: 'system',
            actorName: 'System Auto-Approval',
            decision: 'Approve',
            comment: `System Auto-Approval (${autoItems.length} item(s))`,
            timestamp: nowIso,
          },
        ],
        resolvedAt: serverTimestamp(),
        createdAt: serverTimestamp(),
      });
    }

    for (const [, group] of manualGroups.entries()) {
      const instRef = doc(collection(db, 'approvalInstances'));
      if (!firstInstId) firstInstId = instRef.id;
      const matchedRule = group.rule;
      const approverUids: string[] = [];
      const method = (matchedRule?.method as string) ?? 'SEQUENTIAL';

      if (Array.isArray(matchedRule?.approverUids) && matchedRule.approverUids.length > 0) {
        approverUids.push(...(matchedRule.approverUids as string[]));
      } else if (method === 'HIERARCHY' && wr.requesterUid) {
        const reqUserSnap = await getDoc(doc(db, 'users', wr.requesterUid));
        const mgrUid = reqUserSnap.data()?.reportsToUid as string | undefined;
        if (mgrUid && mgrUid !== wr.requesterUid) {
          approverUids.push(mgrUid);
        }
      }

      await setDoc(instRef, {
        id: instRef.id,
        workRequestId,
        requestNumber: wr.requestNumber,
        requestTitle:
          group.items.length < items.length
            ? `${wr.title} (${group.items.map((g) => g.title).join(', ')})`
            : wr.title,
        matchedRuleId: matchedRule?.id ?? null,
        ruleVersion: matchedRule?.version ?? 1,
        method,
        serviceItemIds: group.items.map((g) => g.id),
        approverUids,
        currentStepIndex: 0,
        approvedByUids: [],
        autoCreateWorkOrder: matchedRule?.autoCreateWorkOrder ?? true,
        status: 'Pending',
        actions: [],
        createdAt: serverTimestamp(),
      });

      const initialNotifyUids =
        method === 'SEQUENTIAL' && approverUids.length > 0 ? [approverUids[0]] : approverUids;
      for (const targetUid of initialNotifyUids) {
        await setDoc(doc(collection(db, 'inAppNotifications')), {
          recipientUid: targetUid,
          type: 'approval',
          title: `Approval Assigned: ${wr.requestNumber}`,
          body: `${wr.title} requires your approval (Step 1 of ${Math.max(1, approverUids.length)}).`,
          targetPath: `/work-requests/${workRequestId}`,
          relatedId: instRef.id,
          isRead: false,
          createdAt: serverTimestamp(),
        });
      }
    }

    if (hasAuto && hasManual) {
      await updateDoc(wrRef, {
        status: 'Partially Approved',
        approvalStatus: 'Partially Approved',
        approvalTag: 'Partially Auto-Approved',
        approvalInstanceId: firstInstId,
        serviceItems: updatedItems,
        updatedAt: serverTimestamp(),
      });
      await setDoc(doc(collection(db, 'workRequestHistory')), {
        workRequestId: wr.id,
        revisionNumber: wr.revisionNumber ?? 1,
        action: 'Partially Approved',
        actorUid: actor.uid,
        actorName: 'System Approval Engine',
        publicNote: `${autoItems.length} item(s) System Auto-Approved; ${items.length - autoItems.length} item(s) pending approver action.`,
        timestamp: serverTimestamp(),
      });
      await recordAuditLog({
        actorUid: actor.uid,
        actorName: 'System Approval Engine',
        action: 'PARTIAL_AUTO_APPROVE',
        module: 'Approvals',
        feature: 'Rules',
        targetRecordId: workRequestId,
        targetDisplayName: wr.requestNumber,
        description: `Partially approved ${wr.requestNumber} (${autoItems.length} auto-approved, ${items.length - autoItems.length} pending manual approval)`,
      });

      for (const { item: it } of autoItems) {
        if (!it.linkedWorkOrderId) {
          await createWorkOrder(
            {
              source: 'Converted',
              linkedWorkRequestId: wr.id,
              serviceItemId: it.id,
              title: it.title,
              description: it.description,
              categoryId: it.categoryId,
              assetId: it.assetId,
              assetNameSnapshot: it.assetNameSnapshot,
              quantity: it.quantity,
              targetCompletionDate: (wr.dueDate as string | undefined) || undefined,
              priority: wr.priority,
              dynamicData: it.dynamicData ?? {},
            },
            actor,
          );
        }
      }
      return { outcome: 'PARTIALLY_APPROVED' };
    }

    if (hasAuto && !hasManual) {
      await updateDoc(wrRef, {
        status: 'Approved',
        approvalStatus: 'Approved',
        approvalTag: 'System Auto-Approval',
        approvalInstanceId: firstInstId,
        serviceItems: updatedItems,
        updatedAt: serverTimestamp(),
      });
      await setDoc(doc(collection(db, 'workRequestHistory')), {
        workRequestId: wr.id,
        revisionNumber: wr.revisionNumber ?? 1,
        action: 'System Auto-Approval',
        actorUid: actor.uid,
        actorName: 'System Auto-Approval',
        publicNote: `Automatically approved and tagged as System Auto-Approval`,
        timestamp: serverTimestamp(),
      });
      await recordAuditLog({
        actorUid: actor.uid,
        actorName: 'System Auto-Approval',
        action: 'AUTO_APPROVE',
        module: 'Approvals',
        feature: 'Rules',
        targetRecordId: workRequestId,
        targetDisplayName: wr.requestNumber,
        description: `System Auto-Approval on ${wr.requestNumber}`,
      });
      for (const { item: it } of autoItems) {
        if (!it.linkedWorkOrderId) {
          await createWorkOrder(
            {
              source: 'Converted',
              linkedWorkRequestId: wr.id,
              serviceItemId: it.id,
              title: it.title,
              description: it.description,
              categoryId: it.categoryId,
              assetId: it.assetId,
              assetNameSnapshot: it.assetNameSnapshot,
              quantity: it.quantity,
              targetCompletionDate: (wr.dueDate as string | undefined) || undefined,
              priority: wr.priority,
              dynamicData: it.dynamicData ?? {},
            },
            actor,
          );
        }
      }
      return { outcome: 'AUTO_APPROVED' };
    }

    // All items require manual/sequential approval
    await updateDoc(wrRef, {
      status: 'Pending Approval',
      approvalStatus: 'Pending',
      approvalInstanceId: firstInstId,
      serviceItems: updatedItems,
      updatedAt: serverTimestamp(),
    });
    return { outcome: 'PENDING_APPROVAL' };
  }

  // Fallback for single-item requests without serviceItems array
  const matchedRule = findRuleForCategory(wr.categoryId as string | undefined);
  const instRef = doc(collection(db, 'approvalInstances'));
  if (!matchedRule || matchedRule.method !== 'SYSTEM') {
    const approverUids: string[] = [];
    const method = (matchedRule?.method as string) ?? 'SEQUENTIAL';

    if (Array.isArray(matchedRule?.approverUids) && matchedRule.approverUids.length > 0) {
      approverUids.push(...(matchedRule.approverUids as string[]));
    } else if (method === 'HIERARCHY' && wr.requesterUid) {
      const reqUserSnap = await getDoc(doc(db, 'users', wr.requesterUid));
      const mgrUid = reqUserSnap.data()?.reportsToUid as string | undefined;
      if (mgrUid && mgrUid !== wr.requesterUid) {
        approverUids.push(mgrUid);
      }
    }

    await setDoc(instRef, {
      id: instRef.id,
      workRequestId,
      requestNumber: wr.requestNumber,
      requestTitle: wr.title,
      matchedRuleId: matchedRule?.id ?? null,
      ruleVersion: matchedRule?.version ?? 1,
      method,
      approverUids,
      currentStepIndex: 0,
      approvedByUids: [],
      autoCreateWorkOrder: matchedRule?.autoCreateWorkOrder ?? true,
      status: 'Pending',
      actions: [],
      createdAt: serverTimestamp(),
    });
    await updateDoc(wrRef, {
      status: 'Pending Approval',
      approvalStatus: 'Pending',
      approvalInstanceId: instRef.id,
      updatedAt: serverTimestamp(),
    });

    const initialNotifyUids = method === 'SEQUENTIAL' && approverUids.length > 0 ? [approverUids[0]] : approverUids;
    for (const targetUid of initialNotifyUids) {
      await setDoc(doc(collection(db, 'inAppNotifications')), {
        recipientUid: targetUid,
        type: 'approval',
        title: `Approval Assigned: ${wr.requestNumber}`,
        body: `${wr.title} requires your approval (Step 1 of ${Math.max(1, approverUids.length)}).`,
        targetPath: `/work-requests/${workRequestId}`,
        relatedId: instRef.id,
        isRead: false,
        createdAt: serverTimestamp(),
      });
    }

    return { outcome: 'PENDING_APPROVAL', approverUids };
  }

  await setDoc(instRef, {
    id: instRef.id,
    workRequestId,
    requestNumber: wr.requestNumber,
    requestTitle: wr.title,
    matchedRuleId: matchedRule.id,
    ruleVersion: matchedRule.version ?? 1,
    method: 'SYSTEM',
    approvalTag: 'System Auto-Approval',
    status: 'Approved',
    actions: [
      {
        actorUid: 'system',
        actorName: 'System Auto-Approval',
        decision: 'Approve',
        comment: `System Auto-Approval (${String(matchedRule.name ?? 'Category Policy')})`,
        timestamp: nowIso,
      },
    ],
    resolvedAt: serverTimestamp(),
    createdAt: serverTimestamp(),
  });
  await updateDoc(wrRef, {
    status: 'Approved',
    approvalStatus: 'Approved',
    approvalTag: 'System Auto-Approval',
    approvalInstanceId: instRef.id,
    updatedAt: serverTimestamp(),
  });
  await setDoc(doc(collection(db, 'workRequestHistory')), {
    workRequestId: wr.id,
    revisionNumber: wr.revisionNumber ?? 1,
    action: 'System Auto-Approval',
    actorUid: actor.uid,
    actorName: 'System Auto-Approval',
    publicNote: `Automatically approved and tagged as System Auto-Approval (${String(matchedRule.name ?? '')})`,
    timestamp: serverTimestamp(),
  });
  await recordAuditLog({
    actorUid: actor.uid,
    actorName: 'System Auto-Approval',
    action: 'AUTO_APPROVE',
    module: 'Approvals',
    feature: 'Rules',
    targetRecordId: workRequestId,
    targetDisplayName: wr.requestNumber,
    description: `System Auto-Approval on ${wr.requestNumber} via policy ${matchedRule.name}`,
  });

  if (!wr.linkedWorkOrderId) {
    await createWorkOrder(
      {
        source: 'Converted',
        linkedWorkRequestId: wr.id,
        title: wr.title,
        description: wr.description,
        categoryId: wr.categoryId,
        assetId: wr.assetId,
        assetNameSnapshot: wr.assetNameSnapshot,
        targetCompletionDate: (wr.dueDate as string | undefined) || undefined,
        priority: wr.priority,
        dynamicData: wr.dynamicData ?? {},
      },
      actor,
    );
  }

  return { outcome: 'AUTO_APPROVED' };
}

export async function submitApprovalDecision(
  input: { instanceId: string; decision: 'Approve' | 'Reject' | 'Request Revision'; comment?: string },
  actor: UserProfile,
) {
  const instRef = doc(db, 'approvalInstances', input.instanceId);
  const instSnap = await getDoc(instRef);
  if (!instSnap.exists()) throw new Error('Approval instance not found.');
  const inst = instSnap.data()!;
  if (inst.status !== 'Pending') throw new Error('Approval instance is already resolved.');

  const wrRef = doc(db, 'workRequests', inst.workRequestId);
  const wrSnap = await getDoc(wrRef);
  const wr = wrSnap.data()!;
  if (wr.requesterUid === actor.uid && actor.roleId !== 'super_admin') {
    throw new Error('Self-approval is prohibited.');
  }

  const approverUids = (inst.approverUids ?? []) as string[];
  const currentStepIndex = Number(inst.currentStepIndex ?? 0);
  const isSequential = (inst.method === 'SEQUENTIAL' || inst.method === 'FIXED_WORKFLOW') && approverUids.length > 0;

  if (input.decision === 'Approve' && isSequential) {
    const expectedUid = approverUids[currentStepIndex];
    if (expectedUid && expectedUid !== actor.uid && actor.roleId !== 'super_admin') {
      throw new Error(`Sequential approval requires Step ${currentStepIndex + 1} approver first.`);
    }

    const nextStepIndex = currentStepIndex + 1;
    const updatedActions = [
      ...(inst.actions ?? []),
      {
        actorUid: actor.uid,
        actorName: `${actor.firstName} ${actor.lastName}`,
        decision: `Approve (Step ${currentStepIndex + 1}/${approverUids.length})`,
        comment: input.comment ?? '',
        timestamp: new Date().toISOString(),
      },
    ];
    const updatedApprovedBy = [...((inst.approvedByUids ?? []) as string[]), actor.uid];

    if (nextStepIndex < approverUids.length) {
      await updateDoc(instRef, {
        currentStepIndex: nextStepIndex,
        approvedByUids: updatedApprovedBy,
        actions: updatedActions,
      });

      await updateDoc(wrRef, {
        status: wr.status === 'Partially Approved' ? 'Partially Approved' : 'Pending Approval',
        approvalStatus: wr.approvalStatus === 'Partially Approved' ? 'Partially Approved' : 'Pending',
        updatedAt: serverTimestamp(),
      });

      await setDoc(doc(collection(db, 'workRequestHistory')), {
        workRequestId: wr.id,
        revisionNumber: wr.revisionNumber ?? 1,
        action: `Approval Step ${currentStepIndex + 1}/${approverUids.length} Completed`,
        actorUid: actor.uid,
        actorName: `${actor.firstName} ${actor.lastName}`,
        publicNote: input.comment ?? `Forwarded to sequential approver Step ${nextStepIndex + 1}`,
        timestamp: serverTimestamp(),
      });

      // Notify next sequential approver
      const nextApproverUid = approverUids[nextStepIndex];
      await setDoc(doc(collection(db, 'inAppNotifications')), {
        recipientUid: nextApproverUid,
        type: 'approval',
        title: `Approval Assigned: ${wr.requestNumber}`,
        body: `${wr.title} requires your approval (Step ${nextStepIndex + 1} of ${approverUids.length}).`,
        targetPath: `/work-requests/${wr.id}`,
        relatedId: instRef.id,
        isRead: false,
        createdAt: serverTimestamp(),
      });

      await recordAuditLog({
        actorUid: actor.uid,
        actorName: `${actor.firstName} ${actor.lastName}`,
        action: 'APPROVE_STEP',
        module: 'Approvals',
        feature: 'Decisions',
        targetRecordId: wr.id,
        targetDisplayName: wr.requestNumber,
        description: `Approved Step ${currentStepIndex + 1}/${approverUids.length} on ${wr.requestNumber}`,
      });
      return;
    }

    // Final sequential approver completed all steps for this instance
    await updateDoc(instRef, {
      status: 'Approved',
      approvedByUids: updatedApprovedBy,
      resolvedBy: actor.uid,
      resolvedAt: serverTimestamp(),
      actions: updatedActions,
    });

    const targetItemIds = new Set<string>((inst.serviceItemIds ?? []) as string[]);
    const items = (wr.serviceItems ?? []) as ServiceRequestItem[];
    const updatedItems = items.map((it) =>
      targetItemIds.size === 0 || targetItemIds.has(it.id)
        ? { ...it, approvalStatus: 'Approved' as const }
        : it,
    );

    const siblingInstSnap = await getDocs(
      query(collection(db, 'approvalInstances'), where('workRequestId', '==', wr.id), limit(25)),
    );
    const hasOtherPendingInst = siblingInstSnap.docs.some(
      (d) => d.id !== instRef.id && d.data().status === 'Pending',
    );
    const allItemsApproved =
      !hasOtherPendingInst &&
      (updatedItems.length === 0 || updatedItems.every((it) => it.approvalStatus === 'Approved'));

    await updateDoc(wrRef, {
      status: allItemsApproved ? 'Approved' : 'Partially Approved',
      approvalStatus: allItemsApproved ? 'Approved' : 'Partially Approved',
      ...(updatedItems.length > 0 ? { serviceItems: updatedItems } : {}),
      updatedAt: serverTimestamp(),
    });
    await setDoc(doc(collection(db, 'workRequestHistory')), {
      workRequestId: wr.id,
      revisionNumber: wr.revisionNumber ?? 1,
      action: allItemsApproved ? 'Approved' : 'Partially Approved',
      actorUid: actor.uid,
      actorName: `${actor.firstName} ${actor.lastName}`,
      publicNote:
        input.comment ||
        (allItemsApproved
          ? 'All sequential approvers and items approved.'
          : 'Approval completed for this item group; other items still pending approval.'),
      timestamp: serverTimestamp(),
    });
    await recordAuditLog({
      actorUid: actor.uid,
      actorName: `${actor.firstName} ${actor.lastName}`,
      action: allItemsApproved ? 'APPROVE' : 'PARTIAL_APPROVE',
      module: 'Approvals',
      feature: 'Decisions',
      targetRecordId: wr.id,
      targetDisplayName: wr.requestNumber,
      description: `${allItemsApproved ? 'Final' : 'Partial'} sequential approval completed on ${wr.requestNumber}`,
    });

    if (inst.autoCreateWorkOrder !== false) {
      const itemsToConvert = updatedItems.filter(
        (x) => !x.linkedWorkOrderId && (targetItemIds.size === 0 || targetItemIds.has(x.id)),
      );
      if (itemsToConvert.length > 0) {
        for (const it of itemsToConvert) {
          await createWorkOrder(
            {
              source: 'Converted',
              linkedWorkRequestId: wr.id,
              serviceItemId: it.id,
              title: it.title,
              description: it.description,
              categoryId: it.categoryId,
              assetId: it.assetId,
              assetNameSnapshot: it.assetNameSnapshot,
              quantity: it.quantity,
              targetCompletionDate: (wr.dueDate as string | undefined) || undefined,
              priority: wr.priority,
              dynamicData: it.dynamicData ?? {},
            },
            actor,
          );
        }
      } else if (items.length === 0 && !wr.linkedWorkOrderId) {
        await createWorkOrder(
          {
            source: 'Converted',
            linkedWorkRequestId: wr.id,
            title: wr.title,
            description: wr.description,
            categoryId: wr.categoryId,
            assetId: wr.assetId,
            assetNameSnapshot: wr.assetNameSnapshot,
            targetCompletionDate: (wr.dueDate as string | undefined) || undefined,
            priority: wr.priority,
            dynamicData: wr.dynamicData ?? {},
          },
          actor,
        );
      }
    }
    return;
  }

  const newStatus =
    input.decision === 'Approve'
      ? 'Approved'
      : input.decision === 'Reject'
        ? 'Rejected'
        : 'Revision Required';

  if (input.decision === 'Reject' && !input.comment?.trim()) {
    throw new Error('Rejection notes are required when rejecting a Work Request.');
  }

  const actorName = `${actor.firstName} ${actor.lastName}`;
  const nowIso = new Date().toISOString();

  await updateDoc(instRef, {
    status: newStatus,
    resolvedBy: actor.uid,
    resolvedAt: serverTimestamp(),
    actions: [
      ...(inst.actions ?? []),
      {
        actorUid: actor.uid,
        actorName,
        decision: input.decision,
        comment: input.comment ?? '',
        timestamp: nowIso,
      },
    ],
  });
  await updateDoc(wrRef, {
    status: newStatus,
    approvalStatus: input.decision === 'Request Revision' ? 'Pending' : newStatus,
    ...(input.decision === 'Reject'
      ? {
          rejectionReason: input.comment?.trim() ?? '',
          rejectedByUid: actor.uid,
          rejectedByName: actorName,
          rejectedAt: nowIso,
          returnedToCreator: true,
        }
      : {}),
    updatedAt: serverTimestamp(),
  });

  if (input.decision === 'Reject') {
    const creatorUid = (wr.originCounterUserId as string) || (wr.createdBy as string);
    if (creatorUid) {
      await setDoc(doc(collection(db, 'inAppNotifications')), {
        recipientUid: creatorUid,
        type: 'work_request_rejected',
        title: `Work Request Rejected: ${wr.requestNumber}`,
        body: `${actorName} rejected ${wr.requestNumber} and returned it to you: ${input.comment?.trim()}`,
        targetPath: `/work-requests/${wr.id}`,
        relatedId: wr.id,
        isRead: false,
        createdAt: serverTimestamp(),
      });
    }
  }

  await setDoc(doc(collection(db, 'workRequestHistory')), {
    workRequestId: wr.id,
    revisionNumber: wr.revisionNumber ?? 1,
    action: newStatus,
    actorUid: actor.uid,
    actorName: `${actor.firstName} ${actor.lastName}`,
    publicNote: input.comment ?? '',
    timestamp: serverTimestamp(),
  });

  await recordAuditLog({
    actorUid: actor.uid,
    actorName: `${actor.firstName} ${actor.lastName}`,
    action: input.decision.toUpperCase().replace(/\s+/g, '_'),
    module: 'Approvals',
    feature: 'Decisions',
    targetRecordId: wr.id,
    targetDisplayName: wr.requestNumber,
    description: `${input.decision} on ${wr.requestNumber}`,
  });

  // Trigger AutomaticAfterApproval Work Order policy if configured on category
  if (input.decision === 'Approve' && wr.categoryId) {
    const catSnap = await getDoc(doc(db, 'workRequestCategories', wr.categoryId));
    if (catSnap.exists() && catSnap.data()?.workOrderPolicy === 'AutomaticAfterApproval') {
      const items = (wr.serviceItems ?? []) as ServiceRequestItem[];
      if (items.length > 0) {
        for (const it of items.filter((x) => !x.linkedWorkOrderId)) {
          await createWorkOrder(
            {
              source: 'Converted',
              linkedWorkRequestId: wr.id,
              serviceItemId: it.id,
              title: it.title,
              description: it.description,
              categoryId: it.categoryId,
              assetId: it.assetId,
              assetNameSnapshot: it.assetNameSnapshot,
              quantity: it.quantity,
              priority: wr.priority,
              dynamicData: it.dynamicData ?? {},
            },
            actor,
          );
        }
      } else if (!wr.linkedWorkOrderId) {
        await createWorkOrder(
          {
            source: 'Converted',
            linkedWorkRequestId: wr.id,
            title: wr.title,
            description: wr.description,
            categoryId: wr.categoryId,
            priority: wr.priority,
            dynamicData: wr.dynamicData ?? {},
          },
          actor,
        );
      }
    }
  }
}

export async function delegateApprovalInstance(
  input: { instanceId: string; delegateToUid: string; delegateToName: string; reason?: string },
  actor: UserProfile,
) {
  const instRef = doc(db, 'approvalInstances', input.instanceId);
  const instSnap = await getDoc(instRef);
  if (!instSnap.exists()) throw new Error('Approval instance not found.');
  const inst = instSnap.data()!;
  if (inst.status !== 'Pending') throw new Error('Only Pending approvals can be delegated.');

  const wrSnap = await getDoc(doc(db, 'workRequests', inst.workRequestId));
  const wr = wrSnap.data();
  if (wr?.requesterUid === input.delegateToUid) {
    throw new Error('Cannot delegate approval to the original requester.');
  }

  const currentApprovers = (inst.approverUids ?? []) as string[];
  const updatedApprovers = Array.from(new Set([...currentApprovers.filter((u) => u !== actor.uid), input.delegateToUid]));

  await updateDoc(instRef, {
    approverUids: updatedApprovers,
    actions: [
      ...(inst.actions ?? []),
      {
        actorUid: actor.uid,
        actorName: `${actor.firstName} ${actor.lastName}`,
        decision: `Delegated to ${input.delegateToName}`,
        comment: input.reason ?? '',
        timestamp: new Date().toISOString(),
      },
    ],
  });

  await setDoc(doc(collection(db, 'inAppNotifications')), {
    recipientUid: input.delegateToUid,
    type: 'approval',
    title: `Delegated Approval: ${inst.requestNumber || inst.workRequestId}`,
    body: `${actor.firstName} ${actor.lastName} delegated this approval to you.`,
    targetPath: `/work-requests/${inst.workRequestId}`,
    relatedId: inst.id,
    isRead: false,
    createdAt: serverTimestamp(),
  });

  await recordAuditLog({
    actorUid: actor.uid,
    actorName: `${actor.firstName} ${actor.lastName}`,
    action: 'DELEGATE_APPROVAL',
    module: 'Approvals',
    feature: 'Delegation',
    targetRecordId: inst.workRequestId,
    targetDisplayName: inst.requestNumber || inst.workRequestId,
    description: `Delegated approval to ${input.delegateToName}`,
  });
}

export async function createWorkOrder(
  input: {
    source: 'Converted' | 'Direct';
    linkedWorkRequestId?: string;
    serviceItemId?: string;
    title: string;
    description: string;
    categoryId: string;
    assetId?: string;
    assetNameSnapshot?: string;
    quantity?: number;
    priority: PriorityLevel;
    targetCompletionDate?: string;
    instructions?: string;
    dynamicData?: Record<string, unknown>;
  },
  actor: UserProfile,
) {
  let linkedWorkRequestNumber = '';
  let tokenHash = '';
  let originCounterUserId = actor.uid;
  let originCounterUserName = `${actor.firstName} ${actor.lastName}`;
  let originTransactionId = '';
  let originalWorkRequestId = input.linkedWorkRequestId ?? '';
  let existingItems: ServiceRequestItem[] = [];
  let existingLinkedWos: { workOrderId: string; workOrderNumber: string; serviceItemId?: string; title?: string }[] = [];

  if (input.source === 'Converted') {
    if (!input.linkedWorkRequestId) throw new Error('linkedWorkRequestId is required.');
    const wrSnap = await getDoc(doc(db, 'workRequests', input.linkedWorkRequestId));
    if (!wrSnap.exists()) throw new Error('Linked Work Request not found.');
    const wr = wrSnap.data()!;
    if (wr.status !== 'Approved' && wr.status !== 'Partially Approved' && wr.status !== 'Converted to Work Order') {
      throw new Error('Only Approved or Partially Approved Work Requests can be converted.');
    }
    originCounterUserId = (wr.originCounterUserId as string) || (wr.createdBy as string) || actor.uid;
    originCounterUserName = (wr.originCounterUserName as string) || (wr.requesterName as string) || originCounterUserName;
    originTransactionId = (wr.originTransactionId as string) || (wr.serviceCounterTransactionId as string) || '';
    originalWorkRequestId = (wr.originalWorkRequestId as string) || wr.id;
    existingItems = (wr.serviceItems ?? []) as ServiceRequestItem[];
    existingLinkedWos = (wr.linkedWorkOrders ?? []) as typeof existingLinkedWos;

    if (input.serviceItemId) {
      const targetItem = existingItems.find((it) => it.id === input.serviceItemId);
      if (targetItem?.linkedWorkOrderId) {
        throw new Error(`Service item already converted to ${targetItem.linkedWorkOrderNumber}.`);
      }
    } else if (wr.linkedWorkOrderId && existingItems.length <= 1) {
      throw new Error(`Already converted to ${wr.linkedWorkOrderNumber}.`);
    }
    linkedWorkRequestNumber = wr.requestNumber;
    tokenHash = wr.publicTrackingTokenHash ?? '';
    if (!input.targetCompletionDate && wr.dueDate) {
      input.targetCompletionDate = wr.dueDate as string;
    }
  }

  const catSnap = await getDoc(doc(db, 'workRequestCategories', input.categoryId));
  const categoryName = catSnap.exists() ? (catSnap.data()?.name as string) : input.categoryId;
  const workOrderNumber = await generateSequenceNumber('workOrder', 'WO', true);
  const woRef = doc(collection(db, 'workOrders'));

  const batch = writeBatch(db);
  batch.set(woRef, {
    id: woRef.id,
    workOrderNumber,
    title: input.title,
    description: input.description,
    categoryId: input.categoryId,
    categoryName,
    ...(input.assetId ? { assetId: input.assetId } : {}),
    ...(input.assetNameSnapshot ? { assetNameSnapshot: input.assetNameSnapshot } : {}),
    quantity: Math.max(1, Number(input.quantity ?? 1)),
    priority: input.priority,
    status: 'Open',
    source: input.source,
    linkedWorkRequestId: input.linkedWorkRequestId ?? '',
    linkedWorkRequestNumber,
    originCounterUserId,
    originCounterUserName,
    originTransactionId,
    originalWorkRequestId,
    serviceItemId: input.serviceItemId ?? '',
    departmentId: actor.departmentId ?? '',
    teamId: actor.teamId ?? '',
    technicianUids: [],
    instructions: input.instructions ?? '',
    targetCompletionDate: input.targetCompletionDate ?? '',
    progressPercent: 0,
    tasks: [],
    laborTotal: 0,
    materialsTotal: 0,
    expensesTotal: 0,
    totalCost: 0,
    dynamicData: input.dynamicData ?? {},
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdBy: actor.uid,
  });

  if (input.linkedWorkRequestId) {
    const updatedItems = existingItems.map((it) =>
      it.id === input.serviceItemId
        ? { ...it, linkedWorkOrderId: woRef.id, linkedWorkOrderNumber: workOrderNumber }
        : it,
    );
    const updatedLinkedWos = [
      ...existingLinkedWos,
      { workOrderId: woRef.id, workOrderNumber, serviceItemId: input.serviceItemId ?? '', title: input.title },
    ];
    const hasUnapprovedItems = existingItems.some(
      (it) => it.approvalStatus && it.approvalStatus !== 'Approved',
    );
    batch.update(doc(db, 'workRequests', input.linkedWorkRequestId), {
      status: hasUnapprovedItems ? 'Partially Approved' : 'Converted to Work Order',
      linkedWorkOrderId: updatedLinkedWos[0].workOrderId,
      linkedWorkOrderNumber: updatedLinkedWos[0].workOrderNumber,
      linkedWorkOrders: updatedLinkedWos,
      ...(existingItems.length > 0 ? { serviceItems: updatedItems } : {}),
      updatedAt: serverTimestamp(),
    });
  }

  if (tokenHash) {
    const pubRef = doc(db, 'publicTrackingTokens', tokenHash);
    const pubSnap = await getDoc(pubRef);
    if (pubSnap.exists()) {
      const pubData = pubSnap.data() ?? {};
      const prevPubItems = (pubData.serviceItems ?? []) as Record<string, unknown>[];
      const prevById = new Map(prevPubItems.map((p) => [String(p.id ?? ''), p]));
      const updatedItemsForPub = existingItems.map((it) => {
        const isThisItem = it.id === input.serviceItemId;
        const woNum = isThisItem ? workOrderNumber : it.linkedWorkOrderNumber;
        const woId = isThisItem ? woRef.id : it.linkedWorkOrderId;
        const prev = prevById.get(it.id) ?? {};
        return {
          ...prev,
          id: it.id,
          title: it.title,
          categoryName: it.categoryName,
          status: woNum ? 'Open' : String(prev.status ?? 'Approved'),
          statusCategory: woNum ? 'Pending' : String(prev.statusCategory ?? 'Pending'),
          approvalStatus: it.approvalStatus ?? String(prev.approvalStatus ?? 'Approved'),
          workOrderId: woId ?? null,
          workOrderNumber: woNum ?? null,
        };
      });
      const hasUnapprovedItems = existingItems.some(
        (it) => it.approvalStatus && it.approvalStatus !== 'Approved',
      );
      batch.update(pubRef, {
        currentStatus: hasUnapprovedItems ? 'Partially Approved' : 'Converted to Work Order',
        approvalStatus: hasUnapprovedItems ? 'Partially Approved' : 'Approved',
        workOrderNumber,
        workOrderStatus: 'Open',
        ...(updatedItemsForPub.length > 0 ? { serviceItems: updatedItemsForPub } : {}),
      });
    }
  }

  batch.set(doc(collection(db, 'workOrderHistory')), {
    workOrderId: woRef.id,
    action: 'CREATED',
    actorUid: actor.uid,
    actorName: `${actor.firstName} ${actor.lastName}`,
    notes: `Work Order ${workOrderNumber} created (${input.source})`,
    timestamp: serverTimestamp(),
  });

  await batch.commit();

  await recordAuditLog({
    actorUid: actor.uid,
    actorName: `${actor.firstName} ${actor.lastName}`,
    action: 'CREATE',
    module: 'Work Orders',
    feature: 'Orders',
    targetRecordId: woRef.id,
    targetDisplayName: workOrderNumber,
    description: `Created Work Order ${workOrderNumber} (${input.source})`,
  });

  // Initialize category-specific operational workflow if published
  const initializedInst = await initializeWorkflowInstance(
    {
      recordType: 'workOrder',
      recordId: woRef.id,
      recordNumber: workOrderNumber,
      categoryId: input.categoryId,
      originCounterUserId,
      originCounterUserName,
      originTransactionId,
      originalWorkRequestId,
      workOrderId: woRef.id,
      context: {
        categoryId: input.categoryId,
        priority: input.priority,
        requesterDepartmentId: actor.departmentId,
        assetId: input.assetId,
        customFields: input.dynamicData,
      },
    },
    actor,
  ).catch((err) => {
    console.error('WO workflow initialization skipped/failed:', err);
    return null;
  });

  // Auto-create Work Order communication channel with all participants & assigned personnel
  await ensureWorkOrderChannel({
    workOrderId: woRef.id,
    workOrderNumber,
    participantUids: [
      actor.uid,
      originCounterUserId,
      ...(initializedInst?.assignedPersonnelUids ?? []),
    ],
    ownerUid: actor.uid,
    ownerName: `${actor.firstName} ${actor.lastName}`,
  });

  return { id: woRef.id, workOrderNumber };
}

export async function updateWorkOrderExecution(
  input: {
    workOrderId: string;
    status?: WorkOrderStatus;
    progressPercent?: number;
    laborTotal?: number;
    materialsTotal?: number;
    expensesTotal?: number;
    completionNotes?: string;
  },
  actor: UserProfile,
) {
  const woRef = doc(db, 'workOrders', input.workOrderId);
  const snap = await getDoc(woRef);
  if (!snap.exists()) throw new Error('Work Order not found.');
  const cur = snap.data()!;

  const labor = input.laborTotal ?? cur.laborTotal ?? 0;
  const materials = input.materialsTotal ?? cur.materialsTotal ?? 0;
  const expenses = input.expensesTotal ?? cur.expensesTotal ?? 0;

  await updateDoc(woRef, {
    ...input,
    totalCost: Number((labor + materials + expenses).toFixed(2)),
    updatedAt: serverTimestamp(),
  });

  await setDoc(doc(collection(db, 'workOrderHistory')), {
    workOrderId: input.workOrderId,
    action: input.status ? `STATUS_${input.status}` : 'EXECUTION_UPDATE',
    actorUid: actor.uid,
    actorName: `${actor.firstName} ${actor.lastName}`,
    notes: input.completionNotes || `Progress updated to ${input.progressPercent ?? cur.progressPercent ?? 0}%`,
    timestamp: serverTimestamp(),
  });

  await recordAuditLog({
    actorUid: actor.uid,
    actorName: `${actor.firstName} ${actor.lastName}`,
    action: 'UPDATE',
    module: 'Work Orders',
    feature: 'Execution',
    targetRecordId: input.workOrderId,
    targetDisplayName: cur.workOrderNumber,
    description: `Updated Work Order ${cur.workOrderNumber}`,
  });

  if (input.status && ['closed', 'completed', 'completed & closed'].includes(String(input.status).trim().toLowerCase())) {
    await closeWorkOrderChannel(input.workOrderId, actor);
  }
}

export async function createServiceCounterTransaction(
  input: {
    idempotencyKey: string;
    customerType: 'Individual' | 'Company';
    customerName: string;
    companyName?: string;
    contactNumber: string;
    emailAddress?: string;
    pickupDate?: string;
    categoryId: string;
    priority?: PriorityLevel;
    title: string;
    description: string;
    dynamicData: Record<string, unknown>;
    serviceItems?: {
      id: string;
      categoryId: string;
      title: string;
      description: string;
      serviceFee?: number;
      quantity?: number;
      priority?: PriorityLevel;
      fileLink?: string;
      assetId?: string;
      assetNameSnapshot?: string;
      dynamicData: Record<string, unknown>;
    }[];
    serviceFee: number;
    discount: number;
    paymentMethod: PaymentMethod;
    paymentStatus?: 'Unpaid' | 'Partially Paid' | 'Fully Paid';
    amountReceived?: number;
    paymentReference?: string;
  },
  actor: UserProfile,
) {
  const existingSnap = await getDocs(
    query(collection(db, 'serviceCounterTransactions'), where('idempotencyKey', '==', input.idempotencyKey), limit(1)),
  );
  if (!existingSnap.empty) {
    const ex = existingSnap.docs[0].data();
    return {
      transactionId: ex.id,
      transactionNumber: ex.transactionNumber,
      workRequestId: ex.linkedWorkRequestId,
      workRequestNumber: ex.linkedWorkRequestNumber,
      totalAmount: ex.totalAmount,
      amountPaid: ex.amountPaid ?? 0,
      balanceDue: ex.balanceDue ?? ex.totalAmount,
      changeAmount: ex.changeAmount,
      paymentStatus: ex.paymentStatus,
      publicTrackingToken: '',
    };
  }

  if (input.paymentMethod === 'Online Payment') {
    const gwSnap = await getDocs(
      query(collection(db, 'paymentGatewayConfigurations'), where('enabled', '==', true), limit(1)),
    );
    if (gwSnap.empty) {
      throw new Error('Online Payment is unavailable because no active payment gateway is configured.');
    }
  }

  const catSnap = await getDoc(doc(db, 'workRequestCategories', input.categoryId));
  const categoryName = catSnap.exists() ? (catSnap.data()?.name as string) : input.categoryId;

  const resolvedItems: ServiceRequestItem[] = [];
  if (input.serviceItems && input.serviceItems.length > 0) {
    for (const item of input.serviceItems) {
      const cSnap = await getDoc(doc(db, 'workRequestCategories', item.categoryId));
      const cName = cSnap.exists() ? (cSnap.data()?.name as string) : categoryName;
      resolvedItems.push({
        id: item.id,
        categoryId: item.categoryId,
        categoryName: cName,
        title: item.title.trim(),
        description: item.description.trim(),
        serviceFee: Number(item.serviceFee ?? 0),
        quantity: Number(item.quantity ?? 1),
        ...(item.priority ? { priority: item.priority } : {}),
        ...(item.fileLink?.trim() ? { fileLink: item.fileLink.trim() } : {}),
        ...(item.assetId ? { assetId: item.assetId } : {}),
        ...(item.assetNameSnapshot ? { assetNameSnapshot: item.assetNameSnapshot } : {}),
        dynamicData: item.dynamicData ?? {},
      });
    }
  } else {
    resolvedItems.push({
      id: crypto.randomUUID(),
      categoryId: input.categoryId,
      categoryName,
      title: input.title,
      description: input.description,
      serviceFee: input.serviceFee,
      dynamicData: input.dynamicData ?? {},
    });
  }

  const totalAmount = Math.max(0, Number((input.serviceFee - input.discount).toFixed(2)));
  let paymentStatus: 'Unpaid' | 'Partially Paid' | 'Fully Paid' = 'Unpaid';
  let amountPaid = 0;
  let balanceDue = totalAmount;
  let changeAmount = 0;

  if (input.paymentMethod === 'Cash') {
    const received = Math.max(0, Number(input.amountReceived ?? 0));
    if (totalAmount === 0 || input.paymentStatus === 'Fully Paid' || received >= totalAmount) {
      paymentStatus = 'Fully Paid';
      amountPaid = totalAmount;
      balanceDue = 0;
      changeAmount = Number(Math.max(0, (received || totalAmount) - totalAmount).toFixed(2));
    } else if (input.paymentStatus === 'Partially Paid' || (received > 0 && received < totalAmount)) {
      paymentStatus = 'Partially Paid';
      amountPaid = Number(Math.min(totalAmount, received).toFixed(2));
      balanceDue = Number(Math.max(0, totalAmount - amountPaid).toFixed(2));
    } else {
      paymentStatus = 'Unpaid';
      amountPaid = 0;
      balanceDue = totalAmount;
    }
  } else if (input.paymentStatus === 'Fully Paid') {
    paymentStatus = 'Fully Paid';
    amountPaid = totalAmount;
    balanceDue = 0;
  } else if (input.paymentStatus === 'Partially Paid') {
    const received = Math.max(0, Number(input.amountReceived ?? 0));
    paymentStatus = 'Partially Paid';
    amountPaid = Number(Math.min(totalAmount, received).toFixed(2));
    balanceDue = Number(Math.max(0, totalAmount - amountPaid).toFixed(2));
  } else {
    paymentStatus = 'Unpaid';
    amountPaid = 0;
    balanceDue = totalAmount;
  }

  const transactionNumber = await generateSequenceNumber('serviceCounter', 'CTR', true);
  const requestNumber = await generateSequenceNumber('workRequest', 'WR', true);
  const rawToken = generateRandomToken(24);
  const tokenHash = await sha256Hex(rawToken);

  const txRef = doc(collection(db, 'serviceCounterTransactions'));
  const wrRef = doc(collection(db, 'workRequests'));
  const payRef = doc(collection(db, 'paymentTransactions'));
  const actorName = `${actor.firstName} ${actor.lastName}`;
  const nowIso = new Date().toISOString();

  const batch = writeBatch(db);
  batch.set(wrRef, {
    id: wrRef.id,
    requestNumber,
    title: input.title.trim() || resolvedItems[0].title,
    description: resolvedItems[0].description || input.description,
    categoryId: resolvedItems[0].categoryId || input.categoryId,
    categoryName: resolvedItems[0].categoryName || categoryName,
    priority: input.priority || resolvedItems[0]?.priority || 'Medium',
    status: 'Submitted',
    source: 'Service Counter',
    requesterName: input.customerName,
    requesterEmail: input.emailAddress ?? '',
    dueDate: input.pickupDate ?? '',
    assetId: resolvedItems[0]?.assetId ?? '',
    assetNameSnapshot: resolvedItems[0]?.assetNameSnapshot ?? '',
    dynamicData: resolvedItems[0].dynamicData ?? input.dynamicData,
    serviceItems: resolvedItems,
    linkedWorkOrders: [],
    approvalStatus: 'Pending',
    amountPaid,
    balanceDue,
    paymentStatus,
    serviceCounterTransactionId: txRef.id,
    originCounterUserId: actor.uid,
    originCounterUserName: actorName,
    originTransactionId: txRef.id,
    originalWorkRequestId: wrRef.id,
    publicTrackingTokenHash: tokenHash,
    revisionNumber: 1,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdBy: actor.uid,
  });

  batch.set(txRef, {
    id: txRef.id,
    transactionNumber,
    idempotencyKey: input.idempotencyKey,
    customerType: input.customerType,
    customerName: input.customerName,
    companyName: input.companyName ?? '',
    contactNumber: input.contactNumber,
    emailAddress: input.emailAddress ?? '',
    pickupDate: input.pickupDate ?? '',
    categoryId: input.categoryId,
    categoryName,
    serviceFee: input.serviceFee,
    discount: input.discount,
    totalAmount,
    paymentMethod: input.paymentMethod,
    paymentStatus,
    paymentReference: input.paymentReference ?? '',
    amountReceived: input.amountReceived ?? 0,
    amountPaid,
    balanceDue,
    changeAmount,
    receivedByUid: actor.uid,
    receivedByName: actorName,
    linkedWorkRequestId: wrRef.id,
    linkedWorkRequestNumber: requestNumber,
    status: 'Active',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(payRef, {
    id: payRef.id,
    referenceNumber: transactionNumber,
    sourceModule: 'Service Counter',
    sourceRecordId: txRef.id,
    workRequestId: wrRef.id,
    amount: totalAmount,
    currency: 'USD',
    method: input.paymentMethod,
    status: paymentStatus,
    cashierUid: actor.uid,
    cashierName: actorName,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'publicTrackingTokens', tokenHash), {
    workRequestId: wrRef.id,
    requestNumber,
    maskedCustomerName: maskName(input.customerName),
    serviceRequested: categoryName,
    title: input.title.trim() || resolvedItems[0].title,
    submissionDate: nowIso,
    currentStatus: 'Submitted',
    paymentStatus,
    totalAmount,
    amountPaid,
    balanceDue,
    approvalStatus: 'Pending',
    workOrderNumber: null,
    workOrderStatus: null,
    estimatedCompletion: input.pickupDate || null,
    serviceItems: resolvedItems.map((it) => ({
      id: it.id,
      title: it.title,
      categoryName: it.categoryName,
      status: 'Submitted',
      workOrderNumber: null,
    })),
    paymentLogs: [
      {
        action:
          paymentStatus === 'Fully Paid'
            ? 'Full Payment'
            : paymentStatus === 'Partially Paid'
              ? 'Initial Partial Payment'
              : 'Transaction Created (Unpaid)',
        paymentStatus,
        paymentMethod: input.paymentMethod,
        amountPaid,
        balanceDue,
        actorName,
        timestamp: nowIso,
      },
    ],
    timeline: [{ status: 'Submitted', publicNote: 'Counter intake completed', timestamp: nowIso }],
    revoked: false,
    expiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
    createdAt: serverTimestamp(),
  });

  await batch.commit();

  await recordAuditLog({
    actorUid: actor.uid,
    actorName,
    action: 'CREATE',
    module: 'Service Counter',
    feature: 'Transactions',
    targetRecordId: txRef.id,
    targetDisplayName: transactionNumber,
    description: `Service Counter transaction ${transactionNumber} linked to ${requestNumber}`,
  });

  // Automatically evaluate Work Category approval policy (System Auto-Approval or Sequential)
  await evaluateApprovalForWorkRequest(wrRef.id, actor).catch((err) => {
    console.error('Approval evaluation failed for Service Counter Work Request:', wrRef.id, err);
  });

  return {
    transactionId: txRef.id,
    transactionNumber,
    workRequestId: wrRef.id,
    workRequestNumber: requestNumber,
    totalAmount,
    amountPaid,
    balanceDue,
    changeAmount,
    paymentStatus,
    publicTrackingToken: rawToken,
  };
}

export async function settleServiceCounterPayment(
  input: {
    transactionId: string;
    paymentMethod: PaymentMethod;
    paymentStatus?: 'Unpaid' | 'Partially Paid' | 'Fully Paid';
    amountReceived?: number;
    paymentReference?: string;
  },
  actor: UserProfile,
) {
  const txRef = doc(db, 'serviceCounterTransactions', input.transactionId);
  const txSnap = await getDoc(txRef);
  if (!txSnap.exists()) throw new Error('Transaction not found.');
  const tx = txSnap.data()!;

  if (tx.paymentStatus === 'Paid' || tx.paymentStatus === 'Fully Paid') {
    throw new Error('This transaction is already Fully Paid.');
  }
  if (tx.status && tx.status !== 'Active') {
    throw new Error(`Cannot settle a ${tx.status} transaction.`);
  }

  if (input.paymentMethod === 'Online Payment') {
    const gwSnap = await getDocs(
      query(collection(db, 'paymentGatewayConfigurations'), where('enabled', '==', true), limit(1)),
    );
    if (gwSnap.empty) {
      throw new Error('Online Payment is unavailable because no active payment gateway is configured.');
    }
  }

  const totalAmount = Number(tx.totalAmount ?? 0);
  const previouslyPaid = Number(
    tx.amountPaid ?? (tx.paymentStatus === 'Partially Paid' ? Number(tx.amountReceived ?? 0) : 0),
  );
  const remainingDue = Math.max(0, Number((totalAmount - previouslyPaid).toFixed(2)));

  let changeAmount = 0;
  let newTotalPaid = totalAmount;
  let nextPaymentStatus: 'Partially Paid' | 'Fully Paid' = 'Fully Paid';

  if (input.paymentMethod === 'Cash') {
    const received = Math.max(0, Number(input.amountReceived ?? 0));
    if (received <= 0) {
      throw new Error('Payment amount must be greater than zero.');
    }
    if (received >= remainingDue) {
      nextPaymentStatus = 'Fully Paid';
      newTotalPaid = totalAmount;
      changeAmount = Number(Math.max(0, received - remainingDue).toFixed(2));
    } else {
      nextPaymentStatus = 'Partially Paid';
      newTotalPaid = Number((previouslyPaid + received).toFixed(2));
      changeAmount = 0;
    }
  } else {
    nextPaymentStatus = 'Fully Paid';
    newTotalPaid = totalAmount;
  }

  const newBalanceDue = Math.max(0, Number((totalAmount - newTotalPaid).toFixed(2)));

  const wrRef = tx.linkedWorkRequestId ? doc(db, 'workRequests', tx.linkedWorkRequestId) : null;
  const wrSnap = wrRef ? await getDoc(wrRef) : null;
  const tokenHash = wrSnap?.exists() ? (wrSnap.data()?.publicTrackingTokenHash as string | undefined) : undefined;
  const pubRef = tokenHash ? doc(db, 'publicTrackingTokens', tokenHash) : null;
  const pubSnap = pubRef ? await getDoc(pubRef) : null;

  const batch = writeBatch(db);
  batch.update(txRef, {
    paymentMethod: input.paymentMethod,
    paymentStatus: nextPaymentStatus,
    amountReceived:
      input.paymentMethod === 'Cash'
        ? Number((previouslyPaid + Number(input.amountReceived ?? remainingDue)).toFixed(2))
        : totalAmount,
    amountPaid: newTotalPaid,
    balanceDue: newBalanceDue,
    changeAmount,
    paymentReference: input.paymentReference ?? tx.paymentReference ?? '',
    settledByUid: actor.uid,
    settledByName: `${actor.firstName} ${actor.lastName}`,
    settledAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  if (wrRef && tx.linkedWorkRequestId) {
    batch.update(wrRef, {
      paymentStatus: nextPaymentStatus,
      amountPaid: newTotalPaid,
      balanceDue: newBalanceDue,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(collection(db, 'workRequestHistory')), {
      workRequestId: tx.linkedWorkRequestId,
      revisionNumber: wrSnap?.data()?.revisionNumber ?? 1,
      action: nextPaymentStatus === 'Fully Paid' ? 'Payment Settled' : 'Partial Payment Recorded',
      actorUid: actor.uid,
      actorName: `${actor.firstName} ${actor.lastName}`,
      publicNote: `Counter transaction ${tx.transactionNumber ?? input.transactionId} marked as ${nextPaymentStatus} via ${input.paymentMethod}${newBalanceDue > 0 ? ` (Balance: ${newBalanceDue.toFixed(2)})` : ''}${input.paymentReference ? ` (Ref: ${input.paymentReference})` : ''}.`,
      timestamp: serverTimestamp(),
    });
  }

  if (pubRef && pubSnap?.exists()) {
    const prevPubLogs = (pubSnap.data()?.paymentLogs ?? []) as Record<string, unknown>[];
    const paidThisStep =
      input.paymentMethod === 'Cash'
        ? Math.min(remainingDue, Math.max(0, Number(input.amountReceived ?? remainingDue)))
        : remainingDue;
    batch.update(pubRef, {
      paymentStatus: nextPaymentStatus,
      totalAmount,
      amountPaid: newTotalPaid,
      balanceDue: newBalanceDue,
      paymentLogs: [
        ...prevPubLogs,
        {
          action: nextPaymentStatus === 'Fully Paid' ? 'Payment Settled' : 'Partial Payment Recorded',
          paymentStatus: nextPaymentStatus,
          paymentMethod: input.paymentMethod,
          amountPaid: paidThisStep,
          balanceDue: newBalanceDue,
          actorName: `${actor.firstName} ${actor.lastName}`,
          ...(input.paymentReference ? { note: `Ref: ${input.paymentReference}` } : {}),
          timestamp: new Date().toISOString(),
        },
      ],
    });
  }

  const paySnap = await getDocs(
    query(collection(db, 'paymentTransactions'), where('sourceRecordId', '==', input.transactionId), limit(5)),
  );
  paySnap.forEach((pDoc) => {
    batch.update(pDoc.ref, {
      method: input.paymentMethod,
      status: nextPaymentStatus,
      updatedAt: serverTimestamp(),
    });
  });

  await batch.commit();

  await recordAuditLog({
    actorUid: actor.uid,
    actorName: `${actor.firstName} ${actor.lastName}`,
    action: 'SETTLE_PAYMENT',
    module: 'Service Counter',
    feature: 'Payments',
    targetRecordId: input.transactionId,
    targetDisplayName: tx.transactionNumber,
    description: `Updated transaction ${tx.transactionNumber} payment status to ${nextPaymentStatus} (${input.paymentMethod})`,
    previousValues: { paymentStatus: tx.paymentStatus },
    newValues: { paymentStatus: nextPaymentStatus, paymentMethod: input.paymentMethod, amountPaid: newTotalPaid, balanceDue: newBalanceDue },
  });

  return {
    transactionNumber: tx.transactionNumber as string,
    workRequestId: tx.linkedWorkRequestId as string,
    workRequestNumber: tx.linkedWorkRequestNumber as string,
    customerName: tx.customerName as string,
    totalAmount,
    amountPaid: newTotalPaid,
    balanceDue: newBalanceDue,
    changeAmount,
    paymentMethod: input.paymentMethod,
    paymentStatus: nextPaymentStatus,
  };
}

export async function getPublicTrackingInfo(rawToken: string) {
  const tokenHash = await sha256Hex(rawToken.trim());
  const snap = await getDoc(doc(db, 'publicTrackingTokens', tokenHash));
  if (!snap.exists()) throw new Error('Tracking record not found.');
  const data = snap.data()!;
  if (data.revoked) throw new Error('This tracking link has been revoked.');
  if (data.expiresAt && new Date(data.expiresAt) < new Date()) throw new Error('This tracking link has expired.');
  return data;
}

export async function regenerateReceiptForRecord(
  input: { type: 'workRequest' | 'workOrder'; recordId: string },
  actor: UserProfile,
) {
  const rawToken = generateRandomToken(24);
  const tokenHash = await sha256Hex(rawToken);
  const nowIso = new Date().toISOString();

  const woFormSnap = await getDoc(doc(db, 'dynamicFormVersions', 'work_orders_default'));
  const configuredStatuses = woFormSnap.exists()
    ? ((woFormSnap.data()?.workOrderStatuses ?? []) as { label: string; category: string }[])
    : [];
  const resolveStatusCategory = (status: string): string => {
    const norm = status.trim().toLowerCase();
    const matched = configuredStatuses.find((s) => s.label.trim().toLowerCase() === norm);
    if (matched?.category) return matched.category;
    if (norm === 'completed' || norm === 'verified') return 'Completed';
    if (norm === 'closed') return 'Closed';
    if (norm === 'cancelled' || norm === 'canceled' || norm === 'rejected') return 'Cancelled';
    if (norm === 'in progress' || norm === 'on hold' || norm === 'pending verification' || norm === 'reopened') {
      return 'In Progress';
    }
    return 'Pending';
  };

  if (input.type === 'workRequest') {
    const wrRef = doc(db, 'workRequests', input.recordId);
    const wrSnap = await getDoc(wrRef);
    if (!wrSnap.exists()) throw new Error('Work Request not found.');
    const wr = wrSnap.data()!;

    let txData: Record<string, unknown> | null = null;
    if (wr.serviceCounterTransactionId) {
      const txSnap = await getDoc(doc(db, 'serviceCounterTransactions', wr.serviceCounterTransactionId));
      if (txSnap.exists()) txData = txSnap.data();
    }

    const [siblingWoSnap, wrHistSnap] = await Promise.all([
      getDocs(query(collection(db, 'workOrders'), where('linkedWorkRequestId', '==', wr.id), limit(50))),
      getDocs(query(collection(db, 'workRequestHistory'), where('workRequestId', '==', wr.id), limit(50))),
    ]);
    const siblingWos: Record<string, unknown>[] = siblingWoSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }));
    const woById = new Map(siblingWos.map((w) => [String(w.id), w]));
    const woByNum = new Map(siblingWos.map((w) => [String(w.workOrderNumber ?? ''), w]));

    const toIsoSafe = (ts: unknown): string | null => {
      if (ts && typeof ts === 'object' && 'toDate' in ts && typeof (ts as { toDate: () => Date }).toDate === 'function') {
        return (ts as { toDate: () => Date }).toDate().toISOString();
      }
      return typeof ts === 'string' ? ts : null;
    };

    const wrLogs = wrHistSnap.docs
      .map((d) => d.data())
      .map((h) => ({
        action: String(h.action ?? 'Update'),
        actorName: String(h.actorName ?? 'System'),
        ...(h.publicNote ? { note: String(h.publicNote) } : {}),
        timestamp: toIsoSafe(h.timestamp),
      }))
      .sort((a, b) => (b.timestamp ? new Date(b.timestamp).getTime() : 0) - (a.timestamp ? new Date(a.timestamp).getTime() : 0));

    const woLogsMap = new Map<string, { action: string; actorName: string; note?: string; timestamp: string | null }[]>();
    const wfProgressMap = new Map<string, number>();
    await Promise.all(
      siblingWos.map(async (w) => {
        const wId = String(w.id);
        const [hSnap, wfSnap] = await Promise.all([
          getDocs(query(collection(db, 'workOrderHistory'), where('workOrderId', '==', wId), limit(50))),
          getDocs(query(collection(db, 'workWorkflowInstances'), where('recordId', '==', wId), limit(1))),
        ]);
        const logs = hSnap.docs
          .map((d) => d.data())
          .map((h) => ({
            action: String(h.action ?? 'Update'),
            actorName: String(h.actorName ?? 'System'),
            ...(h.notes ? { note: String(h.notes) } : {}),
            timestamp: toIsoSafe(h.timestamp),
          }))
          .sort((a, b) => (b.timestamp ? new Date(b.timestamp).getTime() : 0) - (a.timestamp ? new Date(a.timestamp).getTime() : 0));
        woLogsMap.set(wId, logs);
        if (!wfSnap.empty) {
          const inst = wfSnap.docs[0].data();
          wfProgressMap.set(
            wId,
            computeWorkflowProgressPercent(inst.stepProgress, inst.currentStepId, inst.state),
          );
        }
      }),
    );

    const wrItems = ((wr.serviceItems ?? []) as ServiceRequestItem[]).map((it) => {
      const matchedWo =
        (it.linkedWorkOrderId ? woById.get(it.linkedWorkOrderId) : undefined) ??
        (it.linkedWorkOrderNumber ? woByNum.get(it.linkedWorkOrderNumber) : undefined);
      const itemStatus = matchedWo
        ? String(matchedWo.status ?? wr.status)
        : it.linkedWorkOrderId
          ? 'Converted to Work Order'
          : wr.status;
      const woId = (matchedWo?.id as string | undefined) ?? it.linkedWorkOrderId ?? null;
      const assetSnap = (matchedWo?.assetNameSnapshot as string | undefined) || it.assetNameSnapshot || null;
      const targetDate = (matchedWo?.targetCompletionDate as string | undefined) || (wr.dueDate as string | undefined) || null;
      const woNum = (matchedWo?.workOrderNumber as string | undefined) || it.linkedWorkOrderNumber || null;
      return {
        id: it.id,
        title: it.title,
        description: it.description || '',
        categoryName: it.categoryName ?? '',
        quantity: Number(it.quantity ?? 1),
        ...(assetSnap ? { assetNameSnapshot: assetSnap } : {}),
        ...(targetDate ? { targetCompletionDate: targetDate } : {}),
        status: itemStatus,
        statusCategory: resolveStatusCategory(itemStatus),
        approvalStatus: it.approvalStatus ?? (wr.approvalStatus as string) ?? 'Pending',
        approvalTag: it.approvalTag ?? null,
        progressPercent: woId ? (wfProgressMap.get(woId) ?? Number(matchedWo?.progressPercent ?? 0)) : 0,
        ...(woId ? { workOrderId: woId } : {}),
        ...(woNum ? { workOrderNumber: woNum } : {}),
        fee: Number(it.serviceFee ?? it.estimatedCost ?? 0),
        logs: woId ? (woLogsMap.get(woId) ?? wrLogs) : wrLogs,
      };
    });

    const relatedWorkOrders = siblingWos.map((w) => ({
      id: String(w.id),
      workOrderNumber: String(w.workOrderNumber ?? ''),
      title: String(w.title ?? ''),
      categoryName: String(w.categoryName ?? ''),
      status: String(w.status ?? 'Open'),
    }));

    const publicServiceItems =
      wrItems.length > 0
        ? wrItems
        : [
            {
              id: wr.id,
              title: wr.title ?? '',
              description: wr.description ?? '',
              categoryName: wr.categoryName ?? '',
              quantity: 1,
              ...(wr.assetNameSnapshot ? { assetNameSnapshot: wr.assetNameSnapshot } : {}),
              ...(wr.dueDate ? { targetCompletionDate: wr.dueDate } : {}),
              status: wr.status ?? 'Submitted',
              statusCategory: resolveStatusCategory(String(wr.status ?? 'Submitted')),
              approvalStatus: wr.approvalStatus ?? 'Pending',
              approvalTag: wr.approvalTag ?? null,
              ...(wr.linkedWorkOrderNumber ? { workOrderNumber: wr.linkedWorkOrderNumber } : {}),
              logs: wrLogs,
            },
          ];

    const wrTotal = Number(txData?.totalAmount ?? wr.estimatedCost ?? 0);
    const wrPayStatus = String(txData?.paymentStatus ?? wr.paymentStatus ?? 'Unpaid');
    const wrPaid = Number(
      txData?.amountPaid ??
        wr.amountPaid ??
        (wrPayStatus === 'Paid' || wrPayStatus === 'Fully Paid' ? wrTotal : Number(txData?.amountReceived ?? 0)),
    );
    const wrBal = Number(txData?.balanceDue ?? wr.balanceDue ?? Math.max(0, wrTotal - wrPaid));

    const wrPaymentLogs = wrLogs
      .filter((l) => l.action === 'Payment Settled' || l.action === 'Partial Payment Recorded')
      .map((l) => ({
        action: l.action,
        paymentStatus: l.action === 'Payment Settled' ? 'Fully Paid' : 'Partially Paid',
        paymentMethod: String(txData?.paymentMethod ?? 'Cash'),
        amountPaid: wrPaid,
        balanceDue: wrBal,
        actorName: l.actorName,
        ...(l.note ? { note: l.note } : {}),
        timestamp: l.timestamp,
      }));
    if (wrPaymentLogs.length === 0 && txData) {
      wrPaymentLogs.push({
        action:
          wrPayStatus === 'Fully Paid' || wrPayStatus === 'Paid'
            ? 'Full Payment'
            : wrPayStatus === 'Partially Paid'
              ? 'Initial Partial Payment'
              : 'Transaction Created (Unpaid)',
        paymentStatus: wrPayStatus,
        paymentMethod: String(txData.paymentMethod ?? 'Cash'),
        amountPaid: wrPaid,
        balanceDue: wrBal,
        actorName: String(txData.receivedByName ?? 'Service Counter'),
        timestamp: toIsoSafe(txData.createdAt) ?? nowIso,
      });
    }

    await setDoc(doc(db, 'publicTrackingTokens', tokenHash), {
      workRequestId: wr.id,
      requestNumber: wr.requestNumber,
      maskedCustomerName: maskName(wr.requesterName ?? 'Customer'),
      serviceRequested: wr.categoryName ?? '',
      title: wr.title ?? '',
      submissionDate: nowIso,
      currentStatus: wr.status,
      paymentStatus: wrPayStatus,
      totalAmount: wrTotal,
      amountPaid: wrPaid,
      balanceDue: wrBal,
      approvalStatus: wr.approvalStatus ?? 'Pending',
      approvalTag: wr.approvalTag ?? null,
      workOrderNumber: wr.linkedWorkOrderNumber ?? null,
      workOrderStatus: null,
      estimatedCompletion: null,
      serviceItems: publicServiceItems,
      relatedWorkOrders,
      paymentLogs: wrPaymentLogs,
      timeline: [{ status: wr.status, publicNote: 'Receipt regenerated', timestamp: nowIso }],
      revoked: false,
      expiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
      createdAt: serverTimestamp(),
    });

    await updateDoc(wrRef, { publicTrackingTokenHash: tokenHash });

    await recordAuditLog({
      actorUid: actor.uid,
      actorName: `${actor.firstName} ${actor.lastName}`,
      action: 'REGENERATE_RECEIPT',
      module: 'Work Requests',
      feature: 'Receipts',
      targetRecordId: wr.id,
      targetDisplayName: wr.requestNumber,
      description: `Regenerated QR receipt for ${wr.requestNumber}`,
    });

    return {
      referenceNumber: (txData?.transactionNumber as string) || wr.requestNumber,
      workRequestNumber: wr.requestNumber,
      workOrderNumber: wr.linkedWorkOrderNumber || undefined,
      customerName: wr.requesterName ?? 'Customer',
      title: wr.title,
      totalAmount: wrTotal,
      changeAmount: Number(txData?.changeAmount ?? 0),
      amountPaid: wrPaid,
      balanceDue: wrBal,
      paymentMethod: (txData?.paymentMethod as string) || 'N/A',
      paymentStatus: wrPayStatus,
      trackingUrl: `${window.location.origin}/track/${rawToken}`,
      serviceItems: publicServiceItems,
    };
  }

  // Work Order receipt regeneration
  const woRef = doc(db, 'workOrders', input.recordId);
  const woSnap = await getDoc(woRef);
  if (!woSnap.exists()) throw new Error('Work Order not found.');
  const wo = woSnap.data()!;

  let parentWr: Record<string, unknown> | null = null;
  let siblingWos: Record<string, unknown>[] = [{ id: woSnap.id, ...wo }];

  if (wo.linkedWorkRequestId) {
    const [wrSnap, sibSnap] = await Promise.all([
      getDoc(doc(db, 'workRequests', wo.linkedWorkRequestId)),
      getDocs(
        query(collection(db, 'workOrders'), where('linkedWorkRequestId', '==', wo.linkedWorkRequestId), limit(50)),
      ),
    ]);
    if (wrSnap.exists()) {
      parentWr = { id: wrSnap.id, ...wrSnap.data() };
    }
    if (!sibSnap.empty) {
      siblingWos = sibSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    }
  }

  const woById = new Map(siblingWos.map((w) => [String(w.id), w]));
  const woByNum = new Map(siblingWos.map((w) => [String(w.workOrderNumber ?? ''), w]));

  const toIsoSafe = (ts: unknown): string | null => {
    if (ts && typeof ts === 'object' && 'toDate' in ts && typeof (ts as { toDate: () => Date }).toDate === 'function') {
      return (ts as { toDate: () => Date }).toDate().toISOString();
    }
    return typeof ts === 'string' ? ts : null;
  };

  let wrLogs: { action: string; actorName: string; note?: string; timestamp: string | null }[] = [];
  if (wo.linkedWorkRequestId) {
    const wrHistSnap = await getDocs(
      query(collection(db, 'workRequestHistory'), where('workRequestId', '==', wo.linkedWorkRequestId), limit(50)),
    );
    wrLogs = wrHistSnap.docs
      .map((d) => d.data())
      .map((h) => ({
        action: String(h.action ?? 'Update'),
        actorName: String(h.actorName ?? 'System'),
        ...(h.publicNote ? { note: String(h.publicNote) } : {}),
        timestamp: toIsoSafe(h.timestamp),
      }))
      .sort((a, b) => (b.timestamp ? new Date(b.timestamp).getTime() : 0) - (a.timestamp ? new Date(a.timestamp).getTime() : 0));
  }

  const woLogsMap = new Map<string, { action: string; actorName: string; note?: string; timestamp: string | null }[]>();
  const wfProgressMap = new Map<string, number>();
  await Promise.all(
    siblingWos.map(async (w) => {
      const wId = String(w.id);
      const [hSnap, wfSnap] = await Promise.all([
        getDocs(query(collection(db, 'workOrderHistory'), where('workOrderId', '==', wId), limit(50))),
        getDocs(query(collection(db, 'workWorkflowInstances'), where('recordId', '==', wId), limit(1))),
      ]);
      const logs = hSnap.docs
        .map((d) => d.data())
        .map((h) => ({
          action: String(h.action ?? 'Update'),
          actorName: String(h.actorName ?? 'System'),
          ...(h.notes ? { note: String(h.notes) } : {}),
          timestamp: toIsoSafe(h.timestamp),
        }))
        .sort((a, b) => (b.timestamp ? new Date(b.timestamp).getTime() : 0) - (a.timestamp ? new Date(a.timestamp).getTime() : 0));
      woLogsMap.set(wId, logs);
      if (!wfSnap.empty) {
        const inst = wfSnap.docs[0].data();
        wfProgressMap.set(
          wId,
          computeWorkflowProgressPercent(inst.stepProgress, inst.currentStepId, inst.state),
        );
      }
    }),
  );

  const parentWrItems = ((parentWr?.serviceItems ?? []) as ServiceRequestItem[]).map((it) => {
    const matchedWo =
      (it.linkedWorkOrderId ? woById.get(it.linkedWorkOrderId) : undefined) ??
      (it.linkedWorkOrderNumber ? woByNum.get(it.linkedWorkOrderNumber) : undefined);
    const itemStatus = matchedWo
      ? String(matchedWo.status ?? 'Open')
      : it.linkedWorkOrderId
        ? 'Converted to Work Order'
        : String(parentWr?.status ?? wo.status);
    const woId = matchedWo ? String(matchedWo.id) : it.linkedWorkOrderId || null;
    const assetSnap = (matchedWo?.assetNameSnapshot as string | undefined) || it.assetNameSnapshot || null;
    const targetDate =
      (matchedWo?.targetCompletionDate as string | undefined) || (parentWr?.dueDate as string | undefined) || null;
    const woNum = matchedWo
      ? String(matchedWo.workOrderNumber ?? '')
      : it.linkedWorkOrderNumber || null;
    return {
      id: it.id,
      title: it.title,
      description: it.description || '',
      categoryName: it.categoryName ?? '',
      quantity: Number(it.quantity ?? 1),
      ...(assetSnap ? { assetNameSnapshot: assetSnap } : {}),
      ...(targetDate ? { targetCompletionDate: targetDate } : {}),
      status: itemStatus,
      statusCategory: resolveStatusCategory(itemStatus),
      approvalStatus: it.approvalStatus ?? (parentWr?.approvalStatus as string) ?? 'Approved',
      approvalTag: it.approvalTag ?? null,
      progressPercent: woId ? (wfProgressMap.get(woId) ?? Number(matchedWo?.progressPercent ?? 0)) : 0,
      ...(woId ? { workOrderId: woId } : {}),
      ...(woNum ? { workOrderNumber: woNum } : {}),
      fee: Number(it.serviceFee ?? it.estimatedCost ?? 0),
      logs: woId ? (woLogsMap.get(woId) ?? wrLogs) : wrLogs,
    };
  });

  const woServiceItems =
    parentWrItems.length > 0
      ? parentWrItems
      : siblingWos.map((w) => {
          const st = String(w.status ?? 'Open');
          const wId = String(w.id);
          return {
            id: wId,
            title: String(w.title ?? ''),
            description: String(w.description ?? ''),
            categoryName: String(w.categoryName ?? ''),
            quantity: Number(w.quantity ?? 1),
            ...(w.assetNameSnapshot ? { assetNameSnapshot: String(w.assetNameSnapshot) } : {}),
            ...(w.targetCompletionDate ? { targetCompletionDate: String(w.targetCompletionDate) } : {}),
            status: st,
            statusCategory: resolveStatusCategory(st),
            progressPercent: wfProgressMap.get(wId) ?? Number(w.progressPercent ?? 0),
            workOrderId: wId,
            workOrderNumber: String(w.workOrderNumber ?? ''),
            logs: woLogsMap.get(wId) ?? wrLogs,
          };
        });

  const relatedWorkOrders = siblingWos.map((w) => ({
    id: String(w.id),
    workOrderNumber: String(w.workOrderNumber ?? ''),
    title: String(w.title ?? ''),
    categoryName: String(w.categoryName ?? ''),
    status: String(w.status ?? 'Open'),
  }));

  let txDataForWo: Record<string, unknown> | null = null;
  if (parentWr?.serviceCounterTransactionId) {
    const txSnap = await getDoc(doc(db, 'serviceCounterTransactions', String(parentWr.serviceCounterTransactionId)));
    if (txSnap.exists()) txDataForWo = txSnap.data();
  }
  const woPayTotal = Number(txDataForWo?.totalAmount ?? parentWr?.estimatedCost ?? 0);
  const woPayStatus = String(txDataForWo?.paymentStatus ?? parentWr?.paymentStatus ?? 'Unpaid');
  const woPayPaid = Number(
    txDataForWo?.amountPaid ??
      parentWr?.amountPaid ??
      (woPayStatus === 'Paid' || woPayStatus === 'Fully Paid' ? woPayTotal : Number(txDataForWo?.amountReceived ?? 0)),
  );
  const woPayBal = Number(txDataForWo?.balanceDue ?? parentWr?.balanceDue ?? Math.max(0, woPayTotal - woPayPaid));

  const woPaymentLogs = wrLogs
    .filter((l) => l.action === 'Payment Settled' || l.action === 'Partial Payment Recorded')
    .map((l) => ({
      action: l.action,
      paymentStatus: l.action === 'Payment Settled' ? 'Fully Paid' : 'Partially Paid',
      paymentMethod: String(txDataForWo?.paymentMethod ?? 'Cash'),
      amountPaid: woPayPaid,
      balanceDue: woPayBal,
      actorName: l.actorName,
      ...(l.note ? { note: l.note } : {}),
      timestamp: l.timestamp,
    }));
  if (woPaymentLogs.length === 0 && txDataForWo) {
    woPaymentLogs.push({
      action:
        woPayStatus === 'Fully Paid' || woPayStatus === 'Paid'
          ? 'Full Payment'
          : woPayStatus === 'Partially Paid'
            ? 'Initial Partial Payment'
            : 'Transaction Created (Unpaid)',
      paymentStatus: woPayStatus,
      paymentMethod: String(txDataForWo.paymentMethod ?? 'Cash'),
      amountPaid: woPayPaid,
      balanceDue: woPayBal,
      actorName: String(txDataForWo.receivedByName ?? 'Service Counter'),
      timestamp: toIsoSafe(txDataForWo.createdAt) ?? nowIso,
    });
  }

  await setDoc(doc(db, 'publicTrackingTokens', tokenHash), {
    workRequestId: wo.linkedWorkRequestId || wo.id,
    requestNumber: (parentWr?.requestNumber as string) || wo.linkedWorkRequestNumber || wo.workOrderNumber,
    maskedCustomerName: parentWr ? maskName(String(parentWr.requesterName ?? 'Customer')) : 'Work Order',
    serviceRequested: (parentWr?.categoryName as string) || wo.categoryName || '',
    title: (parentWr?.title as string) || wo.title || '',
    submissionDate: nowIso,
    currentStatus: (parentWr?.status as string) || wo.status,
    paymentStatus: woPayStatus,
    totalAmount: woPayTotal,
    amountPaid: woPayPaid,
    balanceDue: woPayBal,
    approvalStatus: (parentWr?.approvalStatus as string) || 'Approved',
    approvalTag: (parentWr?.approvalTag as string) || null,
    workOrderNumber: wo.workOrderNumber,
    workOrderStatus: wo.status,
    highlightedWorkOrderId: woSnap.id,
    highlightedWorkOrderNumber: wo.workOrderNumber,
    estimatedCompletion: wo.targetCompletionDate || null,
    serviceItems: woServiceItems,
    relatedWorkOrders,
    paymentLogs: woPaymentLogs,
    timeline: [{ status: wo.status, publicNote: `Work Order ${wo.workOrderNumber}`, timestamp: nowIso }],
    revoked: false,
    expiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
    createdAt: serverTimestamp(),
  });

  await recordAuditLog({
    actorUid: actor.uid,
    actorName: `${actor.firstName} ${actor.lastName}`,
    action: 'REGENERATE_RECEIPT',
    module: 'Work Orders',
    feature: 'Receipts',
    targetRecordId: wo.id,
    targetDisplayName: wo.workOrderNumber,
    description: `Regenerated QR receipt for ${wo.workOrderNumber}`,
  });

  return {
    referenceNumber: wo.workOrderNumber,
    workRequestNumber: wo.linkedWorkRequestNumber || undefined,
    workOrderNumber: wo.workOrderNumber,
    customerName: 'Internal / Assigned Execution',
    title: wo.title,
    totalAmount: woPayTotal,
    amountPaid: woPayPaid,
    balanceDue: woPayBal,
    paymentMethod: (txDataForWo?.paymentMethod as string) || 'Work Order',
    paymentStatus: woPayStatus,
    trackingUrl: `${window.location.origin}/track/${rawToken}`,
    serviceItems: woServiceItems,
  };
}

export async function resetOperationalData(
  actor: UserProfile,
  hasExplicitPermission = false,
): Promise<{ totalDeleted: number; breakdown: Record<string, number> }> {
  if (actor.roleId !== 'super_admin' && !hasExplicitPermission) {
    throw new Error('Only Platform Super Administrator can reset operational data by default.');
  }
  const targetCollections = [
    'workRequests',
    'workRequestHistory',
    'workOrders',
    'workOrderHistory',
    'approvalInstances',
    'workWorkflowInstances',
    'workWorkflowHistory',
    'workflowTasks',
    'designSubmissions',
    'workAssignments',
    'workDelegations',
    'workflowEscalations',
    'serviceCounterTransactions',
    'paymentTransactions',
    'publicTrackingTokens',
    'inAppNotifications',
    'auditLogs',
  ];

  const breakdown: Record<string, number> = {};
  let totalDeleted = 0;

  for (const colName of targetCollections) {
    let deletedInCol = 0;
    // Delete in controlled batches of up to 400 documents
    while (true) {
      const snap = await getDocs(query(collection(db, colName), limit(400)));
      if (snap.empty) break;
      const batch = writeBatch(db);
      snap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
      deletedInCol += snap.size;
      totalDeleted += snap.size;
      if (snap.size < 400) break;
    }
    breakdown[colName] = deletedInCol;
  }

  // Reset sequence counter documents in systemSettings (seq_*)
  const sysSnap = await getDocs(collection(db, 'systemSettings'));
  const seqDocs = sysSnap.docs.filter((d) => d.id.startsWith('seq_'));
  if (seqDocs.length > 0) {
    const batch = writeBatch(db);
    seqDocs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
    breakdown['sequenceCounters'] = seqDocs.length;
    totalDeleted += seqDocs.length;
  }

  // Clean up uploaded work-management files in Firebase Storage
  try {
    const deleteStorageFolder = async (folderPath: string): Promise<number> => {
      let count = 0;
      const res = await listAll(storageRef(storage, folderPath));
      for (const item of res.items) {
        await deleteObject(item);
        count += 1;
      }
      for (const prefix of res.prefixes) {
        count += await deleteStorageFolder(prefix.fullPath);
      }
      return count;
    };
    const deletedFiles = await deleteStorageFolder('work-management');
    breakdown['storageFiles'] = deletedFiles;
    totalDeleted += deletedFiles;
  } catch {
    // Storage may be empty or not configured in this environment
  }

  await recordAuditLog({
    actorUid: actor.uid,
    actorName: `${actor.firstName} ${actor.lastName}`,
    action: 'RESET_OPERATIONAL_DATA',
    module: 'System Settings',
    feature: 'Business Information',
    targetRecordId: 'operational_reset',
    targetDisplayName: 'Work Requests, Work Orders & Approvals',
    description: `Cleaned up ${totalDeleted} operational record(s) across Work Requests, Work Orders, Approvals, and Transactions.`,
    newValues: breakdown,
  });

  return { totalDeleted, breakdown };
}

export async function resetNonAdminUsers(
  actor: UserProfile,
  hasExplicitPermission = false,
): Promise<{ deletedUsersCount: number }> {
  if (actor.roleId !== 'super_admin' && !hasExplicitPermission) {
    throw new Error('Only Platform Super Administrator can reset users by default.');
  }

  const usersSnap = await getDocs(collection(db, 'users'));
  const targets = usersSnap.docs.filter((d) => {
    const data = d.data();
    return d.id !== actor.uid && data.roleId !== 'super_admin';
  });

  for (let i = 0; i < targets.length; i += 200) {
    const chunk = targets.slice(i, i + 200);
    const batch = writeBatch(db);
    for (const userDoc of chunk) {
      batch.delete(userDoc.ref);
      const uname = String(userDoc.data()?.username ?? '').trim().toLowerCase();
      if (uname) {
        batch.delete(doc(db, 'usernames', uname));
      }
    }
    await batch.commit();
  }

  await recordAuditLog({
    actorUid: actor.uid,
    actorName: `${actor.firstName} ${actor.lastName}`,
    action: 'RESET_USERS',
    module: 'System Settings',
    feature: 'Business Information',
    targetRecordId: 'users_reset',
    targetDisplayName: 'Non-Super-Admin Users',
    description: `Deleted ${targets.length} user(s) while preserving Platform Super Administrator account(s).`,
    newValues: { deletedUsersCount: targets.length },
  });

  return { deletedUsersCount: targets.length };
}

export async function resetNonAdminRoles(
  actor: UserProfile,
  hasExplicitPermission = false,
): Promise<{ deletedRolesCount: number }> {
  if (actor.roleId !== 'super_admin' && !hasExplicitPermission) {
    throw new Error('Only Platform Super Administrator can reset organization roles by default.');
  }

  const rolesSnap = await getDocs(collection(db, 'roles'));
  const targets = rolesSnap.docs.filter((d) => {
    const data = d.data();
    return (
      d.id !== 'super_admin' &&
      !data.isSystemProtected &&
      data.name !== 'Platform Super Administrator'
    );
  });

  for (let i = 0; i < targets.length; i += 400) {
    const chunk = targets.slice(i, i + 400);
    const batch = writeBatch(db);
    chunk.forEach((roleDoc) => batch.delete(roleDoc.ref));
    await batch.commit();
  }

  await recordAuditLog({
    actorUid: actor.uid,
    actorName: `${actor.firstName} ${actor.lastName}`,
    action: 'RESET_ROLES',
    module: 'System Settings',
    feature: 'Business Information',
    targetRecordId: 'roles_reset',
    targetDisplayName: 'Organization Roles',
    description: `Deleted ${targets.length} organization role(s) while preserving Platform Super Administrator.`,
    newValues: { deletedRolesCount: targets.length },
  });

  return { deletedRolesCount: targets.length };
}
