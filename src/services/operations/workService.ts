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
import { db } from '@/services/firebase/config';
import { UserProfile } from '@/types/auth';
import { PaymentMethod, PriorityLevel, ServiceRequestItem, WorkOrderStatus } from '@/types/work';
import { generateRandomToken, generateSequenceNumber, recordAuditLog, sha256Hex } from './auditService';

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
    estimatedCost?: number;
    dynamicData: Record<string, unknown>;
    serviceItems?: {
      id: string;
      categoryId: string;
      title: string;
      description: string;
      estimatedCost?: number;
      dynamicData: Record<string, unknown>;
    }[];
    location?: { building?: string; floor?: string; room?: string; notes?: string };
    assetId?: string;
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
      ? resolvedItems.reduce((sum, it) => sum + Number(it.estimatedCost ?? 0), 0)
      : Number(input.estimatedCost ?? resolvedItems[0]?.estimatedCost ?? 0);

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
    assetId: input.assetId ?? '',
    location: input.location ?? {},
    estimatedCost: totalEstCost,
    dynamicData: resolvedItems[0].dynamicData ?? input.dynamicData,
    serviceItems: resolvedItems,
    linkedWorkOrders: [],
    approvalStatus: 'Pending',
    paymentStatus: 'Unpaid',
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
    workOrderNumber: null,
    workOrderStatus: null,
    estimatedCompletion: null,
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

