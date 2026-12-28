import React, { useState } from 'react';
import {
  Autocomplete,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  IconButton,
  MenuItem,
  Step,
  StepContent,
  StepLabel,
  Stepper,
  Switch,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { Add, ArrowDownward, ArrowUpward, DeleteOutline, Edit, Visibility } from '@mui/icons-material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { collection, deleteDoc, doc, getDocs, query, serverTimestamp, setDoc, updateDoc, where } from 'firebase/firestore';
import { db } from '@/services/firebase/config';
import { recordAuditLog } from '@/services/operations/auditService';
import { useAuthStore } from '@/stores/authStore';
import { useUiStore } from '@/stores/uiStore';
import { getTerminology } from '@/utils/terminology';
import { UserProfile } from '@/types/auth';
import { WorkRequestCategory } from '@/types/work';

interface ApprovalRuleDoc {
  id: string;
  name: string;
  method: 'SYSTEM' | 'SEQUENTIAL' | 'HIERARCHY' | 'FIXED_WORKFLOW';
  categoryIds?: string[];
  categoryNames?: string[];
  autoCreateWorkOrder?: boolean;
  logicOperator?: 'AND' | 'OR';
  conditions?: { field: string; operator: string; value: unknown }[];
  approverUids?: string[];
  isActive: boolean;
  version: number;
}

export const ApprovalRulesPage: React.FC = () => {
  const queryClient = useQueryClient();
  const { profile, hasPermission } = useAuthStore();
  const { businessProfile } = useUiStore();
  const { workCategorySingular, workCategoryPlural } = getTerminology(businessProfile);
  const canManage = hasPermission('workflow_management', 'approval_rules', 'Manage');
  const canDelete = hasPermission('workflow_management', 'approval_rules', 'Delete') || canManage;

  const [open, setOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<ApprovalRuleDoc | null>(null);
  const [viewTarget, setViewTarget] = useState<ApprovalRuleDoc | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ApprovalRuleDoc | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [saving, setSaving] = useState(false);

  const [name, setName] = useState('');
  const [method, setMethod] = useState<'SYSTEM' | 'SEQUENTIAL'>('SEQUENTIAL');
  const [selectedCategories, setSelectedCategories] = useState<WorkRequestCategory[]>([]);
  const [selectedApprovers, setSelectedApprovers] = useState<UserProfile[]>([]);
  const [autoCreateWorkOrder, setAutoCreateWorkOrder] = useState(true);

  const { data: activeUsers = [] } = useQuery({
    queryKey: ['active-users-approvers'],
    queryFn: async () => {
      const snap = await getDocs(query(collection(db, 'users'), where('status', '==', 'Active')));
      return snap.docs.map((d) => ({ uid: d.id, ...d.data() }) as UserProfile);
    },
  });

  const { data: categories = [] } = useQuery({
    queryKey: ['work-categories'],
    queryFn: async () => {
      const snap = await getDocs(collection(db, 'workRequestCategories'));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as WorkRequestCategory);
    },
  });

  const { data: rules = [] } = useQuery({
    queryKey: ['approval-rules'],
    queryFn: async () => {
      const snap = await getDocs(collection(db, 'approvalRules'));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as ApprovalRuleDoc);
    },
  });

  const openCreateDialog = () => {
    setEditingRule(null);
    setName('');
    setMethod('SEQUENTIAL');
    setSelectedCategories([]);
    setSelectedApprovers([]);
    setAutoCreateWorkOrder(true);
    setOpen(true);
  };

  const openEditDialog = (r: ApprovalRuleDoc) => {
    setEditingRule(r);
    setName(r.name);
    setMethod(r.method === 'SYSTEM' ? 'SYSTEM' : 'SEQUENTIAL');
    setSelectedCategories(categories.filter((c) => (r.categoryIds ?? []).includes(c.id)));
    const orderedApprovers = (r.approverUids ?? [])
      .map((uid) => activeUsers.find((u) => u.uid === uid))
      .filter((u): u is UserProfile => Boolean(u));
    setSelectedApprovers(orderedApprovers);
    setAutoCreateWorkOrder(r.autoCreateWorkOrder ?? true);
    setOpen(true);
  };

  const moveApprover = (index: number, dir: -1 | 1) => {
    setSelectedApprovers((prev) => {
      const target = index + dir;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return next;
    });
  };

  const handleSave = async () => {
    if (!name.trim() || selectedCategories.length === 0) return;
    if (method === 'SEQUENTIAL' && selectedApprovers.length === 0) return;
    setSaving(true);
    try {
      const categoryIds = selectedCategories.map((c) => c.id);
      const categoryNames = selectedCategories.map((c) => c.name);
      const approverUids = method === 'SEQUENTIAL' ? selectedApprovers.map((u) => u.uid) : [];
      const payload = {
        name: name.trim(),
        method,
        categoryIds,
        categoryNames,
        autoCreateWorkOrder: method === 'SYSTEM' ? true : autoCreateWorkOrder,
        approverUids,
        isActive: editingRule ? editingRule.isActive : true,
        version: editingRule ? (editingRule.version ?? 1) + 1 : 1,
        updatedAt: serverTimestamp(),
      };

      if (editingRule) {
        await updateDoc(doc(db, 'approvalRules', editingRule.id), payload);
        if (profile) {
          await recordAuditLog({
            actorUid: profile.uid,
            actorName: `${profile.firstName} ${profile.lastName}`,
            action: 'UPDATE',
            module: 'Workflow Management',
            feature: 'Approval Rules',
            targetRecordId: editingRule.id,
            targetDisplayName: name.trim(),
            description: `Updated approval policy "${name.trim()}" (${method}) for ${categoryNames.join(', ')}`,
          });
        }
      } else {
        const ref = doc(collection(db, 'approvalRules'));
        await setDoc(ref, {
          id: ref.id,
          ...payload,
          createdAt: serverTimestamp(),
        });
        if (profile) {
          await recordAuditLog({
            actorUid: profile.uid,
            actorName: `${profile.firstName} ${profile.lastName}`,
            action: 'CREATE',
            module: 'Workflow Management',
            feature: 'Approval Rules',
            targetRecordId: ref.id,
            targetDisplayName: name.trim(),
            description: `Created approval policy "${name.trim()}" (${method}) for ${categoryNames.join(', ')}`,
          });
        }
      }
      await queryClient.invalidateQueries({ queryKey: ['approval-rules'] });
      setOpen(false);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (r: ApprovalRuleDoc) => {
    await updateDoc(doc(db, 'approvalRules', r.id), {
      isActive: !r.isActive,
      updatedAt: serverTimestamp(),
    });
    await queryClient.invalidateQueries({ queryKey: ['approval-rules'] });
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteDoc(doc(db, 'approvalRules', deleteTarget.id));
      if (profile) {
        await recordAuditLog({
          actorUid: profile.uid,
          actorName: `${profile.firstName} ${profile.lastName}`,
          action: 'DELETE',
          module: 'Workflow Management',
          feature: 'Approval Rules',
          targetRecordId: deleteTarget.id,
          targetDisplayName: deleteTarget.name,
          description: `Deleted approval rule "${deleteTarget.name}"`,
        });
      }
      await queryClient.invalidateQueries({ queryKey: ['approval-rules'] });
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <Box>
          <Typography variant="h5" fontWeight={700}>
            Approval Policies &amp; Workflows
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Configure {workCategorySingular}-based System Auto-Approval and Sequential Multi-User Approval workflows.
          </Typography>
        </Box>
        {canManage && (
          <Button variant="contained" startIcon={<Add />} onClick={openCreateDialog}>
            New Approval Policy
          </Button>
        )}
      </Box>

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, gap: 2 }}>
        {rules.map((r) => (
          <Card key={r.id} sx={{ opacity: r.isActive ? 1 : 0.7 }}>
            <CardContent sx={{ p: 2.5 }}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1, gap: 1 }}>
                <Typography variant="subtitle1" fontWeight={700}>
                  {r.name}
                </Typography>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                  <Chip
                    size="small"
                    label={r.method === 'SYSTEM' ? 'System Auto-Approval' : 'Sequential Approval'}
                    color={r.method === 'SYSTEM' ? 'success' : 'primary'}
                  />
                  {canManage && (
                    <Tooltip title={r.isActive ? 'Disable Policy' : 'Enable Policy'}>
                      <Switch size="small" checked={r.isActive} onChange={() => handleToggleActive(r)} />
                    </Tooltip>
                  )}
                  <Tooltip title="Visualize Workflow">
                    <IconButton size="small" color="primary" onClick={() => setViewTarget(r)}>
                      <Visibility fontSize="small" />
                    </IconButton>
                  </Tooltip>
                  {canManage && (
                    <Tooltip title="Edit Policy">
                      <IconButton size="small" onClick={() => openEditDialog(r)}>
                        <Edit fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  )}
                  {canDelete && (
                    <Tooltip title="Delete Policy">
                      <IconButton size="small" color="error" onClick={() => setDeleteTarget(r)}>
                        <DeleteOutline fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  )}
                </Box>
              </Box>
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, mb: 1.5 }}>
                {(r.categoryIds ?? []).map((cid) => {
                  const cat = categories.find((c) => c.id === cid);
                  return <Chip key={cid} size="small" variant="outlined" label={cat?.name ?? cid} />;
                })}
                {(!r.categoryIds || r.categoryIds.length === 0) && (
                  <Typography variant="caption" color="text.secondary">
                    No {workCategoryPlural.toLowerCase()} linked
                  </Typography>
                )}
              </Box>
              <Stepper activeStep={3} alternativeLabel sx={{ pt: 1 }}>
                <Step completed>
                  <StepLabel>{r.categoryIds?.length ?? 0} {workCategorySingular}(s)</StepLabel>
                </Step>
                <Step completed>
                  <StepLabel>
                    {r.method === 'SYSTEM'
                      ? 'System Auto-Approval'
                      : `${r.approverUids?.length ?? 0} Sequential Approver(s)`}
                  </StepLabel>
                </Step>
                <Step completed>
                  <StepLabel>Auto-Create Work Order</StepLabel>
                </Step>
              </Stepper>
            </CardContent>
          </Card>
        ))}
        {rules.length === 0 && (
          <Typography variant="body2" color="text.secondary">
            No approval policies configured yet.
          </Typography>
        )}
      </Box>

      <Dialog open={open} onClose={() => !saving && setOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>{editingRule ? `Edit Approval Policy: ${editingRule.name}` : 'Create Approval Policy'}</DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: '12px !important' }}>
          <TextField label="Policy Name" value={name} onChange={(e) => setName(e.target.value)} required />

          <Autocomplete
            multiple
            options={(() => {
              const assignedByOtherRules = new Set<string>();
              for (const rule of rules) {
                if (editingRule && rule.id === editingRule.id) continue;
                for (const cid of rule.categoryIds ?? []) {
                  assignedByOtherRules.add(cid);
                }
              }
              return categories.filter((c) => c.isActive && !assignedByOtherRules.has(c.id));
            })()}
            value={selectedCategories}
            onChange={(_, val) => setSelectedCategories(val)}
            getOptionLabel={(c) => c.name}
            isOptionEqualToValue={(a, b) => a.id === b.id}
            noOptionsText={`No unassigned ${workCategoryPlural.toLowerCase()} available`}
            renderInput={(params) => (
              <TextField
                {...params}
                label={`Applicable ${workCategoryPlural} (1 or Many)`}
                placeholder={`Select unassigned ${workCategoryPlural.toLowerCase()}...`}
                helperText={`Only unassigned ${workCategoryPlural.toLowerCase()} are shown (1 Approval Policy per ${workCategorySingular.toLowerCase()}).`}
                required={selectedCategories.length === 0}
              />
            )}
          />

          <TextField
            select
            label="Approval Method"
            value={method}
            onChange={(e) => setMethod(e.target.value as 'SYSTEM' | 'SEQUENTIAL')}
          >
            <MenuItem value="SYSTEM">
              System Auto-Approval (Auto-Approve Service Counter / Work Request &amp; Auto-Convert to Work Order)
            </MenuItem>
            <MenuItem value="SEQUENTIAL">
              Sequential User Approval (Approve Step-by-Step, then Auto-Create Work Order)
            </MenuItem>
          </TextField>

          {method === 'SEQUENTIAL' && (
            <>
              <Autocomplete
                multiple
                options={activeUsers}
                value={selectedApprovers}
                onChange={(_, val) => setSelectedApprovers(val)}
                getOptionLabel={(u) => `${u.firstName} ${u.lastName} (@${u.username})`}
                isOptionEqualToValue={(a, b) => a.uid === b.uid}
                renderInput={(params) => (
                  <TextField
                    {...params}
                    label="Select Sequential Approvers (In Order)"
                    helperText="Approvers will approve one after another in the exact order shown below."
                  />
                )}
              />

              {selectedApprovers.length > 0 && (
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, p: 1.5, borderRadius: 1.5, border: '1px solid', borderColor: 'divider' }}>
                  <Typography variant="caption" fontWeight={700} color="text.secondary">
                    SEQUENTIAL APPROVAL ORDER ({selectedApprovers.length} STEP{selectedApprovers.length > 1 ? 'S' : ''})
                  </Typography>
                  {selectedApprovers.map((u, idx) => (
                    <Box
                      key={u.uid}
                      sx={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        px: 1.25,
                        py: 0.75,
                        borderRadius: 1,
                        bgcolor: 'action.hover',
                      }}
                    >
                      <Typography variant="body2" fontWeight={600}>
                        Step {idx + 1}: {u.firstName} {u.lastName} (@{u.username})
                      </Typography>
                      <Box sx={{ display: 'flex', gap: 0.25 }}>
                        <IconButton size="small" disabled={idx === 0} onClick={() => moveApprover(idx, -1)}>
                          <ArrowUpward fontSize="small" />
                        </IconButton>
                        <IconButton
                          size="small"
                          disabled={idx === selectedApprovers.length - 1}
                          onClick={() => moveApprover(idx, 1)}
                        >
                          <ArrowDownward fontSize="small" />
                        </IconButton>
                      </Box>
                    </Box>
                  ))}
                </Box>
              )}

              <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <Typography variant="body2">
                  Automatically create Work Order(s) after all approvers approve
                </Typography>
                <Switch
                  checked={autoCreateWorkOrder}
                  onChange={(e) => setAutoCreateWorkOrder(e.target.checked)}
                />
              </Box>
            </>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)} disabled={saving}>
            Cancel
          </Button>
          <Button
            variant="contained"
            onClick={handleSave}
            disabled={
              saving ||
              !name.trim() ||
              selectedCategories.length === 0 ||
              (method === 'SEQUENTIAL' && selectedApprovers.length === 0)
            }
          >
            {saving ? 'Saving...' : editingRule ? 'Save Changes' : 'Save Policy'}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={Boolean(viewTarget)} onClose={() => setViewTarget(null)} maxWidth="sm" fullWidth>
        <DialogTitle>
          Workflow Visualization: {viewTarget?.name}
        </DialogTitle>
        {viewTarget && (
          <DialogContent>
            <Box sx={{ display: 'flex', gap: 1, mb: 2, flexWrap: 'wrap' }}>
              <Chip
                size="small"
                label={viewTarget.method === 'SYSTEM' ? 'System Auto-Approval' : 'Sequential Approval'}
                color={viewTarget.method === 'SYSTEM' ? 'success' : 'primary'}
              />
              <Chip size="small" label={`Version ${viewTarget.version}`} variant="outlined" />
            </Box>
            <Divider sx={{ mb: 2 }} />
            <Stepper orientation="vertical" activeStep={4}>
              <Step completed>
                <StepLabel>Step 1: Work Request / Service Counter Created</StepLabel>
                <StepContent>
                  <Typography variant="body2" color="text.secondary">
                    Triggered automatically when a request is submitted for the linked {workCategoryPlural.toLowerCase()}.
                  </Typography>
                </StepContent>
              </Step>
              <Step completed>
                <StepLabel>Step 2: Linked {workCategoryPlural}</StepLabel>
                <StepContent>
                  <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
                    {(viewTarget.categoryIds ?? []).map((cid) => {
                      const cat = categories.find((c) => c.id === cid);
                      return (
                        <Chip key={cid} size="small" variant="outlined" label={cat?.name ?? cid} />
                      );
                    })}
                  </Box>
                </StepContent>
              </Step>
              <Step completed>
                <StepLabel>
                  Step 3:{' '}
                  {viewTarget.method === 'SYSTEM'
                    ? 'System Auto-Approval'
                    : 'Sequential Approver Chain'}
                </StepLabel>
                <StepContent>
                  {viewTarget.method === 'SYSTEM' ? (
                    <Typography variant="body2" color="text.secondary">
                      Automatically approved and tagged as &ldquo;System Auto-Approval&rdquo;.
                    </Typography>
                  ) : (
                    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
                      {(viewTarget.approverUids ?? []).map((uid, idx) => {
                        const u = activeUsers.find((usr) => usr.uid === uid);
                        return (
                          <Chip
                            key={uid}
                            size="small"
                            label={`Step ${idx + 1}: ${u ? `${u.firstName} ${u.lastName}` : uid}`}
                            color="secondary"
                            variant="outlined"
                            sx={{ width: 'fit-content' }}
                          />
                        );
                      })}
                    </Box>
                  )}
                </StepContent>
              </Step>
              <Step completed>
                <StepLabel>Step 4: Automatic Work Order Creation</StepLabel>
                <StepContent>
                  <Typography variant="body2" color="text.secondary">
                    Automatically converts into Work Order(s) once approved.
                  </Typography>
                </StepContent>
              </Step>
            </Stepper>
          </DialogContent>
        )}
        <DialogActions>
          <Button onClick={() => setViewTarget(null)}>Close</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={Boolean(deleteTarget)} onClose={() => setDeleteTarget(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Delete Approval Rule</DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            Are you sure you want to delete <strong>{deleteTarget?.name}</strong>? This action will be recorded in the audit log.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleteTarget(null)} disabled={deleting}>
            Cancel
          </Button>
          <Button variant="contained" color="error" onClick={handleDelete} disabled={deleting}>
            {deleting ? 'Deleting...' : 'Delete Rule'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};
