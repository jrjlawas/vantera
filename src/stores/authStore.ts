import { create } from 'zustand';
import { User as FirebaseUser } from 'firebase/auth';
import { DataScope, PermissionAction, Role, UserProfile } from '@/types/auth';
import { buildPermissionKey } from '@/constants/permissions';

interface AuthState {
  firebaseUser: FirebaseUser | null;
  profile: UserProfile | null;
  role: Role | null;
  loading: boolean;
  initialized: boolean;
  setFirebaseUser: (user: FirebaseUser | null) => void;
  setProfile: (profile: UserProfile | null) => void;
  setRole: (role: Role | null) => void;
  setLoading: (loading: boolean) => void;
  setInitialized: (initialized: boolean) => void;
  reset: () => void;
  hasPermission: (module: string, feature: string, action?: PermissionAction) => boolean;
  getDataScope: (module: string, feature: string, action?: PermissionAction) => DataScope | null;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  firebaseUser: null,
  profile: null,
  role: null,
  loading: true,
  initialized: false,
  setFirebaseUser: (firebaseUser) => set({ firebaseUser }),
  setProfile: (profile) => set({ profile }),
  setRole: (role) => set({ role }),
  setLoading: (loading) => set({ loading }),
  setInitialized: (initialized) => set({ initialized }),
  reset: () => set({ firebaseUser: null, profile: null, role: null, loading: false }),
  hasPermission: (module, feature, action = 'View') => {
    const { profile, role } = get();
    if (!profile || profile.status !== 'Active' || !role || !role.isActive || role.isArchived) {
      return false;
    }
    if (role.id === 'super_admin' || role.isSystemProtected) {
      return true;
    }
    const key = buildPermissionKey(module, feature, action);
    return Boolean(role.permissions?.[key]);
  },
  getDataScope: (module, feature, action = 'View') => {
    const { profile, role } = get();
    if (!profile || profile.status !== 'Active' || !role || !role.isActive || role.isArchived) {
      return null;
    }
    if (role.id === 'super_admin' || role.isSystemProtected) {
      return 'All Records';
    }
    const key = buildPermissionKey(module, feature, action);
    return role.permissions?.[key] ?? null;
  },
}));
