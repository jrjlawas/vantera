import { TimestampLike } from './common';
import { CategoryNotificationConfig } from './workflow';

export * from './workflow';

export type WorkRequestStatus =
  | 'Draft'
  | 'Submitted'
  | 'Under Review'
  | 'Pending Information'
  | 'Revision Required'
  | 'Resubmitted'
  | 'Pending Approval'
  | 'Partially Approved'
  | 'Approved'
  | 'Rejected'
  | 'Cancelled'
  | 'Converted to Work Order'
  | 'Closed';

export type WorkOrderStatus = string;

export type PriorityLevel = 'Low' | 'Medium' | 'High' | 'Critical' | (string & {});

export type PaymentStatus =
  | 'Unpaid'
  | 'Pending'
  | 'Paid'
  | 'Fully Paid'
  | 'Partially Paid'
  | 'Failed'
  | 'Cancelled'
  | 'Refunded'
  | 'Partially Refunded';

export type PaymentMethod = 'Cash' | 'Online Payment';

export interface WorkRequestCategory {
  id: string;
  name: string;
  code?: string;
  description: string;
  icon?: string;
  color?: string;
  defaultDepartmentId?: string;
  defaultTeamId?: string;
  defaultPersonnelUids?: string[];
  coordinatorUid?: string;
  defaultPriority?: PriorityLevel;
  allowedPriorities?: PriorityLevel[];
  workOrderPolicy: 'Manual' | 'AutomaticAfterApproval' | 'DirectCreation';
  allowDirectWorkRequest?: boolean;
  allowDirectWorkOrder?: boolean;
  activeWorkflowVersionId?: string;
  activeWorkflowVersionNumber?: number;
  activeApprovalVersionId?: string;
  activeApprovalVersionNumber?: number;
  notificationConfig?: CategoryNotificationConfig;
  assetIds?: string[];
  isActive: boolean;
  subcategories: { id: string; name: string; isActive: boolean }[];
}

export interface ServiceRequestItem {
  id: string;
  categoryId: string;
  categoryName: string;
  title: string;
  description: string;
  estimatedCost?: number;
  serviceFee?: number;
  quantity?: number;
  priority?: PriorityLevel;
  fileLink?: string;
  assetId?: string;
  assetNameSnapshot?: string;
  approvalStatus?: 'Pending' | 'Approved' | 'Rejected';
  approvalTag?: string;
  dynamicData: Record<string, unknown>;
  linkedWorkOrderId?: string;
  linkedWorkOrderNumber?: string;
}

export interface WorkRequest {
  id: string;
  requestNumber: string;
  title: string;
  description: string;
  categoryId: string;
  categoryName: string;
  subcategoryId?: string;
  priority: PriorityLevel;
  status: WorkRequestStatus;
  source: 'Internal' | 'External' | 'Service Counter';
  requesterUid?: string;
  requesterName: string;
  requesterEmail?: string;
  departmentId?: string;
  teamId?: string;
  assignedDepartmentId?: string;
  assignedTeamId?: string;
  assetId?: string;
  assetNameSnapshot?: string;
  quantity?: number;
  location?: {
    building?: string;
    floor?: string;
    room?: string;
    notes?: string;
  };
  estimatedCost?: number;
  dueDate?: string;
  formVersionId?: string;
  dynamicData: Record<string, unknown>;
  serviceItems?: ServiceRequestItem[];
  fieldSnapshots?: Record<string, unknown>;
  internalRemarks?: string;
  rejectionReason?: string;
  rejectedByUid?: string;
  rejectedByName?: string;
  rejectedAt?: TimestampLike | string;
  returnedToCreator?: boolean;
  clarificationNotes?: string;
  attachmentLink?: string;
  resubmittedAt?: TimestampLike | string;
  approvalStatus: 'Not Required' | 'Pending' | 'Partially Approved' | 'Approved' | 'Rejected';
  approvalTag?: string;
  approvalInstanceId?: string;
  workflowInstanceId?: string;
  workflowVersionId?: string;
  workflowVersionNumber?: number;
  categoryStatusId?: string;
  categoryStatusCode?: string;
  assignedPersonnelUids?: string[];
  paymentStatus: PaymentStatus;
  serviceCounterTransactionId?: string;
  originCounterUserId?: string;
  originCounterUserName?: string;
  originTransactionId?: string;
  originalWorkRequestId?: string;
  linkedWorkOrderId?: string;
  linkedWorkOrderNumber?: string;
  linkedWorkOrders?: { workOrderId: string; workOrderNumber: string; serviceItemId?: string; title?: string }[];
  publicTrackingTokenHash?: string;
  revisionNumber: number;
  createdAt: TimestampLike | string;
  updatedAt: TimestampLike | string;
  createdBy: string;
}

