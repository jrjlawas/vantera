import React, { useMemo, useState } from 'react';
import {
  Alert,
  Autocomplete,
  Avatar,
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
  Grid2 as Grid,
  InputAdornment,
  Step,
  StepLabel,
  Stepper,
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { Check, Close, EditNote, Forward, Search } from '@mui/icons-material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { collection, getDocs, limit, orderBy, query, where } from 'firebase/firestore';
import { useNavigate } from 'react-router-dom';
import { db } from '@/services/firebase/config';
import { delegateApprovalInstance, submitApprovalDecision } from '@/services/operations/workService';
import { useAuthStore } from '@/stores/authStore';
import { UserProfile } from '@/types/auth';

interface ApprovalInstance {
  id: string;
  workRequestId: string;
  requestNumber?: string;
  requestTitle?: string;
  method: string;
  status: string;
  approvalTag?: string;
  ruleVersion: number;
  approverUids?: string[];
  currentStepIndex?: number;
  createdAt?: { toDate?: () => Date };
  actions?: { actorName: string; decision: string; comment?: string; timestamp?: string }[];
}

export const ApprovalsPage: React.FC = () => {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { profile, hasPermission } = useAuthStore();
  const canApprove =
    hasPermission('approval_management', 'approvals', 'Approve') ||
    hasPermission('approval_management', 'approvals', 'Manage');
  const canReject =
    hasPermission('approval_management', 'approvals', 'Reject') ||
    hasPermission('approval_management', 'approvals', 'Manage');
  const canDelegate =
    hasPermission('approval_management', 'approvals', 'Assign') ||
    hasPermission('approval_management', 'approvals', 'Manage');

  const [tab, setTab] = useState<'all' | 'mine' | 'Pending' | 'Approved' | 'Rejected'>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [selected, setSelected] = useState<ApprovalInstance | null>(null);
  const [delegateTarget, setDelegateTarget] = useState<ApprovalInstance | null>(null);
  const [delegateUser, setDelegateUser] = useState<UserProfile | null>(null);
  const [delegateReason, setDelegateReason] = useState('');
  const [comment, setComment] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const { data: instances = [] } = useQuery({
    queryKey: ['approval-instances'],
    queryFn: async () => {
      const snap = await getDocs(query(collection(db, 'approvalInstances'), orderBy('createdAt', 'desc'), limit(100)));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as ApprovalInstance);
    },
  });

  const { data: activeUsers = [] } = useQuery({
    queryKey: ['active-users-approvals'],
    queryFn: async () => {
      const snap = await getDocs(query(collection(db, 'users'), where('status', '==', 'Active'), limit(100)));
      return snap.docs.map((d) => ({ uid: d.id, ...d.data() }) as UserProfile);
    },
  });

  const isAssignedToMe = (inst: ApprovalInstance): boolean => {
    if (!profile?.uid || inst.status !== 'Pending') return false;
    const approvers = inst.approverUids ?? [];
    if ((inst.method === 'SEQUENTIAL' || inst.method === 'FIXED_WORKFLOW') && approvers.length > 0) {
      return approvers[inst.currentStepIndex ?? 0] === profile.uid;
    }
    return approvers.includes(profile.uid);
  };

  const counts = useMemo(() => {
    const pending = instances.filter((i) => i.status === 'Pending');
    const mine = pending.filter((i) => {
      if (!profile?.uid) return false;
      const approvers = i.approverUids ?? [];
      if ((i.method === 'SEQUENTIAL' || i.method === 'FIXED_WORKFLOW') && approvers.length > 0) {
        return approvers[i.currentStepIndex ?? 0] === profile.uid;
      }
      return approvers.includes(profile.uid);
    });
    return {
      total: instances.length,
      pending: pending.length,
      mine: mine.length,
      approved: instances.filter((i) => i.status === 'Approved').length,
      rejected: instances.filter((i) => i.status === 'Rejected' || i.status === 'Revision Required').length,
    };
  }, [instances, profile?.uid]);

  const filteredInstances = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    return instances.filter((inst) => {
      if (tab === 'mine') {
        if (inst.status !== 'Pending' || !profile?.uid) return false;
        const approvers = inst.approverUids ?? [];
        const match =
          (inst.method === 'SEQUENTIAL' || inst.method === 'FIXED_WORKFLOW') && approvers.length > 0
            ? approvers[inst.currentStepIndex ?? 0] === profile.uid
            : approvers.includes(profile.uid);
        if (!match) return false;
      } else if (tab !== 'all' && inst.status !== tab) {
        return false;
      }
      if (!term) return true;
      return (
        (inst.requestNumber || '').toLowerCase().includes(term) ||
        (inst.requestTitle || '').toLowerCase().includes(term) ||
        inst.workRequestId.toLowerCase().includes(term)
      );
    });
  }, [instances, tab, searchTerm, profile?.uid]);

  const handleDecision = async (decision: 'Approve' | 'Reject' | 'Request Revision') => {
    if (!selected || !profile) return;
    setError(null);
    setSubmitting(true);
    try {
      await submitApprovalDecision({ instanceId: selected.id, decision, comment }, profile);
      await queryClient.invalidateQueries({ queryKey: ['approval-instances'] });
      await queryClient.invalidateQueries({ queryKey: ['work-requests'] });
      await queryClient.invalidateQueries({ queryKey: ['work-orders'] });
      setSelected(null);
      setComment('');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Approval action failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelegate = async () => {
    if (!delegateTarget || !delegateUser || !profile) return;
    setError(null);
    setSubmitting(true);
    try {
      await delegateApprovalInstance(
        {
          instanceId: delegateTarget.id,
          delegateToUid: delegateUser.uid,
          delegateToName: `${delegateUser.firstName} ${delegateUser.lastName}`,
          reason: delegateReason,
        },
        profile,
      );
      await queryClient.invalidateQueries({ queryKey: ['approval-instances'] });
      setDelegateTarget(null);
      setDelegateUser(null);
      setDelegateReason('');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Delegation failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
      <Box>
        <Typography variant="h5" fontWeight={700}>
          Approval Management
        </Typography>
        <Typography variant="body2" color="text.secondary">
          Enterprise approval queue with self-approval prevention, revision requests, delegation, and full decision history.
        </Typography>
      </Box>

      <Grid container spacing={2}>
        {[
          { label: 'Assigned to Me', value: counts.mine, color: 'warning.main' },
          { label: 'Total Pending', value: counts.pending, color: 'primary.main' },
          { label: 'Approved', value: counts.approved, color: 'success.main' },
          { label: 'Rejected / Revision', value: counts.rejected, color: 'error.main' },
        ].map((kpi) => (
          <Grid key={kpi.label} size={{ xs: 6, md: 3 }}>
            <Card>
              <CardContent sx={{ p: 2 }}>
                <Typography variant="caption" color="text.secondary" fontWeight={600}>
                  {kpi.label}
                </Typography>
                <Typography variant="h4" fontWeight={700} sx={{ color: kpi.color, mt: 0.25 }}>
                  {kpi.value}
                </Typography>
              </CardContent>
            </Card>
          </Grid>
        ))}
      </Grid>

      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 2 }}>
        <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ borderBottom: 1, borderColor: 'divider' }}>
          <Tab label={`All (${counts.total})`} value="all" />
          <Tab label={`Assigned to Me (${counts.mine})`} value="mine" />
          <Tab label={`Pending (${counts.pending})`} value="Pending" />
          <Tab label={`Approved (${counts.approved})`} value="Approved" />
          <Tab label="Rejected" value="Rejected" />
        </Tabs>

        <TextField
          size="small"
          placeholder="Search Request # or title..."
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          sx={{ minWidth: 240 }}
          InputProps={{
            startAdornment: (
              <InputAdornment position="start">
                <Search fontSize="small" />
              </InputAdornment>
            ),
          }}
        />
      </Box>

      {error && <Alert severity="error">{error}</Alert>}

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, gap: 2 }}>
        {filteredInstances.map((inst) => {
          const isResolved = inst.status === 'Approved' || inst.status === 'Rejected';
          const activeStep = isResolved ? 3 : 2;
          const approvers = (inst.approverUids ?? []).map((uid) => activeUsers.find((u) => u.uid === uid)).filter(Boolean) as UserProfile[];

          return (
            <Card key={inst.id}>
              <CardContent sx={{ p: 2.5, display: 'flex', flexDirection: 'column', gap: 1.75 }}>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 1 }}>
                  <Box sx={{ minWidth: 0 }}>
                    <Typography
                      variant="subtitle1"
                      fontWeight={700}
                      sx={{ cursor: 'pointer', '&:hover': { textDecoration: 'underline' } }}
                      onClick={() => navigate(`/work-requests/${inst.workRequestId}`)}
                    >
                      {inst.requestNumber || inst.workRequestId}
                    </Typography>
                    {inst.requestTitle && (
                      <Typography variant="body2" color="text.secondary" noWrap>
                        {inst.requestTitle}
                      </Typography>
                    )}
                    <Typography variant="caption" color="text.secondary">
                      Method: {inst.method} • Rule v{inst.ruleVersion}
                      {inst.createdAt?.toDate ? ` • ${inst.createdAt.toDate().toLocaleDateString()}` : ''}
                    </Typography>
                  </Box>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexShrink: 0, flexWrap: 'wrap' }}>
                    {inst.approvalTag && <Chip size="small" label={inst.approvalTag} color="info" />}
                    {(inst.method === 'SEQUENTIAL' || inst.method === 'FIXED_WORKFLOW') && approvers.length > 0 && inst.status === 'Pending' && (
                      <Chip
                        size="small"
                        label={`Step ${(inst.currentStepIndex ?? 0) + 1} of ${approvers.length}`}
                        color="primary"
                        variant="outlined"
                      />
                    )}
                    {isAssignedToMe(inst) && <Chip size="small" label="Assigned to Me" color="secondary" variant="outlined" />}
                    <Chip
                      size="small"
                      label={inst.status}
                      color={
                        inst.status === 'Approved'
                          ? 'success'
                          : inst.status === 'Rejected' || inst.status === 'Revision Required'
                            ? 'error'
                            : 'warning'
                      }
                    />
                  </Box>
                </Box>

                {approvers.length > 0 && (
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                    <Typography variant="caption" color="text.secondary" fontWeight={600}>
                      {inst.method === 'SEQUENTIAL' ? 'Sequential Approvers:' : 'Assigned Approvers:'}
                    </Typography>
                    {approvers.map((u, idx) => {
                      const stepIdx = inst.currentStepIndex ?? 0;
                      const isDone = inst.status === 'Approved' || idx < stepIdx;
                      const isCurrent = inst.status === 'Pending' && idx === stepIdx;
                      return (
                        <Chip
                          key={u.uid}
                          size="small"
                          color={isDone ? 'success' : isCurrent ? 'primary' : 'default'}
                          variant={isCurrent ? 'filled' : 'outlined'}
                          avatar={<Avatar src={u.profilePicture || undefined}>{u.firstName[0]}</Avatar>}
                          label={`${idx + 1}. ${u.firstName} ${u.lastName}${isDone ? ' ✓' : isCurrent ? ' (Current)' : ''}`}
                        />
                      );
                    })}
                  </Box>
                )}

                <Stepper activeStep={activeStep} alternativeLabel>
                  <Step completed>
                    <StepLabel>Submitted</StepLabel>
                  </Step>
                  <Step completed>
                    <StepLabel>Rule ({inst.method})</StepLabel>
                  </Step>
                  <Step completed={isResolved}>
                    <StepLabel error={inst.status === 'Rejected' || inst.status === 'Revision Required'}>
                      {isResolved || inst.status === 'Revision Required' ? inst.status : 'Awaiting Review'}
                    </StepLabel>
                  </Step>
                </Stepper>

                {inst.actions && inst.actions.length > 0 && (
                  <>
                    <Divider />
                    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
                      <Typography variant="caption" fontWeight={700} color="text.secondary">
                        Decision History
                      </Typography>
                      {inst.actions.map((act, i) => (
                        <Typography key={i} variant="caption" color="text.secondary">
                          • <strong>{act.actorName}</strong> — {act.decision}
                          {act.comment ? `: "${act.comment}"` : ''}
                        </Typography>
                      ))}
                    </Box>
                  </>
                )}

                {inst.status === 'Pending' &&
                  (canApprove || canReject || canDelegate) &&
                  ((inst.method !== 'SEQUENTIAL' && inst.method !== 'FIXED_WORKFLOW') ||
                    approvers.length === 0 ||
                    isAssignedToMe(inst) ||
                    canDelegate) && (
                    <Box sx={{ display: 'flex', gap: 1, justifyContent: 'flex-end', pt: 0.5 }}>
                      {canDelegate && (
                        <Button
                          size="small"
                          variant="outlined"
                          startIcon={<Forward />}
                          onClick={() => setDelegateTarget(inst)}
                        >
                          Delegate
                        </Button>
                      )}
                      {(canApprove || canReject) &&
                        ((inst.method !== 'SEQUENTIAL' && inst.method !== 'FIXED_WORKFLOW') ||
                          approvers.length === 0 ||
                          isAssignedToMe(inst)) && (
                          <Button size="small" variant="contained" onClick={() => setSelected(inst)}>
                            Review &amp; Decide
                          </Button>
                        )}
                    </Box>
                  )}
              </CardContent>
            </Card>
          );
        })}
        {filteredInstances.length === 0 && (
          <Typography variant="body2" color="text.secondary">
            No approval instances match the selected filter.
          </Typography>
        )}
      </Box>

      <Dialog open={Boolean(selected)} onClose={() => setSelected(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Approval Decision</DialogTitle>
        <DialogContent sx={{ pt: '12px !important', display: 'flex', flexDirection: 'column', gap: 1.5 }}>
          <Typography variant="body2" color="text.secondary">
            Request: <strong>{selected?.requestNumber || selected?.workRequestId}</strong>
          </Typography>
          <TextField
            label="Approval Comment / Remarks"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            multiline
            rows={3}
            fullWidth
          />
        </DialogContent>
        <DialogActions sx={{ flexWrap: 'wrap', gap: 1 }}>
          {canApprove && (
            <Button
              color="warning"
              startIcon={<EditNote />}
              disabled={submitting}
              onClick={() => handleDecision('Request Revision')}
            >
              Request Revision
            </Button>
          )}
          {canReject && (
            <Button
              color="error"
              startIcon={<Close />}
              disabled={submitting}
              onClick={() => handleDecision('Reject')}
            >
              Reject
            </Button>
          )}
          {canApprove && (
            <Button
              variant="contained"
              color="success"
              startIcon={<Check />}
              disabled={submitting}
              onClick={() => handleDecision('Approve')}
            >
              Approve
            </Button>
          )}
        </DialogActions>
      </Dialog>

      <Dialog open={Boolean(delegateTarget)} onClose={() => setDelegateTarget(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Delegate Approval</DialogTitle>
        <DialogContent sx={{ pt: '12px !important', display: 'flex', flexDirection: 'column', gap: 2 }}>
          <Autocomplete
            options={activeUsers.filter((u) => u.uid !== profile?.uid)}
            value={delegateUser}
            onChange={(_, val) => setDelegateUser(val)}
            getOptionLabel={(u) => `${u.firstName} ${u.lastName} (@${u.username})`}
            renderInput={(params) => <TextField {...params} label="Delegate To Approver" required />}
          />
          <TextField
            label="Delegation Reason (Optional)"
            value={delegateReason}
            onChange={(e) => setDelegateReason(e.target.value)}
            multiline
            rows={2}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDelegateTarget(null)} disabled={submitting}>
            Cancel
          </Button>
          <Button
            variant="contained"
            startIcon={<Forward />}
            disabled={!delegateUser || submitting}
            onClick={handleDelegate}
          >
            {submitting ? 'Delegating...' : 'Delegate'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};
