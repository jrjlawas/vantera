import { describe, expect, it } from 'vitest';
import {
  evaluateConditionGroup,
  evaluateLevelApprovalCompletion,
  resolveAvailableTransitions,
  resolveDepartmentStatusAssignment,
  resolveStageAssignment,
  selectEligibleDepartmentUsers,
  selectMatchingApprovalRules,
  validateStatusTransitionGate,
} from '@/services/operations/workflowEngineService';
import { UserProfile } from '@/types/auth';
import { CategoryApprovalLevel, CategoryApprovalRule, WorkflowStep, WorkflowTransition } from '@/types/work';

describe('Category Workflow & Approval Engine', () => {
  it('evaluates AND/OR condition groups across cost, priority, and custom fields', () => {
    const andGroup = {
      logic: 'AND' as const,
      rules: [
        { id: 'r1', field: 'priority' as const, operator: 'equals' as const, value: 'Critical' },
        { id: 'r2', field: 'estimatedCost' as const, operator: 'gt' as const, value: 50000 },
      ],
    };
    expect(evaluateConditionGroup(andGroup, { priority: 'Critical', estimatedCost: 75000 })).toBe(true);
    expect(evaluateConditionGroup(andGroup, { priority: 'Critical', estimatedCost: 20000 })).toBe(false);

    const orGroup = {
      logic: 'OR' as const,
      rules: [
        { id: 'r3', field: 'estimatedCost' as const, operator: 'between' as const, value: 5000, secondaryValue: 50000 },
        {
          id: 'r4',
          field: 'customField' as const,
          customFieldKey: 'urgentBypass',
          operator: 'equals' as const,
          value: 'yes',
        },
      ],
    };
    expect(evaluateConditionGroup(orGroup, { estimatedCost: 12000 })).toBe(true);
    expect(evaluateConditionGroup(orGroup, { estimatedCost: 100, customFields: { urgentBypass: 'yes' } })).toBe(true);
    expect(evaluateConditionGroup(orGroup, { estimatedCost: 100, customFields: { urgentBypass: 'no' } })).toBe(false);
  });

  it('selects matching conditional approval rules by cost tier and stage', () => {
    const rules: CategoryApprovalRule[] = [
      {
        id: 'low',
        name: 'Below 5k',
        code: 'LOW',
        stage: 'INITIAL_REQUEST',
        mode: 'HIERARCHY',
        priority: 1,
        conditionGroup: {
          logic: 'AND',
          rules: [{ id: 'c1', field: 'estimatedCost', operator: 'lt', value: 5000 }],
        },
        levels: [],
        rejectionBehavior: 'REJECT_REQUEST',
        allowSelfApproval: false,
        allowDelegation: true,
        isActive: true,
      },
      {
        id: 'high',
        name: 'Above 50k',
        code: 'HIGH',
        stage: 'INITIAL_REQUEST',
        mode: 'FIXED_WORKFLOW',
        priority: 2,
        conditionGroup: {
          logic: 'AND',
          rules: [{ id: 'c2', field: 'estimatedCost', operator: 'gt', value: 50000 }],
        },
        levels: [],
        rejectionBehavior: 'REJECT_REQUEST',
        allowSelfApproval: false,
        allowDelegation: true,
        isActive: true,
      },
    ];

    expect(selectMatchingApprovalRules(rules, 'INITIAL_REQUEST', { estimatedCost: 2500 }).map((r) => r.id)).toEqual(['low']);
    expect(selectMatchingApprovalRules(rules, 'INITIAL_REQUEST', { estimatedCost: 90000 }).map((r) => r.id)).toEqual(['high']);
    expect(selectMatchingApprovalRules(rules, 'WO_CREATION', { estimatedCost: 90000 })).toEqual([]);
  });

  it('resolves conditional workflow transitions and urgent branching', () => {
    const steps: WorkflowStep[] = [
      {
        id: 's1',
        stepName: 'Triage',
        sequence: 1,
        associatedStatusId: 'st1',
        associatedStatusName: 'Submitted',
        associatedStatusCode: 'SUBMITTED',
        responsiblePersonnelUids: [],
        requiredAction: 'Triage',
        approvalRequired: false,
        requiresRemarks: false,
        requiresAttachment: false,
        nextStepIds: ['s2'],
      },
      {
        id: 's2',
        stepName: 'Standard Queue',
        sequence: 2,
        associatedStatusId: 'st2',
        associatedStatusName: 'In Progress',
        associatedStatusCode: 'IN_PROGRESS',
        responsiblePersonnelUids: [],
        requiredAction: 'Process',
        approvalRequired: false,
        requiresRemarks: false,
        requiresAttachment: false,
        nextStepIds: [],
      },
      {
        id: 's3',
        stepName: 'Urgent Fast-Track',
        sequence: 3,
        associatedStatusId: 'st3',
        associatedStatusName: 'Urgent',
        associatedStatusCode: 'URGENT',
        responsiblePersonnelUids: [],
        requiredAction: 'Escalate immediately',
        approvalRequired: false,
        requiresRemarks: false,
        requiresAttachment: false,
        nextStepIds: [],
      },
    ];

    const transitions: WorkflowTransition[] = [
      {
        id: 't_urgent',
        fromStepId: 's1',
        toStepId: 's3',
        label: 'Route to Urgent',
        priority: 1,
        conditionGroup: {
          logic: 'AND',
          rules: [{ id: 'u1', field: 'priority', operator: 'equals', value: 'Critical' }],
        },
      },
      {
        id: 't_std',
        fromStepId: 's1',
        toStepId: 's2',
        label: 'Route to Standard',
        priority: 2,
      },
    ];

    const criticalTargets = resolveAvailableTransitions({ steps, transitions }, 's1', { priority: 'Critical' });
    expect(criticalTargets.map((t) => t.targetStep.id)).toEqual(['s3', 's2']);

    const lowTargets = resolveAvailableTransitions({ steps, transitions }, 's1', { priority: 'Low' });
    expect(lowTargets.map((t) => t.targetStep.id)).toEqual(['s2']);
  });

  it('enforces remarks, attachment, checklist, and approval transition gates', () => {
    expect(() =>
      validateStatusTransitionGate(
        { statusName: 'Completed', requiresRemarks: true },
        undefined,
        { remarks: '   ' },
      ),
    ).toThrow(/Remarks are required/);

    expect(() =>
      validateStatusTransitionGate(
        { statusName: 'Verified', requiresAttachment: true },
        undefined,
        { attachments: [] },
      ),
    ).toThrow(/attachment is required/);

    expect(() =>
      validateStatusTransitionGate(
        { statusName: 'Closed', requiresChecklist: true },
        undefined,
        { checklistCompleted: false },
      ),
    ).toThrow(/Checklist completion is required/);

    expect(() =>
      validateStatusTransitionGate(
        { statusName: 'Approved' },
        { stepName: 'Manager Gate', approvalRequired: true },
        { approvalGranted: false },
      ),
    ).toThrow(/Approval is required/);
  });

  it('evaluates parallel ALL_MUST_APPROVE vs ANY_ONE and rejection behavior', () => {
    const allLevel: CategoryApprovalLevel = {
      level: 1,
      label: 'Committee',
      approverUids: ['u1', 'u2', 'u3'],
      orderType: 'PARALLEL',
      completionRule: 'ALL_MUST_APPROVE',
    };
    expect(evaluateLevelApprovalCompletion(allLevel, ['u1', 'u2'], [])).toBe('Pending');
    expect(evaluateLevelApprovalCompletion(allLevel, ['u1', 'u2', 'u3'], [])).toBe('Approved');
    expect(evaluateLevelApprovalCompletion(allLevel, ['u1'], ['u2'])).toBe('Rejected');

    const anyLevel: CategoryApprovalLevel = {
      level: 1,
      label: 'Any Manager',
      approverUids: ['u1', 'u2'],
      orderType: 'PARALLEL',
      completionRule: 'ANY_ONE',
    };
    expect(evaluateLevelApprovalCompletion(anyLevel, [], [])).toBe('Pending');
    expect(evaluateLevelApprovalCompletion(anyLevel, ['u2'], [])).toBe('Approved');
  });

  it('resolves all stage assignment types including ORIGINAL_CREATOR and inactive-user fallback', () => {
    const mkUser = (uid: string, roleId: string, departmentId: string, status: UserProfile['status'] = 'Active', reportsToUid?: string): UserProfile => ({
      uid,
      firstName: uid,
      lastName: 'User',
      username: uid,
      email: `${uid}@vantera.test`,
      roleId,
      departmentId,
      reportsToUid,
      status,
      createdAt: '',
      updatedAt: '',
      createdBy: 'system',
    });

    const users: UserProfile[] = [
      mkUser('counter_1', 'counter_role', 'dept_sales', 'Active', 'mgr_1'),
      mkUser('counter_inactive', 'counter_role', 'dept_sales', 'Inactive'),
      mkUser('designer_1', 'designer_role', 'dept_design', 'Active'),
      mkUser('mgr_1', 'manager_role', 'dept_sales', 'Active'),
      mkUser('fallback_1', 'supervisor_role', 'dept_sales', 'Active'),
    ];

    const baseStep: WorkflowStep = {
      id: 'st_review',
      stepName: 'Design Review',
      sequence: 2,
      associatedStatusId: 's2',
      associatedStatusName: 'For Review',
      associatedStatusCode: 'FOR_REVIEW',
      responsiblePersonnelUids: [],
      requiredAction: 'Review design',
      approvalRequired: false,
      requiresRemarks: false,
      requiresAttachment: false,
      nextStepIds: [],
    };

    // D. Original Creator (Active) -> resolves to counter_1
    const orig = resolveStageAssignment(
      { ...baseStep, assignmentType: 'ORIGINAL_CREATOR', fallbackUserId: 'fallback_1' },
      { originCounterUserId: 'counter_1' },
      users,
    );
    expect(orig.userIds).toEqual(['counter_1']);

    // D. Original Creator (Inactive) -> falls back to fallback_1
    const origFallback = resolveStageAssignment(
      { ...baseStep, assignmentType: 'ORIGINAL_CREATOR', fallbackUserId: 'fallback_1' },
      { originCounterUserId: 'counter_inactive' },
      users,
    );
    expect(origFallback.userIds).toEqual(['fallback_1']);

    // B. Role-Based
    expect(
      resolveStageAssignment({ ...baseStep, assignmentType: 'ROLE_BASED', assignedRoleId: 'designer_role' }, {}, users).userIds,
    ).toEqual(['designer_1']);

    // C. Previous Stage Actor
    expect(
      resolveStageAssignment({ ...baseStep, assignmentType: 'PREVIOUS_STAGE_ACTOR' }, { previousStageActorUid: 'designer_1' }, users).userIds,
    ).toEqual(['designer_1']);

    // E. Department-Based
    expect(
      resolveStageAssignment({ ...baseStep, assignmentType: 'DEPARTMENT_BASED', assignedDepartmentId: 'dept_design' }, {}, users).userIds,
    ).toEqual(['designer_1']);

    // F. Work Order Assignee
    expect(
      resolveStageAssignment({ ...baseStep, assignmentType: 'WORK_ORDER_ASSIGNEE' }, { assignedPersonnelUids: ['designer_1'] }, users).userIds,
    ).toEqual(['designer_1']);

    // G. Manager / Approver
    expect(
      resolveStageAssignment({ ...baseStep, assignmentType: 'MANAGER_APPROVER' }, { originCounterUserId: 'counter_1' }, users).userIds,
    ).toEqual(['mgr_1']);
  });

  it('handles department-based Random/Automatic, Default Assignee, Original Creator, and No Available Personnel (Scenarios A, B, C, E)', () => {
    const mkUser = (uid: string, departmentId: string, teamId: string, status: UserProfile['status'] = 'Active'): UserProfile => ({
      uid,
      firstName: uid,
      lastName: 'User',
      username: uid,
      email: `${uid}@vantera.test`,
      roleId: 'staff',
      departmentId,
      teamId,
      status,
      createdAt: '',
      updatedAt: '',
      createdBy: 'system',
    });

    const users: UserProfile[] = [
      mkUser('counter_a', 'dept_sc', 'team_sc', 'Active'),
      mkUser('designer_1', 'dept_creative', 'team_design', 'Active'),
      mkUser('designer_2', 'dept_creative', 'team_design', 'Active'),
      mkUser('designer_inactive', 'dept_creative', 'team_design', 'Inactive'),
      mkUser('qa_lead', 'dept_qa', 'team_qa', 'Active'),
    ];

    // Scenario A: Random / Automatic from Creative Team
    expect(selectEligibleDepartmentUsers(users, { departmentId: 'dept_creative', teamId: 'team_design' }).map((u) => u.uid)).toEqual([
      'designer_1',
      'designer_2',
    ]);
    const randPick = resolveDepartmentStatusAssignment(
      { departmentId: 'dept_creative', teamId: 'team_design', assignmentMethod: 'RANDOM_AUTOMATIC' },
      {},
      users,
      () => 0.75,
    );
    expect(randPick.userIds).toEqual(['designer_2']);

    // Scenario B: Default Assignee (QA Lead)
    const defPick = resolveDepartmentStatusAssignment(
      { departmentId: 'dept_qa', teamId: 'team_qa', assignmentMethod: 'DEFAULT_ASSIGNEE', defaultAssigneeUid: 'qa_lead' },
      {},
      users,
    );
    expect(defPick.userIds).toEqual(['qa_lead']);

    // Scenario C: Original Request Creator
    const origPick = resolveDepartmentStatusAssignment(
      { assignmentMethod: 'ORIGINAL_CREATOR' },
      { originCounterUserId: 'counter_a' },
      users,
    );
    expect(origPick.userIds).toEqual(['counter_a']);

    // Scenario E: No Eligible Active Personnel -> stays unassigned with reason
    const noAvail = resolveDepartmentStatusAssignment(
      { departmentId: 'dept_empty', teamId: 'team_empty', assignmentMethod: 'RANDOM_AUTOMATIC' },
      {},
      users,
    );
    expect(noAvail.userIds).toEqual([]);
    expect(noAvail.unassignedReason).toMatch(/No eligible active personnel/);

    // Least-Loaded Random: designer_1 has 4 active tasks, designer_2 has 1 -> picks designer_2
    const leastLoaded = resolveDepartmentStatusAssignment(
      { departmentId: 'dept_creative', teamId: 'team_design', assignmentMethod: 'RANDOM_AUTOMATIC' },
      {},
      users,
      () => 0,
      { designer_1: 4, designer_2: 1 },
    );
    expect(leastLoaded.userIds).toEqual(['designer_2']);
  });
});
