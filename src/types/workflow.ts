import { TimestampLike } from './common';

export type StatusClassification =
  | 'Draft'
  | 'Submitted'
  | 'Pending Approval'
  | 'Approved'
  | 'Rejected'
  | 'Assigned'
  | 'In Progress'
  | 'On Hold'
  | 'Under Review'
  | 'For Verification'
  | 'Completed'
  | 'Cancelled'
  | 'Custom';

export type StatusAssignmentMethod =
  | 'RANDOM_AUTOMATIC'
  | 'DEFAULT_ASSIGNEE'
  | 'MANUAL'
  | 'ORIGINAL_CREATOR'
  | 'PREVIOUS_ASSIGNEE';

export interface WorkCategoryStatus {
  id: string;
  categoryId: string;
  statusName: string;
  statusCode: string;
  description: string;
  color: string;
  icon: string;
  sequenceNumber: number;
  classification: StatusClassification;
  departmentId?: string;
  teamId?: string;
  assignmentMethod?: StatusAssignmentMethod;
  defaultAssigneeUid?: string;
  requiresApproval?: boolean;
  allowManualReassignment?: boolean;
  isInitial: boolean;
  isFinal: boolean;
  isSuccessfulCompletion: boolean;
  isCancelled: boolean;
  requiresRemarks: boolean;
  requiresAttachment: boolean;
  requiresChecklist: boolean;
  notifyAssigned: boolean;
  notifyRequester: boolean;
  isActive: boolean;
  createdAt?: TimestampLike | string;
  updatedAt?: TimestampLike | string;
  createdBy?: string;
}

export type WorkflowVersionState = 'Draft' | 'Published' | 'Archived';

export type WorkflowConditionField =
  | 'categoryId'
  | 'priority'
  | 'requesterDepartmentId'
  | 'assignedDepartmentId'
  | 'estimatedCost'
  | 'actualCost'
  | 'assetId'
  | 'workType'
  | 'approvalResult'
  | 'customField';

export type WorkflowConditionOperator =
  | 'equals'
  | 'not_equals'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'between'
  | 'contains'
  | 'in';

export interface WorkflowConditionRule {
  id: string;
  field: WorkflowConditionField;
  customFieldKey?: string;
  operator: WorkflowConditionOperator;
  value: string | number | string[];
  secondaryValue?: number;
}

export interface WorkflowConditionGroup {
  logic: 'AND' | 'OR';
  rules: WorkflowConditionRule[];
}

export type EscalationActionType = 'notify_manager' | 'reassign_coordinator' | 'auto_escalate_priority' | 'notify_admin';

export type StageAssignmentType =
  | 'FIXED_USER'
  | 'ROLE_BASED'
  | 'PREVIOUS_STAGE_ACTOR'
  | 'ORIGINAL_CREATOR'
  | 'DEPARTMENT_BASED'
  | 'WORK_ORDER_ASSIGNEE'
  | 'MANAGER_APPROVER';

export type WorkflowResponsibility =
  | 'Service Counter Personnel'
  | 'Work Request Evaluator'
  | 'Work Request Approver'
  | 'Work Order Manager'
  | 'Designer'
  | 'Design Reviewer'
  | 'Design Approver'
  | 'Quality Assurance Personnel'
  | 'Releasing Personnel'
  | 'Workflow Administrator';

export type WorkflowTaskStatus =
  | 'Pending'
  | 'In Progress'
  | 'Submitted'
  | 'For Review'
  | 'Approved'
  | 'Revision Requested'
  | 'Rejected'
  | 'Reassigned'
  | 'Cancelled'
  | 'Completed';

export type WorkOrderCreationCondition = 'AFTER_APPROVAL' | 'ON_SUBMIT' | 'AT_STEP' | 'MANUAL';

export interface WorkflowStep {
  id: string;
  stepName: string;
  sequence: number;
  associatedStatusId: string;
  associatedStatusName: string;
  associatedStatusCode: string;
  woCreationCondition?: WorkOrderCreationCondition;
  assignmentType?: StageAssignmentType;
  assignedRoleId?: string;
  assignedDepartmentId?: string;
  responsibility?: WorkflowResponsibility;
  fallbackAssignmentType?: StageAssignmentType;
  fallbackUserId?: string;
  isDesignStage?: boolean;
  isDesignReviewStage?: boolean;
  requiresDesignApproval?: boolean;
  allowDesignerSelfApproval?: boolean;
  rejectionBehavior?: 'CANCEL_WO' | 'RETURN_EVALUATION' | 'CUSTOM_STEP';
  responsibleTeamId?: string;
  responsiblePersonnelUids: string[];
  requiredAction: string;
  approvalRequired: boolean;
  approvalStage?: ApprovalStage;
  requiresRemarks: boolean;
  requiresAttachment: boolean;
  slaHours?: number;
  escalationRule?: {
    enabled: boolean;
    action: EscalationActionType;
    targetUid?: string;
    notifyUids?: string[];
  };
  autoActions?: {
    autoAssignCoordinator?: boolean;
    autoCreateWorkOrder?: boolean;
    notifyRequester?: boolean;
    notifyAssigned?: boolean;
  };
  nextStepIds: string[];
  position?: { x: number; y: number };
}

