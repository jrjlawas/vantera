import { describe, expect, it } from 'vitest';
import {
  evaluateConditionGroup,
  evaluateLevelApprovalCompletion,
  resolveAvailableTransitions,
  selectMatchingApprovalRules,
  validateStatusTransitionGate,
} from '@/services/operations/workflowEngineService';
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
});