export interface WorkOrder {
  id: string;
  workOrderNumber: string;
  title: string;
  description: string;
  categoryId: string;
  categoryName: string;
  workType?: string;
  priority: PriorityLevel;
  status: WorkOrderStatus;
  source: 'Converted' | 'Direct';
  linkedWorkRequestId?: string;
  linkedWorkRequestNumber?: string;
  originCounterUserId?: string;
  originCounterUserName?: string;
  originTransactionId?: string;
  originalWorkRequestId?: string;
  departmentId?: string;
  teamId?: string;
  supervisorUid?: string;
  technicianUids: string[];
  assetId?: string;
  assetNameSnapshot?: string;
  quantity?: number;
  location?: {
    building?: string;
    floor?: string;
    room?: string;
  };
  instructions?: string;
  startDate?: string;
  targetCompletionDate?: string;
  actualCompletionDate?: string;
  progressPercent: number;
  tasks: { id: string; title: string; completed: boolean; completedBy?: string }[];
  laborTotal: number;
  materialsTotal: number;
  expensesTotal: number;
  totalCost: number;
  formVersionId?: string;
  dynamicData: Record<string, unknown>;
  completionNotes?: string;
  verifiedBy?: string;
  verifiedAt?: TimestampLike | string;
  workflowInstanceId?: string;
  workflowVersionId?: string;
  workflowVersionNumber?: number;
  categoryStatusId?: string;
  categoryStatusCode?: string;
  createdAt: TimestampLike | string;
  updatedAt: TimestampLike | string;
  createdBy: string;
}

export interface ServiceCounterTransaction {
  id: string;
  transactionNumber: string;
  idempotencyKey: string;
  customerType: 'Individual' | 'Company';
  customerName: string;
  companyName?: string;
  contactNumber: string;
  emailAddress?: string;
  customerReferenceNumber?: string;
  pickupDate?: string;
  categoryId: string;
  categoryName: string;
  serviceFee: number;
  discount: number;
  totalAmount: number;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  paymentReference?: string;
  amountReceived?: number;
  amountPaid?: number;
  balanceDue?: number;
  changeAmount?: number;
  receivedByUid: string;
  receivedByName: string;
  linkedWorkRequestId: string;
  linkedWorkRequestNumber: string;
  publicTrackingToken?: string;
  status: 'Active' | 'Cancelled' | 'Refunded';
  createdAt: TimestampLike | string;
  updatedAt: TimestampLike | string;
}

export interface PaymentGatewayConfig {
  id: string;
  gatewayName: string;
  providerType: 'HTTP_API' | 'HOSTED_CHECKOUT';
  apiBaseUrl: string;
  endpoint: string;
  httpMethod: 'POST' | 'PUT';
  contentType: 'application/json' | 'application/x-www-form-urlencoded';
  authenticationType: 'NONE' | 'API_KEY' | 'BEARER' | 'BASIC';
  merchantId: string;
  currency: string;
  successCallbackUrl?: string;
  returnUrl?: string;
  webhookUrl?: string;
  environment: 'Sandbox' | 'Production';
  enabled: boolean;
  secretRef?: string; // Reference name in Secret Manager, never raw secret
  lastTestAt?: TimestampLike | string;
  lastTestStatus?: 'Success' | 'Failed';
  lastError?: string;
}

export interface Asset {
  id: string;
  assetTag: string;
  name: string;
  categoryId: string;
  categoryName: string;
  status: 'Active' | 'In Maintenance' | 'Retired' | 'Disposed' | 'Deactivated';
  locationId?: string;
  locationName?: string;
  departmentId?: string;
  assignedEmployeeUid?: string;
  serialNumber?: string;
  manufacturer?: string;
  model?: string;
  purchaseDate?: string;
  warrantyExpiry?: string;
  notes?: string;
  createdAt: TimestampLike | string;
  updatedAt: TimestampLike | string;
}