export interface WorkflowTransition {
  id: string;
  fromStepId: string;
  toStepId: string;
  label: string;
  requiresApproval?: boolean;
  conditionGroup?: WorkflowConditionGroup;
  priority: number;
}

export interface WorkCategoryWorkflowVersion {
  id: string;
  categoryId: string;
  workType?: string;
  name: string;
  version: number;
  state: WorkflowVersionState;
  steps: WorkflowStep[];
  transitions: WorkflowTransition[];
  publishedAt?: TimestampLike | string;
  publishedBy?: string;
  publishedByName?: string;
  createdAt: TimestampLike | string;
  updatedAt: TimestampLike | string;
  createdBy: string;
}

export type ApprovalMode = 'SYSTEM' | 'HIERARCHY' | 'FIXED_WORKFLOW';
export type ApprovalOrderType = 'SEQUENTIAL' | 'PARALLEL';
export type ApprovalCompletionRule = 'ALL_MUST_APPROVE' | 'ANY_ONE';
export type ApprovalStage =
  | 'INITIAL_REQUEST'
  | 'WO_CREATION'
  | 'COST_BUDGET'
  | 'ADDITIONAL_WORK'
  | 'CHANGE_OF_SCOPE'
  | 'COMPLETION'
  | 'CUSTOM';

export interface CategoryApprovalLevel {
  level: number;
  label: string;
  approverUids: string[];
  roleId?: string;
  departmentId?: string;
  orderType: ApprovalOrderType;
  completionRule: ApprovalCompletionRule;
  requiredCount?: number;
  slaHours?: number;
  requiresRemarks?: boolean;
}

export interface CategoryApprovalRule {
  id: string;
  name: string;
  code: string;
  stage: ApprovalStage;
  mode: ApprovalMode;
  priority: number;
  conditionGroup?: WorkflowConditionGroup;
  levels: CategoryApprovalLevel[];
  rejectionBehavior: 'REJECT_REQUEST' | 'RETURN_FOR_REVISION' | 'CUSTOM_STEP';
  allowSelfApproval: boolean;
  allowDelegation: boolean;
  delegationMaxDays?: number;
  escalationEnabled?: boolean;
  escalationHours?: number;
  escalationTargetUid?: string;
  autoCreateWorkOrder?: boolean;
  isActive: boolean;
}

export interface WorkCategoryApprovalVersion {
  id: string;
  categoryId: string;
  name: string;
  version: number;
  state: WorkflowVersionState;
  rules: CategoryApprovalRule[];
  publishedAt?: TimestampLike | string;
  publishedBy?: string;
  publishedByName?: string;
  createdAt: TimestampLike | string;
  updatedAt: TimestampLike | string;
  createdBy: string;
}

export type AssignmentMethod = 'CATEGORY_DEFAULT' | 'WORKFLOW_STEP' | 'DYNAMIC' | 'MANUAL';
export type DynamicAssignmentStrategy =
  | 'REQUESTER_DEPARTMENT_TEAM'
  | 'SPECIALIZATION'
  | 'LOWEST_WORKLOAD'
  | 'CATEGORY_COORDINATOR'
  | 'DEPARTMENT_OWNERSHIP';

export interface WorkflowAssignmentRule {
  id: string;
  categoryId: string;
  name: string;
  strategy: DynamicAssignmentStrategy;
  priority: number;
  targetDepartmentId?: string;
  targetTeamId?: string;
  targetPersonnelUids: string[];
  requiredSpecializations?: string[];
  conditionGroup?: WorkflowConditionGroup;
  isActive: boolean;
  createdAt?: TimestampLike | string;
  updatedAt?: TimestampLike | string;
}

export interface ReassignmentHistoryEntry {
  previousPersonnelUids: string[];
  previousTeamId?: string;
  newPersonnelUids: string[];
  newTeamId?: string;
  assignedByUid: string;
  assignedByName: string;
  assignmentType: 'Manual' | 'Automatic';
  remarks?: string;
  timestamp: string;
}

export interface WorkAssignment {
  id: string;
  recordType: 'workRequest' | 'workOrder';
  recordId: string;
  categoryId: string;
  workflowInstanceId?: string;
  stepId?: string;
  assignedPersonnelUids: string[];
  assignedTeamId?: string;
  assignedDepartmentId?: string;
  assignmentType: 'Manual' | 'Automatic';
  assignedByUid: string;
  assignedByName: string;
  remarks?: string;
  status: 'Active' | 'Reassigned' | 'Completed';
  history: ReassignmentHistoryEntry[];
  assignedAt: TimestampLike | string;
  updatedAt: TimestampLike | string;
}

