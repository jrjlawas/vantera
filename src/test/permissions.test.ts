import { describe, it, expect, beforeEach } from 'vitest';
import { useAuthStore } from '@/stores/authStore';
import { buildFullAdminPermissions } from '@/constants/permissions';
import { Role, UserProfile } from '@/types/auth';

const activeProfile: UserProfile = {
  uid: 'u1',
  firstName: 'Alex',
  lastName: 'Morgan',
  username: 'amorgan',
  email: 'alex@vantera.local',
  roleId: 'manager',
  status: 'Active',
  createdAt: '2026-01-01',
  updatedAt: '2026-01-01',
  createdBy: 'system',
};

const managerRole: Role = {
  id: 'manager',
  name: 'Manager',
  description: 'Department Manager',
  isSystemProtected: false,
  isActive: true,
  isArchived: false,
  permissions: {
    'work_requests.requests.View': 'Department',
    'work_requests.requests.Approve': 'Department',
  },
  createdAt: '2026-01-01',
  updatedAt: '2026-01-01',
  createdBy: 'system',
};

describe('VANTERA RBAC Store', () => {
  beforeEach(() => {
    useAuthStore.getState().reset();
  });

  it('denies all permissions when user is not Active', () => {
    useAuthStore.getState().setProfile({ ...activeProfile, status: 'Suspended' });
    useAuthStore.getState().setRole(managerRole);
    expect(useAuthStore.getState().hasPermission('work_requests', 'requests', 'View')).toBe(false);
  });

  it('enforces module.feature.action and returns configured DataScope', () => {
    useAuthStore.getState().setProfile(activeProfile);
    useAuthStore.getState().setRole(managerRole);

    expect(useAuthStore.getState().hasPermission('work_requests', 'requests', 'View')).toBe(true);
    expect(useAuthStore.getState().getDataScope('work_requests', 'requests', 'View')).toBe('Department');
    expect(useAuthStore.getState().hasPermission('work_requests', 'requests', 'Delete')).toBe(false);
  });

  it('builds complete super_admin permission catalog', () => {
    const full = buildFullAdminPermissions();
    expect(full['audit_logs.logs.View']).toBe('All Records');
    expect(full['communications.retention.Manage']).toBe('All Records');
  });
});
