import React, { useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  IconButton,
  MenuItem,
  Switch,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { Add, ArrowDownward, ArrowUpward, DeleteOutline, Edit } from '@mui/icons-material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { collection, getDocs } from 'firebase/firestore';
import { db } from '@/services/firebase/config';
import {
  deleteCategoryStatus,
  getCategoryStatuses,
  reorderCategoryStatuses,
  saveCategoryStatus,
} from '@/services/operations/workflowEngineService';
import { useAuthStore } from '@/stores/authStore';
import { UserProfile } from '@/types/auth';
import { StatusAssignmentMethod, StatusClassification, WorkCategoryStatus } from '@/types/work';

const ASSIGNMENT_METHODS: { value: StatusAssignmentMethod; label: string }[] = [
  { value: 'RANDOM_AUTOMATIC', label: 'Random / Automatic (from Dept/Team)' },
  { value: 'DEFAULT_ASSIGNEE', label: 'Default Assignee' },
  { value: 'MANUAL', label: 'Manual Assignment' },
  { value: 'ORIGINAL_CREATOR', label: 'Original Request Creator' },
  { value: 'PREVIOUS_ASSIGNEE', label: 'Previous Assignee' },
];

const CLASSIFICATIONS: StatusClassification[] = [
  'Draft',
  'Submitted',
  'Pending Approval',
  'Approved',
  'Rejected',
  'Assigned',
  'In Progress',
  'On Hold',
  'Under Review',
  'For Verification',
  'Completed',
  'Cancelled',
  'Custom',
];

const STATUS_COLORS = ['#1976d2', '#2e7d32', '#ed6c02', '#d32f2f', '#7b1fa2', '#0288d1', '#546e7a', '#6d4c41'];

interface Props {
  categoryId: string;
  categoryName: string;
  canManage: boolean;
}

export const CategoryStatusesPanel: React.FC<Props> = ({ categoryId, categoryName, canManage }) => {
  const queryClient = useQueryClient();
  const { profile } = useAuthStore();
  const [error, setError] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<WorkCategoryStatus | null>(null);
  const [saving, setSaving] = useState(false);

  const [form, setForm] = useState({
    statusName: '',
    statusCode: '',
    description: '',
    color: '#1976d2',
    icon: 'Flag',
    classification: 'In Progress' as StatusClassification,
    departmentId: '',
    teamId: '',
    assignmentMethod: 'MANUAL' as StatusAssignmentMethod,
    defaultAssigneeUid: '',
    requiresApproval: false,
    allowManualReassignment: true,
    isInitial: false,
    isFinal: false,
    isSuccessfulCompletion: false,
    isCancelled: false,
    requiresRemarks: false,
    requiresAttachment: false,
    requiresChecklist: false,
    notifyAssigned: true,
    notifyRequester: true,
    isActive: true,
  });

  const { data: statuses = [], isLoading } = useQuery({
    queryKey: ['category-statuses', categoryId],
    queryFn: () => getCategoryStatuses(categoryId),
    enabled: Boolean(categoryId),
  });

  const { data: departments = [] } = useQuery({
    queryKey: ['departments'],
    queryFn: async () => {
      const snap = await getDocs(collection(db, 'departments'));
      return snap.docs
        .map((d) => ({ id: d.id, ...d.data() }) as { id: string; name: string; status?: string })
        .filter((d) => d.status === 'Active');
    },
  });

  const { data: teams = [] } = useQuery({
    queryKey: ['teams'],
    queryFn: async () => {
      const snap = await getDocs(collection(db, 'teams'));
      return snap.docs
        .map((d) => ({ id: d.id, ...d.data() }) as { id: string; name: string; departmentId?: string; status?: string })
        .filter((t) => t.status === 'Active');
    },
  });

  const { data: users = [] } = useQuery({
    queryKey: ['users'],
    queryFn: async () => {
      const snap = await getDocs(collection(db, 'users'));
      return snap.docs
        .map((d) => ({ uid: d.id, ...d.data() }) as UserProfile)
        .filter((u) => u.status === 'Active');
    },
  });

  const eligibleDefaultUsers = users.filter((u) => {
    if (form.departmentId && u.departmentId !== form.departmentId) return false;
    if (form.teamId && u.teamId !== form.teamId) return false;
    return true;
  });

  const openAdd = () => {
    setEditing(null);
    setForm({
      statusName: '',
      statusCode: '',
      description: '',
      color: '#1976d2',
      icon: 'Flag',
      classification: statuses.length === 0 ? 'Submitted' : 'In Progress',
      departmentId: '',
      teamId: '',
      assignmentMethod: 'MANUAL',
      defaultAssigneeUid: '',
      requiresApproval: false,
      allowManualReassignment: true,
      isInitial: statuses.length === 0,
      isFinal: false,
      isSuccessfulCompletion: false,
      isCancelled: false,
      requiresRemarks: false,
      requiresAttachment: false,
      requiresChecklist: false,
      notifyAssigned: true,
      notifyRequester: true,
      isActive: true,
    });
    setDialogOpen(true);
  };

  const openEdit = (st: WorkCategoryStatus) => {
    setEditing(st);
    setForm({
      statusName: st.statusName,
      statusCode: st.statusCode,
      description: st.description ?? '',
      color: st.color || '#1976d2',
      icon: st.icon || 'Flag',
      classification: st.classification,
      departmentId: st.departmentId ?? '',
      teamId: st.teamId ?? '',
      assignmentMethod: st.assignmentMethod ?? 'MANUAL',
      defaultAssigneeUid: st.defaultAssigneeUid ?? '',
      requiresApproval: Boolean(st.requiresApproval),
      allowManualReassignment: st.allowManualReassignment ?? true,
      isInitial: st.isInitial,
      isFinal: st.isFinal,
      isSuccessfulCompletion: st.isSuccessfulCompletion,
      isCancelled: st.isCancelled,
      requiresRemarks: st.requiresRemarks,
      requiresAttachment: st.requiresAttachment,
      requiresChecklist: st.requiresChecklist,
      notifyAssigned: st.notifyAssigned,
      notifyRequester: st.notifyRequester,
      isActive: st.isActive,
    });
    setDialogOpen(true);
  };

  const handleSave = async () => {
    if (!profile || !form.statusName.trim() || !form.statusCode.trim()) return;
    setSaving(true);
    setError(null);
    try {
      await saveCategoryStatus(
        {
          ...(editing ? { id: editing.id } : {}),
          categoryId,
          statusName: form.statusName.trim(),
          statusCode: form.statusCode.trim().toUpperCase().replace(/\s+/g, '_'),
          description: form.description.trim(),
          color: form.color,
          icon: form.icon,
          sequenceNumber: editing ? editing.sequenceNumber : statuses.length + 1,
          classification: form.classification,
          departmentId: form.departmentId,
          teamId: form.teamId,
          assignmentMethod: form.assignmentMethod,
          defaultAssigneeUid: form.assignmentMethod === 'DEFAULT_ASSIGNEE' ? form.defaultAssigneeUid : '',
          requiresApproval: form.requiresApproval,
          allowManualReassignment: form.allowManualReassignment,
          isInitial: form.isInitial,
          isFinal: form.isFinal,
          isSuccessfulCompletion: form.isSuccessfulCompletion,
          isCancelled: form.isCancelled,
          requiresRemarks: form.requiresRemarks,
          requiresAttachment: form.requiresAttachment,
          requiresChecklist: form.requiresChecklist,
          notifyAssigned: form.notifyAssigned,
          notifyRequester: form.notifyRequester,
          isActive: form.isActive,
        },
        profile,
      );
      await queryClient.invalidateQueries({ queryKey: ['category-statuses', categoryId] });
      setDialogOpen(false);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save status.');
    } finally {
      setSaving(false);
    }
  };

  const handleMove = async (idx: number, dir: -1 | 1) => {
    if (!profile) return;
    const target = idx + dir;
    if (target < 0 || target >= statuses.length) return;
    const next = [...statuses];
    const [moved] = next.splice(idx, 1);
    next.splice(target, 0, moved);
    await reorderCategoryStatuses(
      next.map((s) => s.id),
      profile,
      categoryId,
    );
    await queryClient.invalidateQueries({ queryKey: ['category-statuses', categoryId] });
  };

  const handleToggleActive = async (st: WorkCategoryStatus) => {
    if (!profile) return;
    await saveCategoryStatus({ ...st, isActive: !st.isActive }, profile);
    await queryClient.invalidateQueries({ queryKey: ['category-statuses', categoryId] });
  };

  const handleDelete = async (st: WorkCategoryStatus) => {
    if (!profile) return;
    setError(null);
    try {
      await deleteCategoryStatus(st.id, categoryId, st.statusName, profile);
      await queryClient.invalidateQueries({ queryKey: ['category-statuses', categoryId] });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Cannot delete status.');
    }
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1 }}>
        <Box>
          <Typography variant="subtitle1" fontWeight={700}>
            Category Work Statuses — {categoryName}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            Independent status definitions for this category. Referenced statuses cannot be deleted; deactivate them to preserve history.
          </Typography>
        </Box>
        {canManage && (
          <Button size="small" variant="contained" startIcon={<Add />} onClick={openAdd}>
            Add Status
          </Button>
        )}
      </Box>

      {error && <Alert severity="error">{error}</Alert>}

      {isLoading ? (
        <Typography variant="body2" color="text.secondary">Loading statuses...</Typography>
      ) : statuses.length === 0 ? (
        <Alert severity="info">
          No category-specific statuses configured yet. Add statuses to define this category&apos;s operational lifecycle.
        </Alert>
      ) : (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
          {statuses.map((st, idx) => (
            <Box
              key={st.id}
              sx={{
                p: 1.5,
                borderRadius: 1.5,
                border: '1px solid',
                borderColor: 'divider',
                opacity: st.isActive ? 1 : 0.6,
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 1,
              }}
            >
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, flexWrap: 'wrap' }}>
                <Chip size="small" label={`#${idx + 1}`} variant="outlined" />
                <Box
                  sx={{
                    width: 12,
                    height: 12,
                    borderRadius: '50%',
                    bgcolor: st.color || '#1976d2',
                    flexShrink: 0,
                  }}
                />
                <Box>
                  <Typography variant="body2" fontWeight={700}>
                    {st.statusName}{' '}
                    <Typography component="span" variant="caption" color="text.secondary">
                      ({st.statusCode})
                    </Typography>
                  </Typography>
                  {st.description && (
                    <Typography variant="caption" color="text.secondary" display="block">
                      {st.description}
                    </Typography>
                  )}
                </Box>
                <Chip size="small" label={st.classification} color="primary" variant="outlined" />
                {st.departmentId && (
                  <Chip
                    size="small"
                    label={`Dept: ${departments.find((d) => d.id === st.departmentId)?.name ?? st.departmentId}`}
                    variant="outlined"
                  />
                )}
                {st.teamId && (
                  <Chip
                    size="small"
                    label={`Team: ${teams.find((t) => t.id === st.teamId)?.name ?? st.teamId}`}
                    color="info"
                    variant="outlined"
                  />
                )}
                {st.assignmentMethod && (
                  <Chip
                    size="small"
                    label={ASSIGNMENT_METHODS.find((m) => m.value === st.assignmentMethod)?.label ?? st.assignmentMethod}
                    color="secondary"
                    variant="outlined"
                  />
                )}
                {st.requiresApproval && <Chip size="small" label="Approval Req." color="warning" />}
                {st.isInitial && <Chip size="small" label="Initial" color="info" />}
                {st.isFinal && <Chip size="small" label="Final" color="secondary" />}
                {st.isSuccessfulCompletion && <Chip size="small" label="Success" color="success" />}
                {st.isCancelled && <Chip size="small" label="Cancelled" color="error" />}
                {st.requiresRemarks && <Chip size="small" label="Remarks Req." variant="outlined" />}
                {st.requiresAttachment && <Chip size="small" label="Attachment Req." variant="outlined" />}
                {st.requiresChecklist && <Chip size="small" label="Checklist Req." variant="outlined" />}
              </Box>

              {canManage && (
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.25 }}>
                  <IconButton size="small" disabled={idx === 0} onClick={() => handleMove(idx, -1)}>
                    <ArrowUpward fontSize="small" />
                  </IconButton>
                  <IconButton size="small" disabled={idx === statuses.length - 1} onClick={() => handleMove(idx, 1)}>
                    <ArrowDownward fontSize="small" />
                  </IconButton>
                  <Tooltip title={st.isActive ? 'Deactivate' : 'Activate'}>
                    <Switch size="small" checked={st.isActive} onChange={() => handleToggleActive(st)} />
                  </Tooltip>
                  <IconButton size="small" onClick={() => openEdit(st)}>
                    <Edit fontSize="small" />
                  </IconButton>
                  <IconButton size="small" color="error" onClick={() => handleDelete(st)}>
                    <DeleteOutline fontSize="small" />
                  </IconButton>
                </Box>
              )}
            </Box>
          ))}
        </Box>
      )}

      <Dialog open={dialogOpen} onClose={() => !saving && setDialogOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>{editing ? `Edit Status: ${editing.statusName}` : 'Add Category Status'}</DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: '12px !important' }}>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1.5 }}>
            <TextField
              label="Status Name"
              value={form.statusName}
              onChange={(e) => {
                const val = e.target.value;
                setForm((prev) => ({
                  ...prev,
                  statusName: val,
                  statusCode: editing ? prev.statusCode : val.toUpperCase().replace(/[^A-Z0-9]+/g, '_'),
                }));
              }}
              required
            />
            <TextField
              label="Status Code"
              value={form.statusCode}
              onChange={(e) => setForm({ ...form, statusCode: e.target.value.toUpperCase() })}
              required
            />
          </Box>
          <TextField
            label="Description"
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            multiline
            rows={2}
          />
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1.5 }}>
            <TextField
              select
              label="Classification"
              value={form.classification}
              onChange={(e) => setForm({ ...form, classification: e.target.value as StatusClassification })}
            >
              {CLASSIFICATIONS.map((c) => (
                <MenuItem key={c} value={c}>
                  {c}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              select
              label="Status Color"
              value={form.color}
              onChange={(e) => setForm({ ...form, color: e.target.value })}
            >
              {STATUS_COLORS.map((hex) => (
                <MenuItem key={hex} value={hex}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                    <Box sx={{ width: 14, height: 14, borderRadius: '50%', bgcolor: hex }} />
                    {hex}
                  </Box>
                </MenuItem>
              ))}
            </TextField>
            <TextField
              select
              size="small"
              label="Assigned Department"
              value={form.departmentId}
              onChange={(e) => setForm({ ...form, departmentId: e.target.value, teamId: '', defaultAssigneeUid: '' })}
            >
              <MenuItem value="">None</MenuItem>
              {departments.map((d) => (
                <MenuItem key={d.id} value={d.id}>
                  {d.name}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              select
              size="small"
              label="Assigned Team"
              value={form.teamId}
              onChange={(e) => setForm({ ...form, teamId: e.target.value, defaultAssigneeUid: '' })}
            >
              <MenuItem value="">None</MenuItem>
              {teams
                .filter((t) => !form.departmentId || t.departmentId === form.departmentId)
                .map((t) => (
                  <MenuItem key={t.id} value={t.id}>
                    {t.name}
                  </MenuItem>
                ))}
            </TextField>
            <TextField
              select
              size="small"
              label="Personnel Assignment Method"
              value={form.assignmentMethod}
              onChange={(e) => setForm({ ...form, assignmentMethod: e.target.value as StatusAssignmentMethod })}
            >
              {ASSIGNMENT_METHODS.map((m) => (
                <MenuItem key={m.value} value={m.value}>
                  {m.label}
                </MenuItem>
              ))}
            </TextField>
            {form.assignmentMethod === 'DEFAULT_ASSIGNEE' && (
              <TextField
                select
                size="small"
                label="Default Assignee"
                value={form.defaultAssigneeUid}
                onChange={(e) => setForm({ ...form, defaultAssigneeUid: e.target.value })}
              >
                <MenuItem value="">Select Eligible User</MenuItem>
                {eligibleDefaultUsers.map((u) => (
                  <MenuItem key={u.uid} value={u.uid}>
                    {u.firstName} {u.lastName}
                  </MenuItem>
                ))}
              </TextField>
            )}
          </Box>

          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 0.5 }}>
            <FormControlLabel
              control={
                <Switch
                  checked={form.requiresApproval}
                  onChange={(e) => setForm({ ...form, requiresApproval: e.target.checked })}
                />
              }
              label="Requires Approval"
            />
            <FormControlLabel
              control={
                <Switch
                  checked={form.allowManualReassignment}
                  onChange={(e) => setForm({ ...form, allowManualReassignment: e.target.checked })}
                />
              }
              label="Allow Manual Reassignment"
            />
            <FormControlLabel
              control={<Switch checked={form.isInitial} onChange={(e) => setForm({ ...form, isInitial: e.target.checked })} />}
              label="Initial Status"
            />
            <FormControlLabel
              control={<Switch checked={form.isFinal} onChange={(e) => setForm({ ...form, isFinal: e.target.checked })} />}
              label="Final Status"
            />
            <FormControlLabel
              control={
                <Switch
                  checked={form.isSuccessfulCompletion}
                  onChange={(e) => setForm({ ...form, isSuccessfulCompletion: e.target.checked })}
                />
              }
              label="Successful Completion"
            />
            <FormControlLabel
              control={<Switch checked={form.isCancelled} onChange={(e) => setForm({ ...form, isCancelled: e.target.checked })} />}
              label="Cancellation Status"
            />
            <FormControlLabel
              control={<Switch checked={form.requiresRemarks} onChange={(e) => setForm({ ...form, requiresRemarks: e.target.checked })} />}
              label="Requires Remarks"
            />
            <FormControlLabel
              control={<Switch checked={form.requiresAttachment} onChange={(e) => setForm({ ...form, requiresAttachment: e.target.checked })} />}
              label="Requires Attachment"
            />
            <FormControlLabel
              control={<Switch checked={form.requiresChecklist} onChange={(e) => setForm({ ...form, requiresChecklist: e.target.checked })} />}
              label="Requires Checklist"
            />
            <FormControlLabel
              control={<Switch checked={form.notifyAssigned} onChange={(e) => setForm({ ...form, notifyAssigned: e.target.checked })} />}
              label="Notify Assigned Personnel"
            />
            <FormControlLabel
              control={<Switch checked={form.notifyRequester} onChange={(e) => setForm({ ...form, notifyRequester: e.target.checked })} />}
              label="Notify Requester"
            />
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDialogOpen(false)} disabled={saving}>
            Cancel
          </Button>
          <Button variant="contained" onClick={handleSave} disabled={saving || !form.statusName.trim() || !form.statusCode.trim()}>
            {saving ? 'Saving...' : 'Save Status'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};
