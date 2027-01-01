import { DataScope, PermissionAction } from '@/types/auth';

export interface ModulePermissionDefinition {
  module: string;
  label: string;
  features: {
    feature: string;
    label: string;
    actions: PermissionAction[];
  }[];
}

export const PERMISSION_CATALOG: ModulePermissionDefinition[] = [
  {
    module: 'dashboard',
    label: 'Dashboard',
    features: [
      { feature: 'overview', label: 'Dashboard Overview', actions: ['View', 'Export'] },
      { feature: 'analytics', label: 'Operational Analytics', actions: ['View', 'Export'] },
      { feature: 'customize_widgets', label: 'Customize Widgets', actions: ['Manage'] },
      { feature: 'pending_approvals', label: 'Pending Approvals Widget', actions: ['View'] },
      { feature: 'my_workflow_tasks', label: 'My Workflow Tasks & Design Reviews', actions: ['View'] },
    ],
  },
  {
    module: 'user_management',
    label: 'User Management',
    features: [
      {
        feature: 'users',
        label: 'Users & Profiles',
        actions: ['View', 'Create', 'Edit', 'Delete', 'Manage', 'Export'],
      },
      { feature: 'invitations', label: 'User Invitations', actions: ['View', 'Create', 'Manage'] },
    ],
  },
  {
    module: 'role_management',
    label: 'Role Management',
    features: [
      { feature: 'roles', label: 'Roles', actions: ['View', 'Create', 'Edit', 'Delete', 'Manage'] },
    ],
  },
  {
    module: 'permission_management',
    label: 'Permission Management',
    features: [
      { feature: 'matrix', label: 'Permission Matrix', actions: ['View', 'Edit', 'Manage'] },
    ],
  },
  {
    module: 'department_management',
    label: 'Department Management',
    features: [
      { feature: 'departments', label: 'Departments', actions: ['View', 'Create', 'Edit', 'Delete', 'Manage'] },
    ],
  },
  {
    module: 'team_management',
    label: 'Team Management',
    features: [
      { feature: 'teams', label: 'Teams', actions: ['View', 'Create', 'Edit', 'Delete', 'Manage'] },
    ],
  },
  {
    module: 'work_requests',
    label: 'Work Requests',
    features: [
      {
        feature: 'requests',
        label: 'Work Requests',
        actions: ['View', 'Create', 'Edit', 'Delete', 'Approve', 'Reject', 'Assign', 'Export', 'Print'],
      },
      { feature: 'categories', label: 'Categories & Policies (Export/Import)', actions: ['View', 'Create', 'Edit', 'Export', 'Manage'] },
    ],
  },
  {
    module: 'work_orders',
    label: 'Work Orders',
    features: [
      {
        feature: 'orders',
        label: 'Work Orders',
        actions: ['View', 'Create', 'Edit', 'Delete', 'Assign', 'Approve', 'Reject', 'Export', 'Print', 'Manage'],
      },
    ],
  },
  {
    module: 'workflow_management',
    label: 'Workflow Management',
    features: [
      { feature: 'category_statuses', label: 'Category Statuses', actions: ['View', 'Create', 'Edit', 'Delete', 'Manage'] },
      { feature: 'workflow_designer', label: 'Workflow Designer & Publishing', actions: ['View', 'Create', 'Edit', 'Delete', 'Manage'] },
      { feature: 'assignment_rules', label: 'Personnel Assignment Rules', actions: ['View', 'Create', 'Edit', 'Delete', 'Manage'] },
      { feature: 'workflow_monitoring', label: 'Workflow Monitoring & History', actions: ['View', 'Manage', 'Export'] },
      { feature: 'design_review', label: 'Design Submission & Review', actions: ['View', 'Create', 'Approve', 'Reject', 'Manage'] },
      { feature: 'workflow_tasks', label: 'Workflow Tasks & Reassignment', actions: ['View', 'Assign', 'Edit', 'Manage'] },
      { feature: 'approval_rules', label: 'Approval Rules & Workflows', actions: ['View', 'Create', 'Edit', 'Delete', 'Manage'] },
      { feature: 'dynamic_fields', label: 'Dynamic Fields & Forms', actions: ['View', 'Create', 'Edit', 'Delete', 'Manage'] },
      { feature: 'configure_fields', label: 'Configure Fields & Statuses', actions: ['View', 'Edit', 'Manage'] },
    ],
  },
  {
    module: 'approval_management',
    label: 'Approval Management',
    features: [
      {
        feature: 'approvals',
        label: 'Approval Queue & Decisions',
        actions: ['View', 'Approve', 'Reject', 'Assign', 'Manage'],
      },
    ],
  },
  {
    module: 'asset_management',
    label: 'Asset Management',
    features: [
      { feature: 'assets', label: 'Assets & Maintenance', actions: ['View', 'Create', 'Edit', 'Delete', 'Assign', 'Export', 'Manage'] },
    ],
  },
  {
    module: 'service_counter',
    label: 'Service Counter',
    features: [
      {
        feature: 'counter',
        label: 'Counter Operations',
        actions: ['View', 'Create', 'Edit', 'Delete', 'Print', 'Manage'],
      },
      {
        feature: 'settle_payment',
        label: 'Settle / Partial & Full Payments',
        actions: ['Create', 'Manage'],
      },
    ],
  },
  {
    module: 'payments',
    label: 'Payments',
    features: [
      { feature: 'transactions', label: 'Payment Transactions', actions: ['View', 'Create', 'Manage', 'Export', 'Print'] },
      { feature: 'gateways', label: 'Payment Gateways', actions: ['View', 'Edit', 'Manage'] },
    ],
  },
  {
    module: 'communications',
    label: 'Communications',
    features: [
      { feature: 'messages', label: 'Direct & Group Messages', actions: ['View', 'Create', 'Edit', 'Delete'] },
      { feature: 'channels', label: 'Channels & Announcements', actions: ['View', 'Create', 'Edit', 'Manage'] },
      { feature: 'retention', label: 'Retention & Legal Holds', actions: ['View', 'Create', 'Edit', 'Manage'] },
    ],
  },
  {
    module: 'reports',
    label: 'Reports & Analytics',
    features: [
      { feature: 'operational', label: 'Operational Reports', actions: ['View', 'Export', 'Print'] },
    ],
  },
  {
    module: 'system_settings',
    label: 'System Settings',
    features: [
      { feature: 'business_info', label: 'Business Information', actions: ['View', 'Edit', 'Manage'] },
      { feature: 'appearance', label: 'Appearance & Themes', actions: ['View', 'Edit', 'Manage'] },
      { feature: 'notifications', label: 'Notification Settings', actions: ['View', 'Edit', 'Manage'] },
      { feature: 'monitoring', label: 'System Monitoring', actions: ['View', 'Manage'] },
      { feature: 'authentication', label: 'Authentication & Security', actions: ['View', 'Manage'] },
      { feature: 'operational_reset', label: 'Operational Data Reset (Super Admin Default)', actions: ['Manage'] },
    ],
  },
  {
    module: 'audit_logs',
    label: 'Audit Logs',
    features: [
      { feature: 'logs', label: 'Audit Trail', actions: ['View', 'Export'] },
    ],
  },
];

export const DATA_SCOPES: DataScope[] = [
  'All Records',
  'Department',
  'Team',
  'Assigned Only',
  'Created By Me',
];

export const buildFullAdminPermissions = (): Record<string, DataScope> => {
  const perms: Record<string, DataScope> = {};
  for (const mod of PERMISSION_CATALOG) {
    for (const feat of mod.features) {
      for (const action of feat.actions) {
        perms[`${mod.module}.${feat.feature}.${action}`] = 'All Records';
      }
    }
  }
  return perms;
};

export const buildPermissionKey = (module: string, feature: string, action: PermissionAction): string =>
  `${module}.${feature}.${action}`;
