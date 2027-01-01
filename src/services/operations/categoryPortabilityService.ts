import {
  collection,
  doc,
  getDocs,
  query,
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
  WorkCategoryApprovalVersion,
  WorkCategoryStatus,
  WorkCategoryWorkflowVersion,
  WorkflowStep,
  WorkRequestCategory,
} from '@/types/work';

export interface PortableCategoryBundleItem {
  category: Omit<WorkRequestCategory, 'id'> & {
    sourceId?: string;
    defaultDepartmentName?: string;
    defaultTeamName?: string;
    workRequestStatuses?: string[];
  };
  statuses: (Omit<WorkCategoryStatus, 'id' | 'categoryId'> & {
    sourceId: string;
    departmentName?: string;
    teamName?: string;
  })[];
  workflowVersions: (Omit<WorkCategoryWorkflowVersion, 'id' | 'categoryId'> & {
    sourceId: string;
    stepTeamNames?: Record<string, string>;
    stepDepartmentNames?: Record<string, string>;
  })[];
  approvalRules: {
    name: string;
    method: string;
    autoCreateWorkOrder: boolean;
    isActive: boolean;
    version?: number;
    approverUids: string[];
    approverEmails?: string[];
  }[];
  approvalVersions: (Omit<WorkCategoryApprovalVersion, 'id' | 'categoryId'> & {
    sourceId: string;
  })[];
}

export interface PortableCategoryExportFile {
  schemaVersion: 1;
  app: 'VANTERA';
  exportedAt: string;
  items: PortableCategoryBundleItem[];
}

function omitKeys<T extends object, K extends keyof T>(obj: T, keys: K[]): Omit<T, K> {
  const copy = { ...obj };
  for (const k of keys) delete copy[k];
  return copy;
}

export async function exportCategoryConfigurations(
  categoryIds?: string[],
): Promise<PortableCategoryExportFile> {
  const [catSnap, deptSnap, teamSnap, userSnap, rulesSnap] = await Promise.all([
    getDocs(collection(db, 'workRequestCategories')),
    getDocs(collection(db, 'departments')),
    getDocs(collection(db, 'teams')),
    getDocs(collection(db, 'users')),
    getDocs(collection(db, 'approvalRules')),
  ]);

  const deptNameById = new Map<string, string>();
  deptSnap.docs.forEach((d) => deptNameById.set(d.id, String(d.data()?.name ?? '')));
  const teamNameById = new Map<string, string>();
  teamSnap.docs.forEach((d) => teamNameById.set(d.id, String(d.data()?.name ?? '')));
  const userEmailById = new Map<string, string>();
  userSnap.docs.forEach((d) => userEmailById.set(d.id, String(d.data()?.email ?? '')));

  const allCategories = catSnap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Omit<WorkRequestCategory, 'id'>) }))
    .filter((c) => !categoryIds || categoryIds.length === 0 || categoryIds.includes(c.id));

  const allRules: Record<string, unknown>[] = rulesSnap.docs.map((d) => ({
    ...(d.data() as Record<string, unknown>),
    id: d.id,
  }));

  const items: PortableCategoryBundleItem[] = [];

  for (const cat of allCategories) {
    const [stSnap, wfSnap, apVerSnap] = await Promise.all([
      getDocs(query(collection(db, 'workCategoryStatuses'), where('categoryId', '==', cat.id))),
      getDocs(query(collection(db, 'workCategoryWorkflowVersions'), where('categoryId', '==', cat.id))),
      getDocs(query(collection(db, 'workCategoryApprovalVersions'), where('categoryId', '==', cat.id))),
    ]);

    const statuses = stSnap.docs
      .map((d) => {
        const data = d.data() as WorkCategoryStatus;
        const rest = omitKeys(data, ['id', 'categoryId']);
        return {
          ...rest,
          sourceId: d.id,
          ...(data.departmentId ? { departmentName: deptNameById.get(data.departmentId) ?? '' } : {}),
          ...(data.teamId ? { teamName: teamNameById.get(data.teamId) ?? '' } : {}),
        };
      })
      .sort((a, b) => a.sequenceNumber - b.sequenceNumber);

    const workflowVersions = wfSnap.docs
      .map((d) => {
        const data = d.data() as WorkCategoryWorkflowVersion;
        const rest = omitKeys(data, ['id', 'categoryId']);
        const stepTeamNames: Record<string, string> = {};
        const stepDepartmentNames: Record<string, string> = {};
        (data.steps ?? []).forEach((st) => {
          if (st.responsibleTeamId) stepTeamNames[st.id] = teamNameById.get(st.responsibleTeamId) ?? '';
          if (st.assignedDepartmentId) stepDepartmentNames[st.id] = deptNameById.get(st.assignedDepartmentId) ?? '';
        });
        return {
          ...rest,
          sourceId: d.id,
          stepTeamNames,
          stepDepartmentNames,
        };
      })
      .sort((a, b) => a.version - b.version);

    const approvalVersions = apVerSnap.docs
      .map((d) => {
        const data = d.data() as WorkCategoryApprovalVersion;
        const rest = omitKeys(data, ['id', 'categoryId']);
        return { ...rest, sourceId: d.id };
      })
      .sort((a, b) => a.version - b.version);

    const matchingRules = allRules
      .filter((r) => Array.isArray(r.categoryIds) && (r.categoryIds as string[]).includes(cat.id))
      .map((r) => {
        const approverUids = Array.isArray(r.approverUids) ? (r.approverUids as string[]) : [];
        return {
          name: String(r.name ?? `${cat.name} Approval Policy`),
          method: String(r.method ?? 'SEQUENTIAL'),
          autoCreateWorkOrder: Boolean(r.autoCreateWorkOrder ?? true),
          isActive: Boolean(r.isActive ?? true),
          version: Number(r.version ?? 1),
          approverUids,
          approverEmails: approverUids.map((uid) => userEmailById.get(uid) ?? '').filter(Boolean),
        };
      });

    const sourceId = cat.id;
    const catRest = omitKeys(cat as WorkRequestCategory & { workRequestStatuses?: string[] }, [
      'id',
      'activeWorkflowVersionId',
      'activeApprovalVersionId',
      'assetIds',
    ]);

    items.push({
      category: {
        ...catRest,
        sourceId,
        ...(cat.defaultDepartmentId ? { defaultDepartmentName: deptNameById.get(cat.defaultDepartmentId) ?? '' } : {}),
        ...(cat.defaultTeamId ? { defaultTeamName: teamNameById.get(cat.defaultTeamId) ?? '' } : {}),
      },
      statuses,
      workflowVersions,
      approvalRules: matchingRules,
      approvalVersions,
    });
  }

  return {
    schemaVersion: 1,
    app: 'VANTERA',
    exportedAt: new Date().toISOString(),
    items,
  };
}

