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
import { ArrowForward, CheckCircle, CloudUpload, PersonAdd, Replay } from '@mui/icons-material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { collection, doc, getDoc, getDocs, orderBy, query, where } from 'firebase/firestore';
import { db } from '@/services/firebase/config';
import {
  assignOrReassignWork,
  computeWorkflowProgressPercent,
  resolveAvailableTransitions,
  reviewDesignSubmission,
  submitDesignForReview,
  transitionWorkflowStep,
  WorkflowEvaluationContext,
} from '@/services/operations/workflowEngineService';
import { useAuthStore } from '@/stores/authStore';
import { useUiStore } from '@/stores/uiStore';
import { UserProfile } from '@/types/auth';
import {
  DesignSubmission,
  WorkAssignment,
  WorkCategoryWorkflowVersion,
  WorkflowTask,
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

  const [designOpen, setDesignOpen] = useState(false);
  const [designFileUrl, setDesignFileUrl] = useState('');
  const [designFileName, setDesignFileName] = useState('');
  const [designRemarks, setDesignRemarks] = useState('');
  const [reviewRemarks, setReviewRemarks] = useState('');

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
    queryKey: ['teams-all-exec'],
    queryFn: async () => {
      const snap = await getDocs(collection(db, 'teams'));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as { id: string; name: string; status?: string });
    },
  });

  const { data: workflowTasks = [] } = useQuery({
    queryKey: ['workflow-tasks', instance?.id],
    queryFn: async () => {
      if (!instance?.id) return [];
      const snap = await getDocs(
        query(collection(db, 'workflowTasks'), where('workflowInstanceId', '==', instance.id)),
      );
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as WorkflowTask);
    },
    enabled: Boolean(instance?.id),
  });

  const { data: designSubmissions = [] } = useQuery({
    queryKey: ['design-submissions', recordId],
    queryFn: async () => {
      if (recordType !== 'workOrder') return [];
      const snap = await getDocs(
        query(collection(db, 'designSubmissions'), where('workOrderId', '==', recordId)),
      );
      return snap.docs
        .map((d) => ({ id: d.id, ...d.data() }) as DesignSubmission)
        .sort((a, b) => b.versionNumber - a.versionNumber);
    },
    enabled: recordType === 'workOrder' && Boolean(recordId),
  });

  const availableTransitions = useMemo(() => {
    if (!instance || !workflowVersion) return [];
    return resolveAvailableTransitions(workflowVersion, instance.currentStepId, evaluationContext);
  }, [instance, workflowVersion, evaluationContext]);

  if (!instance) return null;

  const totalSteps = instance.stepProgress?.length ?? 1;
  const activeStepIdxById = (instance.stepProgress ?? []).findIndex((s) => s.stepId === instance.currentStepId);
  const activeStepIdx =
    activeStepIdxById >= 0 ? activeStepIdxById : (instance.stepProgress ?? []).findIndex((s) => s.state === 'Current');
  const completedSteps = (instance.stepProgress ?? []).filter((s) => s.state === 'Completed').length;
  const currentStepNumber =
    instance.state === 'Completed'
      ? totalSteps
      : activeStepIdx >= 0
        ? activeStepIdx + 1
        : Math.max(1, completedSteps);
  const progressPct = computeWorkflowProgressPercent(
    instance.stepProgress,
    instance.currentStepId,
    instance.state,
  );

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
      await useUiStore.getState().withLoading(async () => {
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
      }, 'Updating workflow step...');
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
      await useUiStore.getState().withLoading(async () => {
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
      }, 'Reassigning work order...');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Reassignment failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const currentStep = workflowVersion?.steps?.find((s) => s.id === instance.currentStepId);

  const hasDesignStages = Boolean(
    workflowVersion?.steps?.some((s) => s.isDesignStage || s.isDesignReviewStage) || designSubmissions.length > 0,
  );
  const latestSubmission = designSubmissions[0] ?? null;
  const openReviewTask = workflowTasks.find((t) => t.status === 'For Review');
  const assignedTeamForCurrentStep = instance.assignedTeamId || currentStep?.responsibleTeamId;
  const isCurrentAssignedPersonnelOrTeam = Boolean(
    profile &&
      ((instance.assignedPersonnelUids ?? []).includes(profile.uid) ||
        (Boolean(profile.teamId) && Boolean(assignedTeamForCurrentStep) && profile.teamId === assignedTeamForCurrentStep)),
  );
  const canSubmitDesign =
    recordType === 'workOrder' &&
    hasDesignStages &&
    isCurrentAssignedPersonnelOrTeam &&
    instance.state !== 'Completed' &&
    instance.state !== 'Cancelled' &&
    (!latestSubmission || latestSubmission.status === 'Revision Requested');
  const canReviewDesign =
    recordType === 'workOrder' &&
    latestSubmission?.status === 'Submitted' &&
    Boolean(
      profile &&
        (openReviewTask?.assignedUserId === profile.uid ||
          instance.originCounterUserId === profile.uid ||
          profile.roleId === 'super_admin'),
    );

  const handleSubmitDesign = async () => {
    if (!profile || !designFileUrl.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      await useUiStore.getState().withLoading(async () => {
        await submitDesignForReview(
          {
            workOrderId: recordId,
            workOrderNumber: recordNumber,
            workflowInstanceId: instance.id,
            fileUrl: designFileUrl,
            fileName: designFileName,
            remarks: designRemarks,
          },
          profile,
        );
        setDesignOpen(false);
        setDesignFileUrl('');
        setDesignFileName('');
        setDesignRemarks('');
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['workflow-instance', workflowInstanceId, recordId] }),
          queryClient.invalidateQueries({ queryKey: ['workflow-tasks', instance.id] }),
          queryClient.invalidateQueries({ queryKey: ['design-submissions', recordId] }),
          queryClient.invalidateQueries({ queryKey: ['workflow-history', instance.id] }),
        ]);
        if (onUpdated) await onUpdated();
      }, 'Submitting design for review...');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Design submission failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReviewDesign = async (decision: 'Approve' | 'Request Revision') => {
    if (!profile || !latestSubmission) return;
    setSubmitting(true);
    setError(null);
    try {
      await useUiStore.getState().withLoading(async () => {
        await reviewDesignSubmission(
          {
            submissionId: latestSubmission.id,
            decision,
            remarks: reviewRemarks,
          },
          profile,
        );
        setReviewRemarks('');
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['workflow-instance', workflowInstanceId, recordId] }),
          queryClient.invalidateQueries({ queryKey: ['workflow-tasks', instance.id] }),
          queryClient.invalidateQueries({ queryKey: ['design-submissions', recordId] }),
          queryClient.invalidateQueries({ queryKey: ['workflow-history', instance.id] }),
        ]);
        if (onUpdated) await onUpdated();
      }, decision === 'Approve' ? 'Approving design...' : 'Requesting design revision...');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Design review action failed.');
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
              {progressPct}% (Step {currentStepNumber}/{totalSteps})
            </Typography>
          </Box>
          <LinearProgress variant="determinate" value={progressPct} sx={{ height: 8, borderRadius: 4 }} />
        </Box>

        <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', alignItems: 'center' }}>
          <Typography variant="caption" color="text.secondary">
            Assigned Team: <strong>{teamName || 'Unassigned'}</strong>
          </Typography>
          <Typography variant="caption" color="text.secondary">
            Assigned Personnel: <strong>{assignedNames || 'Unassigned'}</strong>
          </Typography>
          {instance.originCounterUserName && (
            <Chip
              size="small"
              variant="outlined"
              color="info"
              label={`Origin Creator: ${instance.originCounterUserName}`}
            />
          )}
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

        {hasDesignStages && (
          <>
            <Divider />
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1 }}>
                <Typography variant="subtitle2" fontWeight={700}>
                  Design Submissions &amp; Review ({designSubmissions.length})
                </Typography>
                {canSubmitDesign && (
                  <Button
                    size="small"
                    variant="contained"
                    startIcon={<CloudUpload />}
                    onClick={() => setDesignOpen(true)}
                  >
                    {latestSubmission?.status === 'Revision Requested' ? 'Submit Revised Design' : 'Submit For Review'}
                  </Button>
                )}
              </Box>

              {canReviewDesign && latestSubmission && (
                <Box sx={{ p: 1.5, borderRadius: 1.5, border: '1px solid', borderColor: 'warning.main', bgcolor: 'action.hover', display: 'flex', flexDirection: 'column', gap: 1.25 }}>
                  <Typography variant="caption" fontWeight={700} color="warning.main">
                    Design Review Action Required (v{latestSubmission.versionNumber})
                  </Typography>
                  <TextField
                    size="small"
                    label="Review Remarks / Revision Instructions"
                    value={reviewRemarks}
                    onChange={(e) => setReviewRemarks(e.target.value)}
                    multiline
                    rows={2}
                    fullWidth
                  />
                  <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
                    <Button
                      size="small"
                      variant="contained"
                      color="success"
                      startIcon={<CheckCircle />}
                      disabled={submitting}
                      onClick={() => handleReviewDesign('Approve')}
                    >
                      Approve Design
                    </Button>
                    <Button
                      size="small"
                      variant="outlined"
                      color="warning"
                      startIcon={<Replay />}
                      disabled={submitting}
                      onClick={() => handleReviewDesign('Request Revision')}
                    >
                      Request Revision
                    </Button>
                  </Box>
                </Box>
              )}

              {designSubmissions.map((sub) => (
                <Box key={sub.id} sx={{ p: 1.25, borderRadius: 1.5, border: '1px solid', borderColor: 'divider' }}>
                  <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1 }}>
                    <Typography variant="body2" fontWeight={700}>
                      Design v{sub.versionNumber} (Cycle #{sub.revisionCycle}) — {sub.submittedByName}
                    </Typography>
                    <Chip
                      size="small"
                      label={sub.status}
                      color={
                        sub.status === 'Approved'
                          ? 'success'
                          : sub.status === 'Revision Requested'
                            ? 'warning'
                            : sub.status === 'Rejected'
                              ? 'error'
                              : 'info'
                      }
                    />
                  </Box>
                  <Typography variant="caption" color="primary" display="block" sx={{ wordBreak: 'break-all', mt: 0.5 }}>
                    File:{' '}
                    {/^https?:\/\//i.test(sub.fileUrl) ? (
                      <a href={sub.fileUrl} target="_blank" rel="noopener noreferrer">
                        {sub.fileName || sub.fileUrl}
                      </a>
                    ) : (
                      sub.fileName || sub.fileUrl
                    )}
                  </Typography>
                  {sub.remarks && (
                    <Typography variant="caption" color="text.secondary" display="block">
                      Notes: {sub.remarks}
                    </Typography>
                  )}
                  {sub.reviewedByName && (
                    <Typography variant="caption" color="text.secondary" display="block">
                      Reviewed by {sub.reviewedByName}: {sub.reviewRemarks || sub.rejectionReason || sub.status}
                    </Typography>
                  )}
                </Box>
              ))}
            </Box>
          </>
        )}

        {workflowTasks.length > 0 && (
          <>
            <Divider />
            <Box>
              <Typography variant="caption" fontWeight={700} color="text.secondary">
                Workflow Tasks ({workflowTasks.length})
              </Typography>
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, mt: 0.75 }}>
                {workflowTasks.map((t) => (
                  <Chip
                    key={t.id}
                    size="small"
                    variant="outlined"
                    color={
                      t.status === 'Approved' || t.status === 'Completed'
                        ? 'success'
                        : t.status === 'For Review'
                          ? 'warning'
                          : t.status === 'Revision Requested' || t.status === 'Rejected'
                            ? 'error'
                            : 'default'
                    }
                    label={`${t.workflowStageName}: ${t.assignedUserName} (${t.status})`}
                  />
                ))}
              </Box>
            </Box>
          </>
        )}

        {Boolean(profile?.uid && (instance.assignedPersonnelUids ?? []).includes(profile.uid)) &&
          availableTransitions.length > 0 &&
          instance.state !== 'Completed' &&
          instance.state !== 'Cancelled' && (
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
            {teams
              .filter((t) => t.status === 'Active')
              .map((t) => (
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

      <Dialog open={designOpen} onClose={() => !submitting && setDesignOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Submit Design for Review ({recordNumber})</DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: '12px !important' }}>
          <TextField
            size="small"
            label="Design File Link / Attachment URL"
            placeholder="https://drive.google.com/... or local/UNC file path"
            value={designFileUrl}
            onChange={(e) => setDesignFileUrl(e.target.value)}
            required
          />
          <TextField
            size="small"
            label="File Name (Optional)"
            value={designFileName}
            onChange={(e) => setDesignFileName(e.target.value)}
          />
          <TextField
            size="small"
            label="Submission Remarks"
            value={designRemarks}
            onChange={(e) => setDesignRemarks(e.target.value)}
            multiline
            rows={2}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDesignOpen(false)} disabled={submitting}>
            Cancel
          </Button>
          <Button variant="contained" onClick={handleSubmitDesign} disabled={submitting || !designFileUrl.trim()}>
            {submitting ? 'Submitting...' : 'Submit for Review'}
          </Button>
        </DialogActions>
      </Dialog>
    </Card>
  );
};
