import React, { useMemo, useState } from 'react';
import {
  Alert,
  Avatar,
  Box,
  Button,
  Card,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  InputAdornment,
  MenuItem,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { DataGrid, GridColDef, GridToolbar } from '@mui/x-data-grid';
import { Add, Edit, LockReset, Search, Upload } from '@mui/icons-material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { collection, getDocs, limit, orderBy, query } from 'firebase/firestore';
import { db } from '@/services/firebase/config';
import { authService } from '@/services/authentication/authService';
import { recordAuditLog } from '@/services/operations/auditService';
import { provisionUser, updateUser } from '@/services/operations/adminService';
import { MaskedPhoneField } from '@/components/forms/MaskedPhoneField';
import { EmailField, isValidEmailAddress } from '@/components/forms/EmailField';
import { Department, Role, Team, UserProfile, UserStatus } from '@/types/auth';
import { useAuthStore } from '@/stores/authStore';

export const UsersPage: React.FC = () => {
  const queryClient = useQueryClient();
  const { profile, hasPermission } = useAuthStore();
  const canCreate = hasPermission('user_management', 'users', 'Create');
  const canEdit = hasPermission('user_management', 'users', 'Edit');

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<UserProfile | null>(null);
  const [resetTarget, setResetTarget] = useState<UserProfile | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [searchFilter, setSearchFilter] = useState('');
  const [roleFilter, setRoleFilter] = useState('ALL');
  const [deptFilter, setDeptFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');

  const [form, setForm] = useState({
    firstName: '',
    lastName: '',
    username: '',
    email: '',
    contactNumber: '',
    profilePicture: '',
    roleId: 'staff',
    departmentId: '',
    teamId: '',
    reportsToUid: '',
    initialPassword: '',
    status: 'Active' as UserStatus,
  });

  const { data: users = [], isLoading } = useQuery({
    queryKey: ['admin-users'],
    queryFn: async () => {
      const snap = await getDocs(query(collection(db, 'users'), orderBy('createdAt', 'desc'), limit(100)));
      return snap.docs.map((d) => ({ uid: d.id, ...d.data() }) as UserProfile);
    },
  });

  const { data: roles = [] } = useQuery({
    queryKey: ['admin-roles'],
    queryFn: async () => {
      const snap = await getDocs(collection(db, 'roles'));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Role);
    },
  });

  const { data: departments = [] } = useQuery({
    queryKey: ['admin-departments'],
    queryFn: async () => {
      const snap = await getDocs(collection(db, 'departments'));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Department);
    },
  });

  const { data: teams = [] } = useQuery({
    queryKey: ['admin-teams'],
    queryFn: async () => {
      const snap = await getDocs(collection(db, 'teams'));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Team);
    },
  });

  const openCreate = () => {
    setEditingUser(null);
    setError(null);
    setForm({
      firstName: '',
      lastName: '',
      username: '',
      email: '',
      contactNumber: '',
      profilePicture: '',
      roleId: roles[0]?.id ?? 'staff',
      departmentId: '',
      teamId: '',
      reportsToUid: '',
      initialPassword: '',
      status: 'Active',
    });
    setDialogOpen(true);
  };

  const openEdit = (u: UserProfile) => {
    setEditingUser(u);
    setError(null);
    setForm({
      firstName: u.firstName,
      lastName: u.lastName,
      username: u.username,
      email: u.email,
      contactNumber: u.contactNumber ?? '',
      profilePicture: u.profilePicture ?? '',
      roleId: u.roleId,
      departmentId: u.departmentId ?? '',
      teamId: u.teamId ?? '',
      reportsToUid: u.reportsToUid ?? '',
      initialPassword: '',
      status: u.status,
    });
    setDialogOpen(true);
  };

  const handleProfilePictureChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setError('Only PNG, JPEG, and WebP images are supported.');
      return;
    }
    if (file.size > 300 * 1024) {
      setError('Profile picture must be under 300 KB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setForm((prev) => ({ ...prev, profilePicture: String(reader.result) }));
    reader.readAsDataURL(file);
  };

  const handleSave = async () => {
    if (!profile) return;
    if (!editingUser && !isValidEmailAddress(form.email)) {
      setError('Please enter a valid work email address.');
      return;
    }
    setError(null);
    setSaving(true);
    try {
      if (editingUser) {
        await updateUser(
          editingUser.uid,
          {
            firstName: form.firstName,
            lastName: form.lastName,
            contactNumber: form.contactNumber,
            profilePicture: form.profilePicture,
            roleId: form.roleId,
            departmentId: form.departmentId,
            teamId: form.teamId,
            reportsToUid: form.reportsToUid,
            status: form.status,
          },
          profile,
        );
      } else {
        await provisionUser(
          {
            firstName: form.firstName,
            lastName: form.lastName,
            username: form.username,
            email: form.email,
            contactNumber: form.contactNumber,
            roleId: form.roleId,
            departmentId: form.departmentId,
            teamId: form.teamId,
            reportsToUid: form.reportsToUid,
            initialPassword: form.initialPassword || undefined,
            status: form.status === 'Pending' ? 'Pending' : 'Active',
          },
          profile,
        );
      }
      await queryClient.invalidateQueries({ queryKey: ['admin-users'] });
      setDialogOpen(false);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save user.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmResetPassword = async () => {
    if (!resetTarget || !profile) return;
    setError(null);
    setFeedback(null);
    setSaving(true);
    try {
      await authService.sendPasswordReset(resetTarget.email);
      await recordAuditLog({
        actorUid: profile.uid,
        actorName: `${profile.firstName} ${profile.lastName}`,
        action: 'PASSWORD_RESET',
        module: 'User Management',
        feature: 'Users',
        targetRecordId: resetTarget.uid,
        targetDisplayName: `${resetTarget.firstName} ${resetTarget.lastName} (${resetTarget.email})`,
        description: `Sent password reset email to ${resetTarget.email}`,
      });
      setFeedback(`Password reset email sent to ${resetTarget.email}.`);
      setResetTarget(null);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to send password reset email.');
    } finally {
      setSaving(false);
    }
  };

  const columns: GridColDef<UserProfile>[] = [
    {
      field: 'fullName',
      headerName: 'Name',
      flex: 1,
      minWidth: 190,
      renderCell: (p) => (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
          <Avatar src={p.row.profilePicture || undefined} sx={{ width: 36, height: 36, fontSize: '0.82rem' }}>
            {p.row.firstName?.[0]}
            {p.row.lastName?.[0]}
          </Avatar>
          <Typography variant="body2" fontWeight={500}>
            {p.row.firstName} {p.row.lastName}
          </Typography>
        </Box>
      ),
    },
    { field: 'username', headerName: 'Username', width: 140 },
    { field: 'email', headerName: 'Email', flex: 1, minWidth: 200 },
    {
      field: 'roleId',
      headerName: 'Role',
      width: 170,
      valueGetter: (v) => roles.find((r) => r.id === v)?.name ?? v,
    },
    {
      field: 'status',
      headerName: 'Status',
      width: 120,
      renderCell: (p) => (
        <Chip
          size="small"
          label={p.value}
          color={p.value === 'Active' ? 'success' : p.value === 'Pending' ? 'warning' : 'error'}
        />
      ),
    },
    {
      field: 'actions',
      headerName: 'Actions',
      width: 145,
      sortable: false,
      renderCell: (p) =>
        canEdit ? (
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
            <Button size="small" startIcon={<Edit />} onClick={() => openEdit(p.row)}>
              Edit
            </Button>
            <Tooltip title="Send Password Reset Email">
              <IconButton size="small" color="primary" onClick={() => setResetTarget(p.row)}>
                <LockReset fontSize="small" />
              </IconButton>
            </Tooltip>
          </Box>
        ) : null,
    },
  ];

  const activeDepartments = departments.filter((d) => d.status === 'Active');
  const activeTeams = teams.filter((t) => t.status === 'Active');
  const filteredTeams = activeTeams.filter((t) => !form.departmentId || t.departmentId === form.departmentId);

  const filteredUsers = useMemo(() => {
    const q = searchFilter.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter !== 'ALL' && u.roleId !== roleFilter) return false;
      if (deptFilter !== 'ALL' && (u.departmentId ?? '') !== deptFilter) return false;
      if (statusFilter !== 'ALL' && u.status !== statusFilter) return false;
      if (!q) return true;
      return (
        `${u.firstName} ${u.lastName}`.toLowerCase().includes(q) ||
        (u.username ?? '').toLowerCase().includes(q) ||
        (u.email ?? '').toLowerCase().includes(q)
      );
    });
  }, [users, searchFilter, roleFilter, deptFilter, statusFilter]);

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <Box>
          <Typography variant="h5" fontWeight={700}>
            User Management
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Provision internal accounts, assign roles, departments, teams, and reporting managers.
          </Typography>
        </Box>
        {canCreate && (
          <Button variant="contained" startIcon={<Add />} onClick={openCreate}>
            Provision User
          </Button>
        )}
      </Box>

      {feedback && <Alert severity="success">{feedback}</Alert>}
      {error && !dialogOpen && <Alert severity="error">{error}</Alert>}

      <Card sx={{ p: 2, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
        <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap', alignItems: 'center' }}>
          <TextField
            size="small"
            placeholder="Search users (name, username, email)..."
            value={searchFilter}
            onChange={(e) => setSearchFilter(e.target.value)}
            sx={{ flex: 1, minWidth: 220 }}
            InputProps={{
              startAdornment: (
                <InputAdornment position="start">
                  <Search fontSize="small" />
                </InputAdornment>
              ),
            }}
          />
          <TextField
            select
            size="small"
            label="Role"
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
            sx={{ minWidth: 160 }}
          >
            <MenuItem value="ALL">All Roles</MenuItem>
            {roles.map((r) => (
              <MenuItem key={r.id} value={r.id}>
                {r.name}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            select
            size="small"
            label="Department"
            value={deptFilter}
            onChange={(e) => setDeptFilter(e.target.value)}
            sx={{ minWidth: 160 }}
          >
            <MenuItem value="ALL">All Departments</MenuItem>
            {activeDepartments.map((d) => (
              <MenuItem key={d.id} value={d.id}>
                {d.name}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            select
            size="small"
            label="Status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            sx={{ minWidth: 140 }}
          >
            <MenuItem value="ALL">All Statuses</MenuItem>
            {(['Active', 'Pending', 'Suspended', 'Inactive', 'Locked'] as UserStatus[]).map((st) => (
              <MenuItem key={st} value={st}>
                {st}
              </MenuItem>
            ))}
          </TextField>
        </Box>
        <DataGrid
          rows={filteredUsers}
          columns={columns}
          getRowId={(r) => r.uid}
          loading={isLoading}
          rowHeight={56}
          autoHeight
          pageSizeOptions={[25, 50]}
          initialState={{ pagination: { paginationModel: { pageSize: 25 } } }}
          slots={{ toolbar: GridToolbar }}
          slotProps={{ toolbar: { showQuickFilter: true } }}
          disableRowSelectionOnClick
        />
      </Card>

      <Dialog open={dialogOpen} onClose={() => setDialogOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>{editingUser ? `Edit User: ${editingUser.username}` : 'Provision New User'}</DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: '12px !important' }}>
          {error && <Alert severity="error">{error}</Alert>}
          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 2 }}>
            <TextField
              label="First Name"
              value={form.firstName}
              onChange={(e) => setForm({ ...form, firstName: e.target.value })}
              required
            />
            <TextField
              label="Last Name"
              value={form.lastName}
              onChange={(e) => setForm({ ...form, lastName: e.target.value })}
              required
            />
          </Box>
          {!editingUser && (
            <>
              <TextField
                label="Username"
                value={form.username}
                onChange={(e) => setForm({ ...form, username: e.target.value })}
                required
              />
              <EmailField
                label="Work Email"
                value={form.email}
                onChange={(val) => setForm({ ...form, email: val })}
                required
              />
              <TextField
                label="Initial Password (min 8 chars)"
                type="password"
                value={form.initialPassword}
                onChange={(e) => setForm({ ...form, initialPassword: e.target.value })}
              />
            </>
          )}
          <MaskedPhoneField
            label="Mobile Number"
            value={form.contactNumber}
            onChange={(val) => setForm({ ...form, contactNumber: val })}
          />
          <TextField
            select
            label="Role"
            value={form.roleId}
            onChange={(e) => setForm({ ...form, roleId: e.target.value })}
          >
            {roles.map((r) => (
              <MenuItem key={r.id} value={r.id}>
                {r.name}
              </MenuItem>
            ))}
          </TextField>
          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 2 }}>
            <TextField
              select
              label="Department"
              value={form.departmentId}
              onChange={(e) => setForm({ ...form, departmentId: e.target.value, teamId: '' })}
            >
              <MenuItem value="">None</MenuItem>
              {activeDepartments.map((d) => (
                <MenuItem key={d.id} value={d.id}>
                  {d.name}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              select
              label="Team"
              value={form.teamId}
              onChange={(e) => setForm({ ...form, teamId: e.target.value })}
            >
              <MenuItem value="">None</MenuItem>
              {filteredTeams.map((t) => (
                <MenuItem key={t.id} value={t.id}>
                  {t.name}
                </MenuItem>
              ))}
            </TextField>
          </Box>
          <TextField
            select
            label="Reports To (Manager)"
            value={form.reportsToUid}
            onChange={(e) => setForm({ ...form, reportsToUid: e.target.value })}
          >
            <MenuItem value="">None</MenuItem>
            {users
              .filter((u) => u.uid !== editingUser?.uid)
              .map((u) => (
                <MenuItem key={u.uid} value={u.uid}>
                  {u.firstName} {u.lastName} ({u.username})
                </MenuItem>
              ))}
          </TextField>
          {editingUser && canEdit && (
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, p: 1.5, border: '1px solid', borderColor: 'divider', borderRadius: 1.5 }}>
              <Avatar
                src={form.profilePicture || undefined}
                sx={{ width: 64, height: 64, bgcolor: 'primary.main', fontWeight: 700, fontSize: '1.25rem' }}
              >
                {form.firstName?.[0]}
                {form.lastName?.[0]}
              </Avatar>
              <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
                <Button size="small" variant="outlined" component="label" startIcon={<Upload />}>
                  Upload Profile Picture
                  <input type="file" hidden accept="image/png,image/jpeg,image/webp" onChange={handleProfilePictureChange} />
                </Button>
                {form.profilePicture && (
                  <Button size="small" color="error" onClick={() => setForm({ ...form, profilePicture: '' })}>
                    Remove
                  </Button>
                )}
              </Box>
            </Box>
          )}
          {editingUser && (
            <TextField
              select
              label="Account Status"
              value={form.status}
              onChange={(e) => setForm({ ...form, status: e.target.value as UserStatus })}
            >
              {(['Pending', 'Active', 'Suspended', 'Inactive', 'Locked'] as UserStatus[]).map((s) => (
                <MenuItem key={s} value={s}>
                  {s}
                </MenuItem>
              ))}
            </TextField>
          )}
        </DialogContent>
        <DialogActions>
          {editingUser && canEdit && (
            <Button
              color="warning"
              startIcon={<LockReset />}
              onClick={() => setResetTarget(editingUser)}
              sx={{ mr: 'auto' }}
            >
              Reset Password
            </Button>
          )}
          <Button onClick={() => setDialogOpen(false)}>Cancel</Button>
          <Button variant="contained" onClick={handleSave} disabled={saving}>
            {saving ? 'Saving...' : 'Save User'}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={Boolean(resetTarget)} onClose={() => setResetTarget(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Send Password Reset Email</DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            Send a password reset link to <strong>{resetTarget?.firstName} {resetTarget?.lastName}</strong> ({resetTarget?.email})?
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setResetTarget(null)} disabled={saving}>
            Cancel
          </Button>
          <Button variant="contained" onClick={handleConfirmResetPassword} disabled={saving}>
            {saving ? 'Sending...' : 'Send Reset Link'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};