export interface WorkWorkflowStepProgress {
  stepId: string;
  stepName: string;
  statusName: string;
  statusCode: string;
  state: 'Completed' | 'Current' | 'Pending' | 'Rejected' | 'Returned' | 'Skipped' | 'Cancelled';
  responsiblePersonnelUids: string[];
  responsibleTeamId?: string;
  startedAt?: string;
  completedAt?: string;
  durationMinutes?: number;
  remarks?: string;
  actorName?: string;
}

export interface WorkWorkflowInstance {
  id: string;
  recordType: 'workRequest' | 'workOrder';
  recordId: string;
  recordNumber: string;
  categoryId: string;
  categoryName: string;
  originCounterUserId?: string;
  originCounterUserName?: string;
  originTransactionId?: string;
  originalWorkRequestId?: string;
  workOrderId?: string;
  workflowVersionId: string;
  workflowVersionNumber: number;
  approvalVersionId?: string;
  approvalVersionNumber?: number;
  currentStepId: string;
  currentStepName: string;
  currentStatusId: string;
  currentStatusName: string;
  currentStatusCode: string;
  assignedTeamId?: string;
  assignedPersonnelUids: string[];
  previousStageActorUid?: string;
  designApproved?: boolean;
  currentDesignVersion?: number;
  stepProgress: WorkWorkflowStepProgress[];
  slaDueAt?: string;
  isSlaBreached?: boolean;
  state: 'Active' | 'Pending Approval' | 'Completed' | 'Rejected' | 'Cancelled';
  createdAt: TimestampLike | string;
  updatedAt: TimestampLike | string;
}

export interface WorkWorkflowHistoryEntry {
  id: string;
  workflowInstanceId: string;
  recordType: 'workRequest' | 'workOrder';
  recordId: string;
  categoryId: string;
  fromStepName?: string;
  toStepName: string;
  fromStatusName?: string;
  toStatusName: string;
  action: string;
  actorUid: string;
  actorName: string;
  remarks?: string;
  attachments?: string[];
  durationMinutes?: number;
  timestamp: TimestampLike | string;
}

export interface WorkDelegation {
  id: string;
  approvalInstanceId: string;
  workRequestId: string;
  fromUid: string;
  fromName: string;
  toUid: string;
  toName: string;
  reason?: string;
  validFrom: string;
  validUntil: string;
  isActive: boolean;
  createdAt: TimestampLike | string;
}

export interface WorkflowEscalation {
  id: string;
  workflowInstanceId?: string;
  approvalInstanceId?: string;
  recordType: 'workRequest' | 'workOrder';
  recordId: string;
  categoryId: string;
  reason: string;
  actionTaken: EscalationActionType;
  escalatedToUid?: string;
  triggeredByUid: string;
  triggeredByName: string;
  createdAt: TimestampLike | string;
}

export type WorkflowNotificationEvent =
  | 'WORK_REQUEST_SUBMITTED'
  | 'APPROVAL_REQUIRED'
  | 'APPROVAL_COMPLETED'
  | 'APPROVAL_REJECTED'
  | 'WORK_ASSIGNED'
  | 'WORK_REASSIGNED'
  | 'STATUS_CHANGED'
  | 'WORK_RETURNED_FOR_REVISION'
  | 'ADDITIONAL_INFO_REQUESTED'
  | 'SLA_APPROACHING'
  | 'SLA_BREACHED'
  | 'WORK_COMPLETED'
  | 'WORK_CANCELLED';

export interface CategoryNotificationConfig {
  enabledEvents: WorkflowNotificationEvent[];
  slaWarningHoursBefore?: number;
  sendInApp: boolean;
  sendChannelNotice?: boolean;
  targetChannelId?: string;
}

export interface WorkflowTask {
  id: string;
  workRequestId?: string;
  workOrderId?: string;
  recordNumber: string;
  workflowInstanceId: string;
  workflowStageId: string;
  workflowStageName: string;
  assignedUserId: string;
  assignedUserName: string;
  assignedRole?: string;
  assignmentType: StageAssignmentType;
  status: WorkflowTaskStatus;
  assignedDate: string;
  dueDate?: string;
  completedDate?: string;
  actionTaken?: string;
  remarks?: string;
  attachments?: string[];
  previousAssigneeUid?: string;
  reassignmentHistory: ReassignmentHistoryEntry[];
  createdAt: TimestampLike | string;
  updatedAt: TimestampLike | string;
}

export interface DesignSubmission {
  id: string;
  workOrderId: string;
  workRequestId?: string;
  workOrderNumber: string;
  workflowInstanceId: string;
  workflowTaskId?: string;
  versionNumber: number;
  revisionCycle: number;
  fileUrl: string;
  fileName?: string;
  remarks: string;
  submittedByUid: string;
  submittedByName: string;
  submittedAt: string;
  status: 'Submitted' | 'Approved' | 'Revision Requested' | 'Rejected';
  reviewedByUid?: string;
  reviewedByName?: string;
  reviewedAt?: string;
  reviewRemarks?: string;
  rejectionReason?: string;
  createdAt: TimestampLike | string;
  updatedAt: TimestampLike | string;
}