export async function evaluateApprovalForWorkRequest(workRequestId: string, actor: UserProfile) {
  const wrRef = doc(db, 'workRequests', workRequestId);
  const wrSnap = await getDoc(wrRef);
  if (!wrSnap.exists()) throw new Error('Work Request not found.');
  const wr = wrSnap.data()!;

  const rulesSnap = await getDocs(query(collection(db, 'approvalRules'), where('isActive', '==', true)));
  let matchedRule: Record<string, unknown> | null = null;

  for (const d of rulesSnap.docs) {
    const rule = d.data();
    const conditions = (rule.conditions ?? []) as { field: string; operator: string; value: unknown }[];
    if (conditions.length === 0) continue;
    const check = (c: { field: string; operator: string; value: unknown }) => {
      const actual = wr[c.field];
      if (c.operator === 'EQUALS') return actual === c.value;
      if (c.operator === 'NOT_EQUALS') return actual !== c.value;
      if (c.operator === 'GREATER_THAN') return Number(actual) > Number(c.value);
      if (c.operator === 'LESS_THAN') return Number(actual) < Number(c.value);
      return false;
    };
    const passed = rule.logicOperator === 'OR' ? conditions.some(check) : conditions.every(check);
    if (passed) {
      matchedRule = { id: d.id, ...rule };
      break;
    }
  }

  const instRef = doc(collection(db, 'approvalInstances'));
  if (!matchedRule || matchedRule.method !== 'SYSTEM') {
    const approverUids: string[] = [];
    const method = (matchedRule?.method as string) ?? 'HIERARCHY';

    if (method === 'HIERARCHY' && wr.requesterUid) {
      const reqUserSnap = await getDoc(doc(db, 'users', wr.requesterUid));
      const mgrUid = reqUserSnap.data()?.reportsToUid as string | undefined;
      if (mgrUid && mgrUid !== wr.requesterUid) {
        approverUids.push(mgrUid);
      }
    } else if (Array.isArray(matchedRule?.approverUids)) {
      approverUids.push(...(matchedRule.approverUids as string[]));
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

    // Notify assigned approvers
    for (const targetUid of approverUids) {
      await setDoc(doc(collection(db, 'inAppNotifications')), {
        recipientUid: targetUid,
        type: 'approval',
        title: `Approval Assigned: ${wr.requestNumber}`,
        body: `${wr.title} requires your approval.`,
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
    matchedRuleId: matchedRule.id,
    ruleVersion: matchedRule.version ?? 1,
    method: 'SYSTEM',
    status: 'Approved',
    resolvedAt: serverTimestamp(),
    createdAt: serverTimestamp(),
  });
  await updateDoc(wrRef, {
    status: 'Approved',
    approvalStatus: 'Approved',
    approvalInstanceId: instRef.id,
    updatedAt: serverTimestamp(),
  });
  await recordAuditLog({
    actorUid: actor.uid,
    actorName: 'System Approval Rule',
    action: 'AUTO_APPROVE',
    module: 'Approvals',
    feature: 'Rules',
    targetRecordId: workRequestId,
    targetDisplayName: wr.requestNumber,
    description: `Auto-approved ${wr.requestNumber} via rule ${matchedRule.name}`,
  });

  // Trigger AutomaticAfterApproval Work Order policy if configured on category
  if (wr.categoryId) {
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

  const newStatus =
    input.decision === 'Approve'
      ? 'Approved'
      : input.decision === 'Reject'
        ? 'Rejected'
        : 'Revision Required';

  await updateDoc(instRef, {
    status: newStatus,
    resolvedBy: actor.uid,
    resolvedAt: serverTimestamp(),
    actions: [
      ...(inst.actions ?? []),
      {
        actorUid: actor.uid,
        actorName: `${actor.firstName} ${actor.lastName}`,
        decision: input.decision,
        comment: input.comment ?? '',
        timestamp: new Date().toISOString(),
      },
    ],
  });
  await updateDoc(wrRef, {
    status: newStatus,
    approvalStatus: input.decision === 'Request Revision' ? 'Pending' : newStatus,
    updatedAt: serverTimestamp(),
  });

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
    priority: PriorityLevel;
    targetCompletionDate?: string;
    instructions?: string;
    dynamicData?: Record<string, unknown>;
  },
  actor: UserProfile,
) {
  let linkedWorkRequestNumber = '';
  let tokenHash = '';
  let existingItems: ServiceRequestItem[] = [];
  let existingLinkedWos: { workOrderId: string; workOrderNumber: string; serviceItemId?: string; title?: string }[] = [];

  if (input.source === 'Converted') {
    if (!input.linkedWorkRequestId) throw new Error('linkedWorkRequestId is required.');
    const wrSnap = await getDoc(doc(db, 'workRequests', input.linkedWorkRequestId));
    if (!wrSnap.exists()) throw new Error('Linked Work Request not found.');
    const wr = wrSnap.data()!;
    if (wr.status !== 'Approved' && wr.status !== 'Converted to Work Order') {
      throw new Error('Only Approved Work Requests can be converted.');
    }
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
    priority: input.priority,
    status: 'Open',
    source: input.source,
    linkedWorkRequestId: input.linkedWorkRequestId ?? '',
    linkedWorkRequestNumber,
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
    batch.update(doc(db, 'workRequests', input.linkedWorkRequestId), {
      status: 'Converted to Work Order',
      linkedWorkOrderId: updatedLinkedWos[0].workOrderId,
      linkedWorkOrderNumber: updatedLinkedWos[0].workOrderNumber,
      linkedWorkOrders: updatedLinkedWos,
      ...(existingItems.length > 0 ? { serviceItems: updatedItems } : {}),
      updatedAt: serverTimestamp(),
    });
  }

  if (tokenHash) {
    const updatedItemsForPub = existingItems.map((it) => {
      const isThisItem = it.id === input.serviceItemId;
      const woNum = isThisItem ? workOrderNumber : it.linkedWorkOrderNumber;
      return {
        id: it.id,
        title: it.title,
        categoryName: it.categoryName,
        status: woNum ? 'Converted to Work Order' : 'Approved',
        workOrderNumber: woNum ?? null,
      };
    });
    batch.update(doc(db, 'publicTrackingTokens', tokenHash), {
      currentStatus: 'Converted to Work Order',
      workOrderNumber,
      workOrderStatus: 'Open',
      ...(updatedItemsForPub.length > 0 ? { serviceItems: updatedItemsForPub } : {}),
    });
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
}

export async function createServiceCounterTransaction(
  input: {
    idempotencyKey: string;
    customerType: 'Individual' | 'Company';
    customerName: string;
    companyName?: string;
    contactNumber: string;
    emailAddress?: string;
    categoryId: string;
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
      dynamicData: Record<string, unknown>;
    }[];
    serviceFee: number;
    discount: number;
    paymentMethod: PaymentMethod;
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
  let paymentStatus: 'Paid' | 'Pending' | 'Unpaid' = 'Unpaid';
  let changeAmount = 0;

  if (input.paymentMethod === 'Cash') {
    if (totalAmount === 0 || (input.amountReceived !== undefined && input.amountReceived >= totalAmount)) {
      paymentStatus = 'Paid';
      changeAmount = Number(Math.max(0, (input.amountReceived ?? totalAmount) - totalAmount).toFixed(2));
    } else if (input.amountReceived && input.amountReceived > 0) {
      paymentStatus = 'Pending';
    }
  } else {
    paymentStatus = 'Pending';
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
    title: resolvedItems[0].title || input.title,
    description: resolvedItems[0].description || input.description,
    categoryId: resolvedItems[0].categoryId || input.categoryId,
    categoryName: resolvedItems[0].categoryName || categoryName,
    priority: 'Medium',
    status: 'Submitted',
    source: 'Service Counter',
    requesterName: input.customerName,
    requesterEmail: input.emailAddress ?? '',
    dynamicData: resolvedItems[0].dynamicData ?? input.dynamicData,
    serviceItems: resolvedItems,
    linkedWorkOrders: [],
    approvalStatus: 'Pending',
    paymentStatus,
    serviceCounterTransactionId: txRef.id,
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
    categoryId: input.categoryId,
    categoryName,
    serviceFee: input.serviceFee,
    discount: input.discount,
    totalAmount,
    paymentMethod: input.paymentMethod,
    paymentStatus,
    paymentReference: input.paymentReference ?? '',
    amountReceived: input.amountReceived ?? 0,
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
    title: resolvedItems[0].title || input.title,
    submissionDate: nowIso,
    currentStatus: 'Submitted',
    workOrderNumber: null,
    workOrderStatus: null,
    estimatedCompletion: null,
    serviceItems: resolvedItems.map((it) => ({
      id: it.id,
      title: it.title,
      categoryName: it.categoryName,
      status: 'Submitted',
      workOrderNumber: null,
    })),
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

  return {
    transactionId: txRef.id,
    transactionNumber,
    workRequestId: wrRef.id,
    workRequestNumber: requestNumber,
    totalAmount,
    changeAmount,
    paymentStatus,
    publicTrackingToken: rawToken,
  };
}

export async function settleServiceCounterPayment(
  input: {
    transactionId: string;
    paymentMethod: PaymentMethod;
    amountReceived?: number;
    paymentReference?: string;
  },
  actor: UserProfile,
) {
  const txRef = doc(db, 'serviceCounterTransactions', input.transactionId);
  const txSnap = await getDoc(txRef);
  if (!txSnap.exists()) throw new Error('Transaction not found.');
  const tx = txSnap.data()!;

  if (tx.paymentStatus === 'Paid') {
    throw new Error('This transaction is already marked as Paid.');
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
  let changeAmount = 0;
  if (input.paymentMethod === 'Cash') {
    const received = Number(input.amountReceived ?? 0);
    if (received < totalAmount) {
      throw new Error(`Cash received (${received.toFixed(2)}) is less than Total Due (${totalAmount.toFixed(2)}).`);
    }
    changeAmount = Number(Math.max(0, received - totalAmount).toFixed(2));
  }

  const batch = writeBatch(db);
  batch.update(txRef, {
    paymentMethod: input.paymentMethod,
    paymentStatus: 'Paid',
    amountReceived: input.paymentMethod === 'Cash' ? Number(input.amountReceived ?? totalAmount) : totalAmount,
    changeAmount,
    paymentReference: input.paymentReference ?? tx.paymentReference ?? '',
    settledByUid: actor.uid,
    settledByName: `${actor.firstName} ${actor.lastName}`,
    settledAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  if (tx.linkedWorkRequestId) {
    batch.update(doc(db, 'workRequests', tx.linkedWorkRequestId), {
      paymentStatus: 'Paid',
      updatedAt: serverTimestamp(),
    });
  }

  const paySnap = await getDocs(
    query(collection(db, 'paymentTransactions'), where('sourceRecordId', '==', input.transactionId), limit(5)),
  );
  paySnap.forEach((pDoc) => {
    batch.update(pDoc.ref, {
      method: input.paymentMethod,
      status: 'Paid',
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
    description: `Settled unpaid transaction ${tx.transactionNumber} as Paid (${input.paymentMethod})`,
    previousValues: { paymentStatus: tx.paymentStatus },
    newValues: { paymentStatus: 'Paid', paymentMethod: input.paymentMethod },
  });

  return {
    transactionNumber: tx.transactionNumber as string,
    workRequestId: tx.linkedWorkRequestId as string,
    workRequestNumber: tx.linkedWorkRequestNumber as string,
    customerName: tx.customerName as string,
    totalAmount,
    changeAmount,
    paymentMethod: input.paymentMethod,
    paymentStatus: 'Paid',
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

    const siblingWoSnap = await getDocs(
      query(collection(db, 'workOrders'), where('linkedWorkRequestId', '==', wr.id), limit(50)),
    );
    const siblingWos: Record<string, unknown>[] = siblingWoSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }));
    const woById = new Map(siblingWos.map((w) => [String(w.id), w]));
    const woByNum = new Map(siblingWos.map((w) => [String(w.workOrderNumber ?? ''), w]));

    const wrItems = ((wr.serviceItems ?? []) as ServiceRequestItem[]).map((it) => {
      const matchedWo =
        (it.linkedWorkOrderId ? woById.get(it.linkedWorkOrderId) : undefined) ??
        (it.linkedWorkOrderNumber ? woByNum.get(it.linkedWorkOrderNumber) : undefined);
      return {
        id: it.id,
        title: it.title,
        categoryName: it.categoryName,
        status: matchedWo ? String(matchedWo.status ?? wr.status) : it.linkedWorkOrderId ? 'Converted to Work Order' : wr.status,
        workOrderId: (matchedWo?.id as string | undefined) ?? it.linkedWorkOrderId ?? undefined,
        workOrderNumber: (matchedWo?.workOrderNumber as string | undefined) || it.linkedWorkOrderNumber || undefined,
        fee: Number(it.serviceFee ?? it.estimatedCost ?? 0),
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
              title: wr.title,
              categoryName: wr.categoryName,
              status: wr.status,
              workOrderNumber: wr.linkedWorkOrderNumber || undefined,
            },
          ];

    await setDoc(doc(db, 'publicTrackingTokens', tokenHash), {
      workRequestId: wr.id,
      requestNumber: wr.requestNumber,
      maskedCustomerName: maskName(wr.requesterName ?? 'Customer'),
      serviceRequested: wr.categoryName ?? '',
      title: wr.title ?? '',
      submissionDate: nowIso,
      currentStatus: wr.status,
      workOrderNumber: wr.linkedWorkOrderNumber ?? null,
      workOrderStatus: null,
      estimatedCompletion: null,
      serviceItems: publicServiceItems,
      relatedWorkOrders,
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
      totalAmount: Number(txData?.totalAmount ?? wr.estimatedCost ?? 0),
      changeAmount: Number(txData?.changeAmount ?? 0),
      paymentMethod: (txData?.paymentMethod as string) || 'N/A',
      paymentStatus: wr.paymentStatus ?? 'Unpaid',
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

  const parentWrItems = ((parentWr?.serviceItems ?? []) as ServiceRequestItem[]).map((it) => {
    const matchedWo =
      (it.linkedWorkOrderId ? woById.get(it.linkedWorkOrderId) : undefined) ??
      (it.linkedWorkOrderNumber ? woByNum.get(it.linkedWorkOrderNumber) : undefined);
    return {
      id: it.id,
      title: it.title,
      categoryName: it.categoryName,
      status: matchedWo
        ? String(matchedWo.status ?? 'Open')
        : it.linkedWorkOrderId
          ? 'Converted to Work Order'
          : String(parentWr?.status ?? wo.status),
      workOrderId: matchedWo ? String(matchedWo.id) : it.linkedWorkOrderId || undefined,
      workOrderNumber: matchedWo
        ? String(matchedWo.workOrderNumber ?? '')
        : it.linkedWorkOrderNumber || undefined,
      fee: Number(it.serviceFee ?? it.estimatedCost ?? 0),
    };
  });

  const woServiceItems =
    parentWrItems.length > 0
      ? parentWrItems
      : siblingWos.map((w) => ({
          id: String(w.id),
          title: String(w.title ?? ''),
          categoryName: String(w.categoryName ?? ''),
          status: String(w.status ?? 'Open'),
          workOrderId: String(w.id),
          workOrderNumber: String(w.workOrderNumber ?? ''),
        }));

  const relatedWorkOrders = siblingWos.map((w) => ({
    id: String(w.id),
    workOrderNumber: String(w.workOrderNumber ?? ''),
    title: String(w.title ?? ''),
    categoryName: String(w.categoryName ?? ''),
    status: String(w.status ?? 'Open'),
  }));

  await setDoc(doc(db, 'publicTrackingTokens', tokenHash), {
    workRequestId: wo.linkedWorkRequestId || wo.id,
    requestNumber: (parentWr?.requestNumber as string) || wo.linkedWorkRequestNumber || wo.workOrderNumber,
    maskedCustomerName: parentWr ? maskName(String(parentWr.requesterName ?? 'Customer')) : 'Work Order',
    serviceRequested: (parentWr?.categoryName as string) || wo.categoryName || '',
    title: (parentWr?.title as string) || wo.title || '',
    submissionDate: nowIso,
    currentStatus: (parentWr?.status as string) || wo.status,
    workOrderNumber: wo.workOrderNumber,
    workOrderStatus: wo.status,
    highlightedWorkOrderId: woSnap.id,
    highlightedWorkOrderNumber: wo.workOrderNumber,
    estimatedCompletion: wo.targetCompletionDate || null,
    serviceItems: woServiceItems,
    relatedWorkOrders,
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
    totalAmount: Number(wo.totalCost ?? 0),
    paymentMethod: 'Work Order',
    paymentStatus: wo.status,
    trackingUrl: `${window.location.origin}/track/${rawToken}`,
    serviceItems: woServiceItems,
  };
}
