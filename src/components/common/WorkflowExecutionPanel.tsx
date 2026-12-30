import React, { useMemo, useState } from 'react';
import {
  Alert,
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
  LinearProgress,
  MenuItem,
  Step,
  StepLabel,
  Stepper,
  TextField,
  Typography,
} from '@mui/material';
import { ArrowForward, PersonAdd } from '@mui/icons-material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { collection, doc, getDoc, getDocs, orderBy, query, where } from 'firebase/firestore';
import { db } from '@/services/firebase/config';
import {
  assignOrReassignWork,
  resolveAvailableTransitions,
  transitionWorkflowStep,
  WorkflowEvaluationContext,
} from '@/services/operations/workflowEngineService';
import { useAuthStore } from '@/stores/authStore';
import { UserProfile } from '@/types/auth';
import {
  WorkAssignment,
  WorkCategoryWorkflowVersion,
  WorkWorkflowHistoryEntry,
  WorkWorkflowInstance,
} from '@/types/work';

interface Props {
  recordType: 'workRequest' | 'workOrder';
  recordId: string;
  recordNumber: string;
  categoryId: string;
  workflowInstanceId?: string;
  evaluationContext: WorkflowEvaluationContext;
  canAssign: boolean;
  onUpdated?: () => Promise<void>;
}

