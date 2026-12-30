import { TimestampLike } from './common';

export type DynamicFieldType =
  | 'short_text'
  | 'long_text'
  | 'number'
  | 'decimal'
  | 'currency'
  | 'dropdown'
  | 'multi_select'
  | 'radio'
  | 'checkbox'
  | 'toggle'
  | 'date'
  | 'time'
  | 'datetime'
  | 'email'
  | 'phone'
  | 'url'
  | 'file_upload'
  | 'image_upload'
  | 'reference'
  | 'calculated';

export type FieldLifecycleStatus = 'DRAFT' | 'ACTIVE' | 'DEPRECATED' | 'ARCHIVED';

export type SensitivityLevel = 'PUBLIC' | 'INTERNAL' | 'CONFIDENTIAL' | 'RESTRICTED';

export interface ReportingPolicy {
  reportable: boolean;
  filterable: boolean;
  groupable: boolean;
  exportable: boolean;
  sensitivity: SensitivityLevel;
}

export interface DynamicFieldDefinition {
  id: string;
  fieldKey: string;
  label: string;
  description?: string;
  placeholder?: string;
  fieldType: DynamicFieldType;
  required: boolean;
  defaultValue?: unknown;
  options?: { label: string; value: string }[];
  validation?: {
    min?: number;
    max?: number;
    minLength?: number;
    maxLength?: number;
    pattern?: string;
  };
  referenceConfig?: {
    sourceModule: 'departments' | 'users' | 'teams' | 'assets' | 'locations';
    displayField: string;
    secondaryDisplayField?: string;
    searchableFields: string[];
    multiSelect: boolean;
    activeOnly: boolean;
  };
  calculatedConfig?: {
    operation: 'ADD' | 'SUBTRACT' | 'MULTIPLY' | 'DIVIDE' | 'PERCENTAGE' | 'DATE_DIFF' | 'SUM' | 'AVERAGE';
    sourceFieldKeys: string[];
    outputType: 'number' | 'decimal' | 'currency';
    decimalPrecision: number;
    rounding: 'HALF_UP' | 'FLOOR' | 'CEIL';
    currencyCode?: string;
    recalculationPolicy: 'REAL_TIME' | 'WORKFLOW_EVENT' | 'FIXED_SNAPSHOT';
  };
  uploadConfig?: {
    allowedFormats: string[];
    maxFileSizeMb: number;
    maxFileCount: number;
    multiple: boolean;
  };
  reportingPolicy: ReportingPolicy;
  currentVersion: number;
  status: FieldLifecycleStatus;
  isGlobal: boolean;
  createdAt: TimestampLike | string;
  updatedAt: TimestampLike | string;
  createdBy: string;
}

export type WorkOrderStatusCategory = 'Pending' | 'In Progress' | 'Completed' | 'Closed';

export interface WorkOrderStatusOption {
  id: string;
  label: string;
  category: WorkOrderStatusCategory;
  isActive: boolean;
}

export interface ServiceCounterFieldConfig {
  showCustomerType: boolean;
  showCustomerName?: boolean;
  showCompanyName: boolean;
  showContactNumber: boolean;
  showEmailAddress: boolean;
  showCustomerReference: boolean;
  showPickupDate?: boolean;
  showRequestDescription?: boolean;
  showServiceCategory: boolean;
  showServiceAsset?: boolean;
  showServiceSummary: boolean;
  showServiceDetails: boolean;
  allowMultipleServiceItems: boolean;
  showItemQuantity?: boolean;
  showItemPriority?: boolean;
  showItemFileLink?: boolean;
  showItemFee: boolean;
  showDiscount: boolean;
  showTotalDue?: boolean;
  showPaymentMethod?: boolean;
  allowOnlinePayment: boolean;
}

export interface AssetFieldConfig {
  showCategory: boolean;
  showStatus: boolean;
  showLocation: boolean;
  showSerialNumber: boolean;
  showManufacturer: boolean;
  showModel: boolean;
  showNotes: boolean;
  showAssetTagColumn?: boolean;
  showNameColumn?: boolean;
  showCategoryColumn?: boolean;
  showLocationColumn?: boolean;
  showSerialNumberColumn?: boolean;
  showManufacturerColumn?: boolean;
  showModelColumn?: boolean;
  showStatusColumn?: boolean;
}

export interface DynamicFormVersion {
  id: string;
  targetModule: 'work_requests' | 'work_orders' | 'service_counter' | 'assets';
  categoryId?: string; // null/undefined for global form
  versionNumber: number;
  status: 'Draft' | 'Validation' | 'Pending Review' | 'Published' | 'Archived';
  showLocationSection: boolean;
  visibleLocationFields: ('building' | 'floor' | 'room' | 'notes')[];
  showEstimatedCost?: boolean;
  hiddenFieldIds?: string[];
  executionFields?: {
    showProgressSlider: boolean;
    showLaborCost: boolean;
    showMaterialsCost: boolean;
    showExpensesCost: boolean;
    showCompletionNotes: boolean;
  };
  workOrderStatuses?: WorkOrderStatusOption[];
  serviceCounterFields?: ServiceCounterFieldConfig;
  assetFields?: AssetFieldConfig;
  sections: {
    id: string;
    title: string;
    description?: string;
    order: number;
    fields: {
      fieldId: string;
      fieldVersion: number;
      order: number;
      conditionalVisibility?: {
        dependsOnFieldKey: string;
        operator: 'equals' | 'not_equals' | 'is_not_empty';
        value?: string;
      };
    }[];
  }[];
  createdAt: TimestampLike | string;
  publishedAt?: TimestampLike | string;
  createdBy: string;
}

export interface ReferenceDependencyRule {
  id: string;
  targetFieldKey: string;
  logicOperator: 'AND' | 'OR';
  conditions: {
    parentFieldKey: string;
    sourceProperty: string;
    operator: 'EQUALS' | 'NOT_EQUALS' | 'IN' | 'NOT_IN' | 'CONTAINS' | 'IS_EMPTY' | 'IS_NOT_EMPTY';
    compareValue?: string;
  }[];
  version: number;
  status: 'Draft' | 'Published' | 'Archived';
}
