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
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { Add, DeleteOutline, Visibility } from '@mui/icons-material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { collection, deleteDoc, doc, getDocs, query, serverTimestamp, setDoc, where } from 'firebase/firestore';
import { db } from '@/services/firebase/config';
import { recordAuditLog } from '@/services/operations/auditService';
import { useAuthStore } from '@/stores/authStore';
import { UserProfile } from '@/types/auth';

interface ApprovalRuleDoc {
  id: string;
  name: string;
  method: 'SYSTEM' | 'HIERARCHY' | 'FIXED_WORKFLOW';
  logicOperator: 'AND' | 'OR';
  conditions: { field: string; operator: string; value: unknown }[];
  approverUids?: string[];
  isActive: boolean;
  version: number;
}

export const ApprovalRulesPage: React.FC = () => {
  const queryClient = useQueryClient();
  const { profile, hasPermission } = useAuthStore();
  const canManage = hasPermission('workflow_management', 'approval_rules', 'Manage');
  const canDelete = hasPermission('workflow_management', 'approval_rules', 'Delete') || canManage;

  const [open, setOpen] = useState(false);
  const [viewTarget, setViewTarget] = useState<ApprovalRuleDoc | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ApprovalRuleDoc | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [name, setName] = useState('');
  const [method, setMethod] = useState<'SYSTEM' | 'HIERARCHY' | 'FIXED_WORKFLOW'>('HIERARCHY');
  const [logicOperator, setLogicOperator] = useState<'AND' | 'OR'>('AND');
  const [condField, setCondField] = useState('priority');
  const [condOp, setCondOp] = useState('EQUALS');
  const [condVal, setCondVal] = useState('Low');
  const [selectedApprovers, setSelectedApprovers] = useState<UserProfile[]>([]);

  const { data: activeUsers = [] } = useQuery({
    queryKey: ['active-users-approvers'],
    queryFn: async () => {
      const snap = await getDocs(query(collection(db, 'users'), where('status', '==', 'Active')));
      return snap.docs.map((d) => ({ uid: d.id, ...d.data() }) as UserProfile);
    },
  });

  const { data: rules = [] } = useQuery({
    queryKey: ['approval-rules'],
    queryFn: async () => {
      const snap = await getDocs(collection(db, 'approvalRules'));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as ApprovalRuleDoc);
    },
  });

  const handleCreate = async () => {
    if (!name.trim()) return;
    const ref = doc(collection(db, 'approvalRules'));
    await setDoc(ref, {
      id: ref.id,
      name: name.trim(),
      method,
      logicOperator,
      conditions: [
        {
          field: condField,
          operator: condOp,
          value: condField === 'estimatedCost' ? Number(condVal) : condVal,
        },
      ],
      isActive: true,
      version: 1,
      approverUids: method === 'FIXED_WORKFLOW' ? selectedApprovers.map((u) => u.uid) : [],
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
        description: `Created approval rule "${name.trim()}" (${method})`,
      });
    }
    await queryClient.invalidateQueries({ queryKey: ['approval-rules'] });
    setOpen(false);
    setName('');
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
            Approval Rules &amp; Workflows
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Configure System Auto-Approval, Management Hierarchy, and Fixed Approval Workflows.
          </Typography>
        </Box>
        {canManage && (
          <Button variant="contained" startIcon={<Add />} onClick={() => setOpen(true)}>
            New Approval Rule
          </Button>
        )}
      </Box>

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, gap: 2 }}>
        {rules.map((r) => (
          <Card key={r.id}>
            <CardContent sx={{ p: 2.5 }}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1, gap: 1 }}>
                <Typography variant="subtitle1" fontWeight={700}>
                  {r.name}
                </Typography>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                  <Chip size="small" label={r.method} color="primary" />
                  <Tooltip title="Visualize Workflow">
                    <IconButton size="small" color="primary" onClick={() => setViewTarget(r)}>
                      <Visibility fontSize="small" />
                    </IconButton>
                  </Tooltip>
                  {canDelete && (
                    <Tooltip title="Delete Rule">
                      <IconButton size="small" color="error" onClick={() => setDeleteTarget(r)}>
                        <DeleteOutline fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  )}
                </Box>
              </Box>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                Logic: {r.logicOperator} • Conditions: {r.conditions?.length ?? 0} • Version {r.version}
              </Typography>
              <Stepper activeStep={3} alternativeLabel sx={{ pt: 1 }}>
                <Step completed>
                  <StepLabel>Trigger</StepLabel>
                </Step>
                <Step completed>
                  <StepLabel>{r.logicOperator} Rules</StepLabel>
                </Step>
                <Step completed>
                  <StepLabel>
                    {r.method === 'SYSTEM'
                      ? 'Auto-Approve'
                      : r.method === 'HIERARCHY'
                        ? 'Manager'
                        : `${r.approverUids?.length ?? 0} Approver(s)`}
                  </StepLabel>
                </Step>
                <Step completed>
                  <StepLabel>Outcome</StepLabel>
                </Step>
              </Stepper>
            </CardContent>
          </Card>
        ))}
        {rules.length === 0 && (
          <Typography variant="body2" color="text.secondary">
            No approval rules configured yet.
          </Typography>
        )}
      </Box>

      <Dialog open={open} onClose={() => setOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Create Approval Rule</DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: '12px !important' }}>
          <TextField label="Rule Name" value={name} onChange={(e) => setName(e.target.value)} required />
          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 2 }}>
            <TextField
              select
              label="Approval Method"
              value={method}
              onChange={(e) => setMethod(e.target.value as 'SYSTEM' | 'HIERARCHY' | 'FIXED_WORKFLOW')}
            >
              <MenuItem value="SYSTEM">Automatic / System Approval</MenuItem>
              <MenuItem value="HIERARCHY">Management Hierarchy</MenuItem>
              <MenuItem value="FIXED_WORKFLOW">Fixed Approval Workflow</MenuItem>
            </TextField>
            <TextField
              select
              label="Condition Logic"
              value={logicOperator}
              onChange={(e) => setLogicOperator(e.target.value as 'AND' | 'OR')}
            >
              <MenuItem value="AND">AND (All Match)</MenuItem>
              <MenuItem value="OR">OR (Any Match)</MenuItem>
            </TextField>
          </Box>
          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 1.5 }}>
            <TextField select label="Field" value={condField} onChange={(e) => setCondField(e.target.value)}>
              <MenuItem value="priority">Priority</MenuItem>
              <MenuItem value="estimatedCost">Estimated Cost</MenuItem>
              <MenuItem value="categoryId">Category ID</MenuItem>
            </TextField>
            <TextField select label="Operator" value={condOp} onChange={(e) => setCondOp(e.target.value)}>
              <MenuItem value="EQUALS">Equals</MenuItem>
              <MenuItem value="NOT_EQUALS">Not Equals</MenuItem>
              <MenuItem value="LESS_THAN">Less Than</MenuItem>
              <MenuItem value="GREATER_THAN">Greater Than</MenuItem>
            </TextField>
            <TextField label="Value" value={condVal} onChange={(e) => setCondVal(e.target.value)} />
          </Box>
          {method === 'FIXED_WORKFLOW' && (
            <Autocomplete
              multiple
              options={activeUsers}
              value={selectedApprovers}
              onChange={(_, val) => setSelectedApprovers(val)}
              getOptionLabel={(u) => `${u.firstName} ${u.lastName} (@${u.username})`}
              renderInput={(params) => <TextField {...params} label="Assigned Approvers" />}
            />
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)}>Cancel</Button>
          <Button variant="contained" onClick={handleCreate}>
            Save Rule
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={Boolean(viewTarget)} onClose={() => setViewTarget(null)} maxWidth="sm" fullWidth>
        <DialogTitle>
          Workflow Visualization: {viewTarget?.name}
        </DialogTitle>
        {viewTarget && (
          <DialogContent>
            <Box sx={{ display: 'flex', gap: 1, mb: 2 }}>
              <Chip size="small" label={viewTarget.method} color="primary" />
              <Chip size="small" label={`Logic: ${viewTarget.logicOperator}`} variant="outlined" />
              <Chip size="small" label={`Version ${viewTarget.version}`} variant="outlined" />
            </Box>
            <Divider sx={{ mb: 2 }} />
            <Stepper orientation="vertical" activeStep={4}>
              <Step completed>
                <StepLabel>Step 1: Work Request Submitted</StepLabel>
                <StepContent>
                  <Typography variant="body2" color="text.secondary">
                    A Work Request enters the approval evaluation engine.
                  </Typography>
                </StepContent>
              </Step>
              <Step completed>
                <StepLabel>Step 2: Condition Evaluation ({viewTarget.logicOperator})</StepLabel>
                <StepContent>
                  <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
                    {(viewTarget.conditions ?? []).map((c, idx) => (
                      <Chip
                        key={idx}
                        size="small"
                        variant="outlined"
                        label={`${c.field} ${c.operator} ${String(c.value)}`}
                        sx={{ width: 'fit-content' }}
                      />
                    ))}
                  </Box>
                </StepContent>
              </Step>
              <Step completed>
                <StepLabel>
                  Step 3:{' '}
                  {viewTarget.method === 'SYSTEM'
                    ? 'Automatic System Approval'
                    : viewTarget.method === 'HIERARCHY'
                      ? 'Management Hierarchy Review'
                      : 'Fixed Approver(s) Review'}
                </StepLabel>
                <StepContent>
                  {viewTarget.method === 'SYSTEM' ? (
                    <Typography variant="body2" color="text.secondary">
                      Automatically approved by the system when all conditions match.
                    </Typography>
                  ) : viewTarget.method === 'HIERARCHY' ? (
                    <Typography variant="body2" color="text.secondary">
                      Routed to the requester&apos;s Immediate Manager (reportsToUid) with self-approval prevention.
                    </Typography>
                  ) : (
                    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
                      {(viewTarget.approverUids ?? []).length > 0 ? (
                        (viewTarget.approverUids ?? []).map((uid) => {
                          const u = activeUsers.find((usr) => usr.uid === uid);
                          return (
                            <Chip
                              key={uid}
                              size="small"
                              label={u ? `${u.firstName} ${u.lastName}` : uid}
                              color="secondary"
                              variant="outlined"
                            />
                          );
                        })
                      ) : (
                        <Typography variant="body2" color="text.secondary">
                          No specific approvers assigned.
                        </Typography>
                      )}
                    </Box>
                  )}
                </StepContent>
              </Step>
              <Step completed>
                <StepLabel>Step 4: Final Decision &amp; Work Order Eligibility</StepLabel>
                <StepContent>
                  <Typography variant="body2" color="text.secondary">
                    Approved requests become eligible for Work Order conversion per category policy.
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