export function parsePortableCategoryFile(rawJson: string): PortableCategoryExportFile {
  const parsed = JSON.parse(rawJson) as Partial<PortableCategoryExportFile>;
  if (!parsed || parsed.schemaVersion !== 1 || !Array.isArray(parsed.items) || parsed.items.length === 0) {
    throw new Error('Invalid VANTERA category configuration file.');
  }
  for (const item of parsed.items) {
    if (!item?.category?.name) {
      throw new Error('Each exported configuration item must include a category name.');
    }
  }
  return parsed as PortableCategoryExportFile;
}

export async function importCategoryConfigurations(
  bundle: PortableCategoryExportFile,
  mode: 'overwrite' | 'create_new',
  actor: UserProfile,
): Promise<{ importedCount: number; names: string[] }> {
  const [catSnap, deptSnap, teamSnap, userSnap, rulesSnap] = await Promise.all([
    getDocs(collection(db, 'workRequestCategories')),
    getDocs(collection(db, 'departments')),
    getDocs(collection(db, 'teams')),
    getDocs(collection(db, 'users')),
    getDocs(collection(db, 'approvalRules')),
  ]);

  const existingCats = catSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WorkRequestCategory, 'id'>) }));
  const deptIds = new Set(deptSnap.docs.map((d) => d.id));
  const deptIdByName = new Map<string, string>();
  deptSnap.docs.forEach((d) => deptIdByName.set(String(d.data()?.name ?? '').trim().toLowerCase(), d.id));

  const teamIds = new Set(teamSnap.docs.map((d) => d.id));
  const teamIdByName = new Map<string, string>();
  teamSnap.docs.forEach((d) => teamIdByName.set(String(d.data()?.name ?? '').trim().toLowerCase(), d.id));

  const userIds = new Set(userSnap.docs.map((d) => d.id));
  const userIdByEmail = new Map<string, string>();
  userSnap.docs.forEach((d) => {
    const em = String(d.data()?.email ?? '').trim().toLowerCase();
    if (em) userIdByEmail.set(em, d.id);
  });

  const existingRules: (Record<string, unknown> & { id: string })[] = rulesSnap.docs.map((d) => ({
    ...(d.data() as Record<string, unknown>),
    id: d.id,
  }));

  const resolveDeptId = (id?: string, name?: string): string => {
    if (id && deptIds.has(id)) return id;
    if (name) {
      const matched = deptIdByName.get(name.trim().toLowerCase());
      if (matched) return matched;
    }
    return '';
  };

  const resolveTeamId = (id?: string, name?: string): string => {
    if (id && teamIds.has(id)) return id;
    if (name) {
      const matched = teamIdByName.get(name.trim().toLowerCase());
      if (matched) return matched;
    }
    return '';
  };

  const nowIso = new Date().toISOString();
  const importedNames: string[] = [];

  for (const item of bundle.items) {
    const matchedCat = existingCats.find(
      (c) =>
        (item.category.code && c.code && c.code.toLowerCase() === item.category.code.toLowerCase()) ||
        c.name.trim().toLowerCase() === item.category.name.trim().toLowerCase(),
    );

    const isOverwrite = mode === 'overwrite' && Boolean(matchedCat);
    const targetCatRef = isOverwrite
      ? doc(db, 'workRequestCategories', matchedCat!.id)
      : doc(collection(db, 'workRequestCategories'));
    const targetCatId = targetCatRef.id;

    const resolvedName =
      !isOverwrite && matchedCat ? `${item.category.name} (Imported)` : item.category.name;

    const { defaultDepartmentName, defaultTeamName } = item.category;
    const catFields = omitKeys(item.category, ['sourceId', 'defaultDepartmentName', 'defaultTeamName']);

    const resolvedDeptId = resolveDeptId(catFields.defaultDepartmentId, defaultDepartmentName);
    const resolvedTeamId = resolveTeamId(catFields.defaultTeamId, defaultTeamName);

    // If overwriting, remove old category statuses & workflow/approval versions for clean replacement
    if (isOverwrite) {
      const [oldSt, oldWf, oldAp] = await Promise.all([
        getDocs(query(collection(db, 'workCategoryStatuses'), where('categoryId', '==', targetCatId))),
        getDocs(query(collection(db, 'workCategoryWorkflowVersions'), where('categoryId', '==', targetCatId))),
        getDocs(query(collection(db, 'workCategoryApprovalVersions'), where('categoryId', '==', targetCatId))),
      ]);
      const delBatch = writeBatch(db);
      oldSt.docs.forEach((d) => delBatch.delete(d.ref));
      oldWf.docs.forEach((d) => delBatch.delete(d.ref));
      oldAp.docs.forEach((d) => delBatch.delete(d.ref));
      await delBatch.commit();
    }

    // 1. Import statuses and build oldStatusId -> newStatusId map
    const statusIdMap = new Map<string, string>();
    const statusCodeMap = new Map<string, string>();
    for (const st of item.statuses ?? []) {
      const stRef = doc(collection(db, 'workCategoryStatuses'));
      const { sourceId, departmentName, teamName, ...stFields } = st;
      const stDept = resolveDeptId(stFields.departmentId, departmentName);
      const stTeam = resolveTeamId(stFields.teamId, teamName);
      await setDoc(stRef, {
        ...stFields,
        id: stRef.id,
        categoryId: targetCatId,
        ...(stDept ? { departmentId: stDept } : {}),
        ...(stTeam ? { teamId: stTeam } : {}),
        createdAt: nowIso,
        updatedAt: nowIso,
        createdBy: actor.uid,
      });
      statusIdMap.set(sourceId, stRef.id);
      if (stFields.statusCode) statusCodeMap.set(stFields.statusCode, stRef.id);
    }

    // 2. Import workflow versions and find published version
    let activeWorkflowVersionId: string | undefined;
    let activeWorkflowVersionNumber: number | undefined;
    for (const wf of item.workflowVersions ?? []) {
      const wfRef = doc(collection(db, 'workCategoryWorkflowVersions'));
      const { stepTeamNames, stepDepartmentNames } = wf;
      const wfFields = omitKeys(wf, ['sourceId', 'stepTeamNames', 'stepDepartmentNames']);
      const mappedSteps: WorkflowStep[] = (wfFields.steps ?? []).map((step) => {
        const mappedStatusId =
          statusIdMap.get(step.associatedStatusId) ??
          statusCodeMap.get(step.associatedStatusCode) ??
          step.associatedStatusId;
        const mappedDept = resolveDeptId(step.assignedDepartmentId, stepDepartmentNames?.[step.id]);
        const mappedTeam = resolveTeamId(step.responsibleTeamId, stepTeamNames?.[step.id]);
        const validPersonnel = (step.responsiblePersonnelUids ?? []).filter((uid) => userIds.has(uid));
        return {
          ...step,
          associatedStatusId: mappedStatusId,
          ...(mappedDept ? { assignedDepartmentId: mappedDept } : {}),
          ...(mappedTeam ? { responsibleTeamId: mappedTeam } : {}),
          responsiblePersonnelUids: validPersonnel,
        };
      });
      await setDoc(wfRef, {
        ...wfFields,
        id: wfRef.id,
        categoryId: targetCatId,
        steps: mappedSteps,
        createdAt: nowIso,
        updatedAt: nowIso,
        createdBy: actor.uid,
        ...(wfFields.state === 'Published'
          ? { publishedAt: nowIso, publishedBy: actor.uid, publishedByName: `${actor.firstName} ${actor.lastName}` }
          : {}),
      });
      if (wfFields.state === 'Published') {
        activeWorkflowVersionId = wfRef.id;
        activeWorkflowVersionNumber = wfFields.version;
      }
    }

    // 3. Import approval versions
    let activeApprovalVersionId: string | undefined;
    let activeApprovalVersionNumber: number | undefined;
    for (const ap of item.approvalVersions ?? []) {
      const apRef = doc(collection(db, 'workCategoryApprovalVersions'));
      const apFields = omitKeys(ap, ['sourceId']);
      await setDoc(apRef, {
        ...apFields,
        id: apRef.id,
        categoryId: targetCatId,
        createdAt: nowIso,
        updatedAt: nowIso,
        createdBy: actor.uid,
      });
      if (apFields.state === 'Published') {
        activeApprovalVersionId = apRef.id;
        activeApprovalVersionNumber = apFields.version;
      }
    }

    // 4. Save category document
    const catPayload = {
      ...catFields,
      id: targetCatId,
      name: resolvedName,
      defaultDepartmentId: resolvedDeptId,
      defaultTeamId: resolvedTeamId,
      ...(activeWorkflowVersionId ? { activeWorkflowVersionId, activeWorkflowVersionNumber } : {}),
      ...(activeApprovalVersionId ? { activeApprovalVersionId, activeApprovalVersionNumber } : {}),
      assetIds: isOverwrite ? (matchedCat?.assetIds ?? []) : [],
      updatedAt: serverTimestamp(),
      ...(isOverwrite ? {} : { createdAt: serverTimestamp(), createdBy: actor.uid }),
    };
    if (isOverwrite) {
      await updateDoc(targetCatRef, catPayload);
    } else {
      await setDoc(targetCatRef, catPayload);
    }

    // 5. Import approval rules
    for (const rule of item.approvalRules ?? []) {
      const resolvedApprovers = Array.from(
        new Set(
          rule.approverUids
            .map((uid, idx) => {
              if (userIds.has(uid)) return uid;
              const email = rule.approverEmails?.[idx]?.trim().toLowerCase();
              return email ? (userIdByEmail.get(email) ?? '') : '';
            })
            .filter(Boolean),
        ),
      );
      const existingRule = isOverwrite
        ? existingRules.find((r) => Array.isArray(r.categoryIds) && (r.categoryIds as string[]).includes(targetCatId))
        : undefined;
      const ruleRef = existingRule ? doc(db, 'approvalRules', existingRule.id) : doc(collection(db, 'approvalRules'));
      await setDoc(ruleRef, {
        id: ruleRef.id,
        name: rule.name,
        method: rule.method,
        autoCreateWorkOrder: rule.autoCreateWorkOrder,
        isActive: rule.isActive,
        version: rule.version ?? 1,
        categoryIds: [targetCatId],
        categoryNames: [resolvedName],
        approverUids: resolvedApprovers.length > 0 ? resolvedApprovers : [actor.uid],
        updatedAt: nowIso,
        ...(existingRule ? {} : { createdAt: nowIso }),
      });
    }

    importedNames.push(resolvedName);
  }

  await recordAuditLog({
    actorUid: actor.uid,
    actorName: `${actor.firstName} ${actor.lastName}`,
    action: 'IMPORT_CATEGORY_CONFIG',
    module: 'Work Requests',
    feature: 'Categories',
    targetRecordId: 'category_import',
    targetDisplayName: importedNames.join(', '),
    description: `Imported ${importedNames.length} category configuration(s): ${importedNames.join(', ')} (${mode})`,
  });

  return { importedCount: importedNames.length, names: importedNames };
}