export const WorkflowExecutionPanel: React.FC<Props> = ({
  recordType,
  recordId,
  recordNumber,
  categoryId,
  workflowInstanceId,
  evaluationContext,
  canAssign,
  onUpdated,
}) => {
  const queryClient = useQueryClient();
  const { profile } = useAuthStore();
  const [transitionRemarks, setTransitionRemarks] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [assignOpen, setAssignOpen] = useState(false);
  const [selectedUsers, setSelectedUsers] = useState<UserProfile[]>([]);
  const [selectedTeamId, setSelectedTeamId] = useState('');
  const [assignRemarks, setAssignRemarks] = useState('');

  const { data: instance } = useQuery({
    queryKey: ['workflow-instance', workflowInstanceId, recordId],
    queryFn: async () => {
      if (workflowInstanceId) {
        const snap = await getDoc(doc(db, 'workWorkflowInstances', workflowInstanceId));
        if (snap.exists()) return { id: snap.id, ...snap.data() } as WorkWorkflowInstance;
      }
      const qSnap = await getDocs(
        query(collection(db, 'workWorkflowInstances'), where('recordId', '==', recordId)),
      );
      if (qSnap.empty) return null;
      return { id: qSnap.docs[0].id, ...qSnap.docs[0].data() } as WorkWorkflowInstance;
    },
    enabled: Boolean(workflowInstanceId || recordId),
  });

  const { data: workflowVersion } = useQuery({
    queryKey: ['workflow-version', instance?.workflowVersionId],
    queryFn: async () => {
      if (!instance?.workflowVersionId) return null;
      const snap = await getDoc(doc(db, 'workCategoryWorkflowVersions', instance.workflowVersionId));
      return snap.exists() ? ({ id: snap.id, ...snap.data() } as WorkCategoryWorkflowVersion) : null;
    },
    enabled: Boolean(instance?.workflowVersionId),
  });

  const { data: history = [] } = useQuery({
    queryKey: ['workflow-history', instance?.id],
    queryFn: async () => {
      if (!instance?.id) return [];
      const snap = await getDocs(
        query(
          collection(db, 'workWorkflowHistory'),
          where('workflowInstanceId', '==', instance.id),
          orderBy('timestamp', 'desc'),
        ),
      );
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as WorkWorkflowHistoryEntry);
    },
    enabled: Boolean(instance?.id),
  });

  const { data: assignment } = useQuery({
    queryKey: ['work-assignment', recordId],
    queryFn: async () => {
      const snap = await getDocs(
        query(collection(db, 'workAssignments'), where('recordId', '==', recordId)),
      );
      if (snap.empty) return null;
      return { id: snap.docs[0].id, ...snap.docs[0].data() } as WorkAssignment;
    },
    enabled: Boolean(recordId),
  });

  const { data: users = [] } = useQuery({
    queryKey: ['users'],
    queryFn: async () => {
      const snap = await getDocs(collection(db, 'users'));
      return snap.docs.map((d) => ({ uid: d.id, ...d.data() }) as UserProfile);
    },
  });

  const { data: teams = [] } = useQuery({
    queryKey: ['teams'],
    queryFn: async () => {
      const snap = await getDocs(collection(db, 'teams'));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as { id: string; name: string });
    },
  });

  const availableTransitions = useMemo(() => {
    if (!instance || !workflowVersion) return [];
    return resolveAvailableTransitions(workflowVersion, instance.currentStepId, evaluationContext);
  }, [instance, workflowVersion, evaluationContext]);

  if (!instance) return null;

  const totalSteps = instance.stepProgress?.length ?? 1;
  const completedSteps = (instance.stepProgress ?? []).filter((s) => s.state === 'Completed').length;
  const progressPct = Math.round((completedSteps / Math.max(1, totalSteps)) * 100);
  const activeStepIdx = (instance.stepProgress ?? []).findIndex((s) => s.state === 'Current');

  const assignedNames = (instance.assignedPersonnelUids ?? [])
    .map((uid) => {
      const u = users.find((usr) => usr.uid === uid);
      return u ? `${u.firstName} ${u.lastName}` : uid;
    })
    .join(', ');

  const teamName = teams.find((t) => t.id === instance.assignedTeamId)?.name;

  const handleTransition = async (targetStepId: string) => {
    if (!profile) return;
    setError(null);
    setSubmitting(true);
    try {
      await transitionWorkflowStep(
        {
          workflowInstanceId: instance.id,
          targetStepId,
          remarks: transitionRemarks || undefined,
          approvalGranted: evaluationContext.approvalResult === 'Approved',
        },
        profile,
      );
      setTransitionRemarks('');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['workflow-instance', workflowInstanceId, recordId] }),
        queryClient.invalidateQueries({ queryKey: ['workflow-history', instance.id] }),
      ]);
      if (onUpdated) await onUpdated();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Transition failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReassign = async () => {
    if (!profile) return;
    setSubmitting(true);
    setError(null);
    try {
      await assignOrReassignWork(
        {
          recordType,
          recordId,
          recordNumber,
          categoryId,
          workflowInstanceId: instance.id,
          stepId: instance.currentStepId,
          newPersonnelUids: selectedUsers.map((u) => u.uid),
          newTeamId: selectedTeamId || undefined,
          assignmentType: 'Manual',
          remarks: assignRemarks || undefined,
        },
        profile,
      );
      setAssignOpen(false);
      setAssignRemarks('');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['workflow-instance', workflowInstanceId, recordId] }),
        queryClient.invalidateQueries({ queryKey: ['work-assignment', recordId] }),
      ]);
      if (onUpdated) await onUpdated();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Reassignment failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Card sx={{ mb: 2.5 }}>
      <CardContent sx={{ p: 3, display: 'flex', flexDirection: 'column', gap: 2 }}>
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1 }}>
          <Box>
            <Typography variant="subtitle1" fontWeight={700}>
              Category Workflow &amp; Execution Progress (v{instance.workflowVersionNumber})
            </Typography>
            <Typography variant="caption" color="text.secondary">
              Current Step: <strong>{instance.currentStepName}</strong> • Status:{' '}
              <strong>{instance.currentStatusName}</strong>
            </Typography>
          </Box>
          <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
            <Chip size="small" label={instance.state} color={instance.state === 'Completed' ? 'success' : 'primary'} />
            {canAssign && (
              <Button
                size="small"
                variant="outlined"
                startIcon={<PersonAdd />}
                onClick={() => {
                  setSelectedUsers(users.filter((u) => instance.assignedPersonnelUids.includes(u.uid)));
                  setSelectedTeamId(instance.assignedTeamId ?? '');
                  setAssignOpen(true);
                }}
              >
                Assign / Reassign
              </Button>
            )}
          </Box>
        </Box>

        {error && <Alert severity="error">{error}</Alert>}

        <Box>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 0.5 }}>
            <Typography variant="caption" color="text.secondary">
              Workflow Progress
            </Typography>
            <Typography variant="caption" fontWeight={700}>
              {progressPct}% ({completedSteps}/{totalSteps} steps)
            </Typography>
          </Box>
          <LinearProgress variant="determinate" value={progressPct} sx={{ height: 8, borderRadius: 4 }} />
        </Box>

        <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap' }}>
          <Typography variant="caption" color="text.secondary">
            Assigned Team: <strong>{teamName || 'Unassigned'}</strong>
          </Typography>
          <Typography variant="caption" color="text.secondary">
            Assigned Personnel: <strong>{assignedNames || 'Unassigned'}</strong>
          </Typography>
        </Box>

        <Stepper activeStep={activeStepIdx >= 0 ? activeStepIdx : totalSteps} alternativeLabel>
          {(instance.stepProgress ?? []).map((sp) => (
            <Step key={sp.stepId} completed={sp.state === 'Completed'}>
              <StepLabel error={sp.state === 'Rejected' || sp.state === 'Cancelled'}>
                <Typography variant="caption" fontWeight={700} display="block">
                  {sp.stepName}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {sp.statusName}
                  {typeof sp.durationMinutes === 'number' ? ` (${sp.durationMinutes}m)` : ''}
                </Typography>
              </StepLabel>
            </Step>
          ))}
        </Stepper>

        {availableTransitions.length > 0 && instance.state !== 'Completed' && instance.state !== 'Cancelled' && (
          <>
            <Divider />
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.25 }}>
              <TextField
                size="small"
                label="Transition Remarks"
                value={transitionRemarks}
                onChange={(e) => setTransitionRemarks(e.target.value)}
                fullWidth
              />
              <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
                {availableTransitions.map(({ transition, targetStep }) => (
                  <Button
                    key={transition.id}
                    size="small"
                    variant="contained"
                    endIcon={<ArrowForward />}
                    disabled={submitting}
                    onClick={() => handleTransition(targetStep.id)}
                  >
                    {transition.label || targetStep.stepName}
                  </Button>
                ))}
              </Box>
            </Box>
          </>
        )}

        {(history.length > 0 || (assignment?.history?.length ?? 0) > 0) && (
          <>
            <Divider />
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, gap: 2 }}>
              <Box>
                <Typography variant="caption" fontWeight={700} color="text.secondary">
                  Workflow History ({history.length})
                </Typography>
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75, mt: 0.75, maxHeight: 160, overflowY: 'auto' }}>
                  {history.map((h) => (
                    <Box key={h.id} sx={{ p: 1, borderRadius: 1, bgcolor: 'action.hover' }}>
                      <Typography variant="caption" fontWeight={700} display="block">
                        {h.action}: {h.toStepName} ({h.toStatusName})
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        By {h.actorName}
                        {h.remarks ? ` — "${h.remarks}"` : ''}
                      </Typography>
                    </Box>
                  ))}
                </Box>
              </Box>

              <Box>
                <Typography variant="caption" fontWeight={700} color="text.secondary">
                  Assignment History ({assignment?.history?.length ?? 0})
                </Typography>
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75, mt: 0.75, maxHeight: 160, overflowY: 'auto' }}>
                  {(assignment?.history ?? []).map((ah, idx) => (
                    <Box key={idx} sx={{ p: 1, borderRadius: 1, bgcolor: 'action.hover' }}>
                      <Typography variant="caption" fontWeight={700} display="block">
                        {ah.assignmentType} Assignment by {ah.assignedByName}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {new Date(ah.timestamp).toLocaleString()}
                        {ah.remarks ? ` — "${ah.remarks}"` : ''}
                      </Typography>
                    </Box>
                  ))}
                </Box>
              </Box>
            </Box>
          </>
        )}
      </CardContent>

      <Dialog open={assignOpen} onClose={() => !submitting && setAssignOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Assign / Reassign Work ({recordNumber})</DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: '12px !important' }}>
          <TextField
            select
            size="small"
            label="Assigned Team"
            value={selectedTeamId}
            onChange={(e) => setSelectedTeamId(e.target.value)}
          >
            <MenuItem value="">None</MenuItem>
            {teams.map((t) => (
              <MenuItem key={t.id} value={t.id}>
                {t.name}
              </MenuItem>
            ))}
          </TextField>
          <Autocomplete
            multiple
            size="small"
            options={users.filter((u) => u.status === 'Active')}
            value={selectedUsers}
            onChange={(_, val) => setSelectedUsers(val)}
            getOptionLabel={(u) => `${u.firstName} ${u.lastName} (@${u.username})`}
            isOptionEqualToValue={(a, b) => a.uid === b.uid}
            renderInput={(params) => <TextField {...params} label="Assigned Personnel" />}
          />
          <TextField
            size="small"
            label="Assignment Remarks"
            value={assignRemarks}
            onChange={(e) => setAssignRemarks(e.target.value)}
            multiline
            rows={2}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setAssignOpen(false)} disabled={submitting}>
            Cancel
          </Button>
          <Button variant="contained" onClick={handleReassign} disabled={submitting}>
            {submitting ? 'Saving...' : 'Save Assignment'}
          </Button>
        </DialogActions>
      </Dialog>
    </Card>
  );
};
