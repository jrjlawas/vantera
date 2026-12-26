import { TimestampLike } from './common';

export type UserStatus = 'Pending' | 'Active' | 'Suspended' | 'Inactive' | 'Locked';

export type DataScope =
  | 'All Records'
  | 'Department'
  | 'Team'
  | 'Assigned Only'
  | 'Created By Me';

export type PermissionAction =
  | 'View'
  | 'Create'
  | 'Edit'
  | 'Delete'
  | 'Approve'
  | 'Reject'
  | 'Assign'
  | 'Export'
  | 'Print'
  | 'Manage';

export interface PermissionGrant {
  module: string;
  feature: string;
  action: PermissionAction;
  scope: DataScope;
}

export interface Role {
  id: string;
  name: string;
  description: string;
  isSystemProtected: boolean;
  isActive: boolean;
  isArchived: boolean;
  permissions: Record<string, DataScope>; // key: `${module}.${feature}.${action}`
  createdAt: TimestampLike | string;
  updatedAt: TimestampLike | string;
  createdBy: string;
}

export interface UserProfile {
  uid: string;
  firstName: string;
  middleName?: string;
  lastName: string;
  username: string;
  email: string;
  contactNumber?: string;
  profilePicture?: string;
  departmentId?: string;
  teamId?: string;
  roleId: string;
  reportsToUid?: string;
  managementLevel?: string;
  status: UserStatus;
  createdAt: TimestampLike | string;
  updatedAt: TimestampLike | string;
  createdBy: string;
  lastLoginAt?: TimestampLike | string;
}

export interface Department {
  id: string;
  name: string;
  description: string;
  headUid?: string;
  status: 'Active' | 'Inactive';
  createdAt: TimestampLike | string;
  updatedAt: TimestampLike | string;
}

export interface Team {
  id: string;
  name: string;
  description: string;
  departmentId: string;
  leaderUid?: string;
  status: 'Active' | 'Inactive';
  createdAt: TimestampLike | string;
  updatedAt: TimestampLike | string;
}

export interface UserInvitation {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  roleId: string;
  departmentId?: string;
  teamId?: string;
  status: 'Pending' | 'Accepted' | 'Expired' | 'Revoked';
  expiresAt: TimestampLike | string;
  createdAt: TimestampLike | string;
  createdBy: string;
}
