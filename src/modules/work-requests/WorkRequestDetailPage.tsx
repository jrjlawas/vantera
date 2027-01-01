import React, { useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Divider,
  Grid2 as Grid,
  Step,
  StepLabel,
  Stepper,
  TextField,
  Typography,
} from '@mui/material';
import { ArrowBack, CheckCircle, ContentCopy, Engineering, OpenInNew, Print, QrCode2, Rule } from '@mui/icons-material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { collection, doc, getDoc, getDocs, limit, query, where } from 'firebase/firestore';
import { useNavigate, useParams } from 'react-router-dom';
import { db } from '@/services/firebase/config';
import {
  createWorkOrder,
  evaluateApprovalForWorkRequest,
  regenerateReceiptForRecord,
  resubmitWorkRequest,
  submitApprovalDecision,
  transitionWorkRequestStatus,
} from '@/services/operations/workService';
import { HalfA4ReceiptDialog, ReceiptViewData } from '@/components/dialogs/HalfA4ReceiptDialog';
import { LoadingOverlay } from '@/components/feedback/LoadingOverlay';
import { UserProfile } from '@/types/auth';
import { WorkRequest } from '@/types/work';
import { useAuthStore } from '@/stores/authStore';
import { useUiStore } from '@/stores/uiStore';

export const WorkRequestDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { profile, hasPermission } = useAuthStore();

  const canApprove = hasPermission('work_requests', 'requests', 'Approve');
  const canCreate =
    hasPermission('service_counter', 'counter', 'Create') ||
    hasPermission('work_requests', 'requests', 'Create');
  const canCreateWo = hasPermission('work_orders', 'orders', 'Create');

  const [remarks, setRemarks] = useState('');
  const [receiptData, setReceiptData] = useState<ReceiptViewData | null>(null);
  const [regeneratingReceipt, setRegeneratingReceipt] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [resubmitTitle, setResubmitTitle] = useState('');
  const [resubmitDesc, setResubmitDesc] = useState('');
  const [resubmitNotes, setResubmitNotes] = useState('');
  const [resubmitLink, setResubmitLink] = useState('');
  const [resubmitting, setResubmitting] = useState(false);

  const { data: wr, isLoading } = useQuery({
    queryKey: ['work-request-detail', id],
    queryFn: async () => {
      if (!id) return null;
      const snap = await getDoc(doc(db, 'workRequests', id));
      return snap.exists() ? ({ id: snap.id, ...snap.data() } as WorkRequest) : null;
    },
    enabled: Boolean(id),
  });

  interface ApprovalInstSummary {
    id: string;
    method: string;
    status: string;
    ruleVersion: number;
    approverUids?: string[];
    currentStepIndex?: number;
    serviceItemIds?: string[];
  }

  const { data: approvalInstances = [] } = useQuery({
    queryKey: ['work-request-approval-instances', id],
    queryFn: async () => {
      if (!id) return [];
      const snap = await getDocs(
        query(collection(db, 'approvalInstances'), where('workRequestId', '==', id), limit(25)),
      );
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as ApprovalInstSummary);
    },
    enabled: Boolean(id),
  });

  const { data: allUsers = [] } = useQuery({
    queryKey: ['work-request-approver-users'],
    queryFn: async () => {
      const snap = await getDocs(query(collection(db, 'users'), limit(200)));
      return snap.docs.map((d) => ({ uid: d.id, ...d.data() }) as UserProfile);
    },
  });

  const approvalInst =
    approvalInstances.find((i) => i.id === wr?.approvalInstanceId) ??
    approvalInstances.find((i) => i.status === 'Pending') ??
    approvalInstances[0] ??
    null;

  const { data: wrLogs = [] } = useQuery({
    queryKey: ['work-request-history', id],
    queryFn: async () => {
      if (!id) return [];
      const snap = await getDocs(
        query(collection(db, 'workRequestHistory'), where('workRequestId', '==', id), limit(100)),
      );
      return snap.docs
        .map(
          (d) =>
            ({ id: d.id, ...d.data() }) as {
              id: string;
              action: string;
              actorName: string;
              publicNote?: string;
              revisionNumber?: number;
              timestamp?: { toDate?: () => Date };
            },
        )
        .sort((a, b) => (b.timestamp?.toDate?.()?.getTime() ?? 0) - (a.timestamp?.toDate?.()?.getTime() ?? 0));
    },
    enabled: Boolean(id),
  });

  const { data: auditEntries = [] } = useQuery({
    queryKey: ['work-request-audit', id],
    queryFn: async () => {
      if (!id) return [];
      const snap = await getDocs(
        query(collection(db, 'auditLogs'), where('targetRecordId', '==', id), limit(50)),
      );
      return snap.docs
        .map(
          (d) =>
            ({ id: d.id, ...d.data() }) as {
              id: string;
              action: string;
              actorName: string;
              description: string;
              timestamp?: { toDate?: () => Date };
            },
        )
        .sort((a, b) => (b.timestamp?.toDate?.()?.getTime() ?? 0) - (a.timestamp?.toDate?.()?.getTime() ?? 0));
    },
    enabled: Boolean(id),
  });

  const refreshAll = async () => {
    await queryClient.invalidateQueries({ queryKey: ['work-request-detail', id] });
    await queryClient.invalidateQueries({ queryKey: ['work-request-approval-instances', id] });
    await queryClient.invalidateQueries({ queryKey: ['work-request-history', id] });
    await queryClient.invalidateQueries({ queryKey: ['work-request-audit', id] });
    await queryClient.invalidateQueries({ queryKey: ['work-requests'] });
    await queryClient.invalidateQueries({ queryKey: ['approval-instances'] });
    await queryClient.invalidateQueries({ queryKey: ['work-orders'] });
  };

  const pendingInstances = approvalInstances.filter((i) => i.status === 'Pending');
  const myPendingInstance = pendingInstances.find((inst) => {
    if (!profile?.uid) return false;
    const approvers = inst.approverUids ?? [];
    if (approvers.length === 0) return false;
    if (inst.method === 'SEQUENTIAL' || inst.method === 'FIXED_WORKFLOW') {
      return approvers[inst.currentStepIndex ?? 0] === profile.uid;
    }
    return approvers.includes(profile.uid);
  });

  const hasAssignedPendingInstances = pendingInstances.some((i) => (i.approverUids ?? []).length > 0);
  const isApprovalResolved =
    !wr ||
    ['Approved', 'Rejected', 'Converted to Work Order', 'Cancelled', 'Completed'].includes(wr.status) ||
    ['Approved', 'Rejected'].includes(wr.approvalStatus ?? '');
  const canViewEvaluationActions =
    !isApprovalResolved &&
    wr?.approvalTag !== 'System Auto-Approval' &&
    !(approvalInstances.length > 0 && approvalInstances.every((i) => i.method === 'SYSTEM')) &&
    (Boolean(myPendingInstance) ||
      (pendingInstances.length === 0 && approvalInstances.length === 0 && canApprove));

  const handleInstanceDecision = async (decision: 'Approve' | 'Reject') => {
    if (!wr || !profile || !myPendingInstance) return;
    setActionError(null);
    try {
      await useUiStore.getState().withLoading(async () => {
        await submitApprovalDecision({ instanceId: myPendingInstance.id, decision, comment: remarks }, profile);
        setRemarks('');
        await refreshAll();
      }, `${decision === 'Approve' ? 'Approving' : 'Rejecting'} Work Request...`);
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Approval action failed.');
    }
  };

  const handleTransition = async (newStatus: string) => {
    if (!wr || !profile) return;
    setActionError(null);
    try {
      await useUiStore.getState().withLoading(async () => {
        await transitionWorkRequestStatus(
          { workRequestId: wr.id, newStatus, internalRemarks: remarks || undefined },
          profile,
        );
        setRemarks('');
        await refreshAll();
      }, `Updating status to ${newStatus}...`);
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Status update failed.');
    }
  };

  const handleEvaluateRules = async () => {
    if (!wr || !profile) return;
    setActionError(null);
    try {
      await useUiStore.getState().withLoading(async () => {
        await evaluateApprovalForWorkRequest(wr.id, profile);
        await refreshAll();
      }, 'Evaluating approval rules...');
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Rule evaluation failed.');
    }
  };

  const handleConvertToWo = async (serviceItemId?: string) => {
    if (!wr || !profile) return;
    setActionError(null);
    try {
      await useUiStore.getState().withLoading(async () => {
        const items = wr.serviceItems ?? [];
        if (serviceItemId) {
          const target = items.find((it) => it.id === serviceItemId);
          if (!target) return;
          await createWorkOrder(
            {
              source: 'Converted',
              linkedWorkRequestId: wr.id,
              serviceItemId: target.id,
              title: target.title,
              description: target.description,
              categoryId: target.categoryId,
              priority: wr.priority,
              dynamicData: target.dynamicData ?? {},
            },
            profile,
          );
        } else if (items.length > 0) {
          const unconverted = items.filter((it) => !it.linkedWorkOrderId);
          for (const it of unconverted) {
            await createWorkOrder(
              {
                source: 'Converted',
                linkedWorkRequestId: wr.id,
                serviceItemId: it.id,
                title: it.title,
                description: it.description,
                categoryId: it.categoryId,
                priority: wr.priority,
                dynamicData: it.dynamicData ?? {},
              },
              profile,
            );
          }
        } else {
          await createWorkOrder(
            {
              source: 'Converted',
              linkedWorkRequestId: wr.id,
              title: wr.title,
              description: wr.description,
              categoryId: wr.categoryId,
              priority: wr.priority,
              dynamicData: wr.dynamicData ?? {},
            },
            profile,
          );
        }
        await queryClient.invalidateQueries({ queryKey: ['work-orders'] });
        await refreshAll();
      }, 'Creating Work Order...');
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Conversion failed.');
    }
  };

  if (isLoading) {
    return (
      <Box sx={{ py: 8, textAlign: 'center' }}>
        <CircularProgress />
      </Box>
    );
  }

  if (!wr) {
    return (
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, maxWidth: 500 }}>
        <Alert severity="warning">Work Request not found.</Alert>
        <Button startIcon={<ArrowBack />} onClick={() => navigate('/work-requests')}>
          Back to Work Requests
        </Button>
      </Box>
    );
  }

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 2 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}>
          <Button variant="outlined" size="small" startIcon={<ArrowBack />} onClick={() => navigate('/work-requests')}>
            Back
          </Button>
          <Typography variant="h5" fontWeight={700}>
            {wr.requestNumber}
          </Typography>
          <Chip
            label={wr.status}
            color={wr.status === 'Partially Approved' ? 'warning' : wr.status === 'Approved' ? 'success' : 'primary'}
            size="small"
          />
          {wr.approvalTag && <Chip label={wr.approvalTag} color="info" size="small" />}
          <Chip
            label={wr.priority}
            color={wr.priority === 'Critical' || wr.priority === 'High' ? 'error' : 'default'}
            size="small"
            variant="outlined"
          />
        </Box>

        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
          {canCreate && (
            <Button
              variant="outlined"
              startIcon={<ContentCopy />}
              onClick={() => navigate(`/service-counter?copyFrom=${wr.id}`)}
            >
              Create New from This
            </Button>
          )}
          {wr.linkedWorkOrderId && (
            <Button
              variant="contained"
              color="secondary"
              startIcon={<Engineering />}
              onClick={() => navigate(`/work-orders/${wr.linkedWorkOrderId}`)}
            >
              View Work Order ({wr.linkedWorkOrderNumber})
            </Button>
          )}
          <Button
            variant="outlined"
            startIcon={<QrCode2 />}
            disabled={regeneratingReceipt}
            onClick={async () => {
              if (!profile) return;
              setActionError(null);
              setRegeneratingReceipt(true);
              try {
                const res = await regenerateReceiptForRecord({ type: 'workRequest', recordId: wr.id }, profile);
                setReceiptData(res);
              } catch (err: unknown) {
                setActionError(err instanceof Error ? err.message : 'Failed to regenerate receipt.');
              } finally {
                setRegeneratingReceipt(false);
              }
            }}
          >
            Regenerate Receipt (QR)
          </Button>
          <Button
            variant="outlined"
            startIcon={<OpenInNew />}
            disabled={regeneratingReceipt}
            onClick={async () => {
              if (!profile) return;
              setActionError(null);
              setRegeneratingReceipt(true);
              const newTab = window.open('', '_blank');
              try {
                const res = await regenerateReceiptForRecord({ type: 'workRequest', recordId: wr.id }, profile);
                if (newTab) {
                  newTab.location.href = res.trackingUrl;
                } else {
                  window.open(res.trackingUrl, '_blank', 'noopener,noreferrer');
                }
              } catch (err: unknown) {
                if (newTab) newTab.close();
                setActionError(err instanceof Error ? err.message : 'Failed to open tracking page.');
              } finally {
                setRegeneratingReceipt(false);
              }
            }}
          >
            Open QR Tracking Page
          </Button>
          <Button variant="outlined" startIcon={<Print />} onClick={() => window.print()}>
            Print
          </Button>
        </Box>
      </Box>

      {actionError && <Alert severity="error">{actionError}</Alert>}

      <Grid container spacing={2.5}>
        <Grid size={{ xs: 12, lg: 7 }}>
          <Card sx={{ mb: 2.5 }}>
            <CardContent sx={{ p: 3, display: 'flex', flexDirection: 'column', gap: 2 }}>
              <Typography variant="h6" fontWeight={700}>
                {wr.title}
              </Typography>
              <Typography variant="body1" color="text.secondary">
                {wr.description}
              </Typography>

              <Divider />

              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2 }}>
                <Box>
                  <Typography variant="caption" color="text.secondary">Category</Typography>
                  <Typography variant="body2" fontWeight={600}>{wr.categoryName}</Typography>
                </Box>
                <Box>
                  <Typography variant="caption" color="text.secondary">Requester</Typography>
                  <Typography variant="body2" fontWeight={600}>{wr.requesterName}</Typography>
                </Box>
                <Box>
                  <Typography variant="caption" color="text.secondary">Source</Typography>
                  <Typography variant="body2" fontWeight={600}>{wr.source}</Typography>
                </Box>
                <Box>
                  <Typography variant="caption" color="text.secondary">Estimated Cost</Typography>
                  <Typography variant="body2" fontWeight={600}>${Number(wr.estimatedCost ?? 0).toFixed(2)}</Typography>
                </Box>
                <Box>
                  <Typography variant="caption" color="text.secondary">Approval Status</Typography>
                  <Typography variant="body2" fontWeight={600}>{wr.approvalStatus}</Typography>
                </Box>
                <Box>
                  <Typography variant="caption" color="text.secondary">Payment Status</Typography>
                  <Typography variant="body2" fontWeight={600}>{wr.paymentStatus}</Typography>
                </Box>
                {wr.linkedWorkOrderNumber && (
                  <Box>
                    <Typography variant="caption" color="text.secondary">Linked Work Order</Typography>
                    <Typography
                      variant="body2"
                      fontWeight={700}
                      color="primary"
                      sx={{
                        cursor: wr.linkedWorkOrderId ? 'pointer' : 'default',
                        textDecoration: wr.linkedWorkOrderId ? 'underline' : 'none',
                      }}
                      onClick={() => wr.linkedWorkOrderId && navigate(`/work-orders/${wr.linkedWorkOrderId}`)}
                    >
                      {wr.linkedWorkOrderNumber}
                    </Typography>
                  </Box>
                )}
              </Box>

              {wr.serviceItems && wr.serviceItems.length > 0 && (
                <>
                  <Divider />
                  <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <Typography variant="subtitle2" fontWeight={700}>
                      Service Request Details ({wr.serviceItems.length})
                    </Typography>
                    {canCreateWo &&
                      (wr.status === 'Approved' || wr.status === 'Converted to Work Order') &&
                      wr.serviceItems.some((it) => !it.linkedWorkOrderId) && (
                        <Button
                          size="small"
                          variant="contained"
                          color="secondary"
                          startIcon={<Engineering />}
                          onClick={() => handleConvertToWo()}
                        >
                          Convert All Remaining ({wr.serviceItems.filter((it) => !it.linkedWorkOrderId).length})
                        </Button>
                      )}
                  </Box>
                  <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
                    {wr.serviceItems.map((item, idx) => {
                      const itemInst =
                        approvalInstances.find((inst) => inst.serviceItemIds?.includes(item.id)) ??
                        approvalInstances.find((inst) => inst.status === 'Pending');
                      const stepIdx = itemInst?.currentStepIndex ?? 0;
                      const currentApproverUid =
                        itemInst?.status === 'Pending' ? itemInst.approverUids?.[stepIdx] : undefined;
                      const currentApprover = currentApproverUid
                        ? allUsers.find((u) => u.uid === currentApproverUid)
                        : undefined;
                      return (
                        <Box
                          key={item.id}
                          sx={{
                            p: 1.75,
                            borderRadius: 1.5,
                            border: '1px solid',
                            borderColor: 'divider',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 0.75,
                          }}
                        >
                          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1 }}>
                            <Typography variant="subtitle2" fontWeight={700}>
                              #{idx + 1}: {item.title}
                            </Typography>
                            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap' }}>
                              {item.approvalTag && (
                                <Chip size="small" color="info" variant="outlined" label={item.approvalTag} />
                              )}
                              {currentApproverUid && (
                                <Chip
                                  size="small"
                                  color="primary"
                                  variant="outlined"
                                  label={`Current Approver (Step ${stepIdx + 1}/${itemInst?.approverUids?.length ?? 1}): ${
                                    currentApprover
                                      ? `${currentApprover.firstName} ${currentApprover.lastName}`
                                      : currentApproverUid
                                  }`}
                                />
                              )}
                              {item.linkedWorkOrderId ? (
                                <Chip
                                  size="small"
                                  color="secondary"
                                  label={`Work Order: ${item.linkedWorkOrderNumber}`}
                                  onClick={() => navigate(`/work-orders/${item.linkedWorkOrderId}`)}
                                  sx={{ cursor: 'pointer', fontWeight: 600 }}
                                />
                              ) : (
                                canCreateWo &&
                                (wr.status === 'Approved' || wr.status === 'Partially Approved' || wr.status === 'Converted to Work Order') &&
                                (item.approvalStatus === 'Approved' || !item.approvalStatus) && (
                                  <Button
                                    size="small"
                                    variant="outlined"
                                    color="secondary"
                                    startIcon={<Engineering />}
                                    onClick={() => handleConvertToWo(item.id)}
                                  >
                                    Create Work Order
                                  </Button>
                                )
                              )}
                            </Box>
                          </Box>
                        <Typography variant="caption" color="text.secondary">
                          Category: {item.categoryName}
                          {item.priority ? ` • Priority: ${item.priority}` : ''}
                          {item.serviceFee || item.estimatedCost
                            ? ` • Fee/Cost: $${Number(item.serviceFee ?? item.estimatedCost ?? 0).toFixed(2)}`
                            : ''}
                        </Typography>
                        {item.fileLink && (
                          <Typography variant="caption" color="primary" display="block" sx={{ wordBreak: 'break-all' }}>
                            File Link:{' '}
                            {/^https?:\/\//i.test(item.fileLink) ? (
                              <a href={item.fileLink} target="_blank" rel="noopener noreferrer">
                                {item.fileLink}
                              </a>
                            ) : (
                              item.fileLink
                            )}
                          </Typography>
                        )}
                        <Typography variant="body2" color="text.secondary">
                          {item.description}
                        </Typography>
                      </Box>
                      );
                    })}
                  </Box>
                </>
              )}

              {wr.dynamicData && Object.keys(wr.dynamicData).length > 0 && (
                <>
                  <Divider />
                  <Typography variant="subtitle2" fontWeight={700}>
                    Additional Request Fields
                  </Typography>
                  <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1.5 }}>
                    {Object.entries(wr.dynamicData).map(([k, v]) => (
                      <Box key={k} sx={{ p: 1.25, borderRadius: 1, bgcolor: 'action.hover' }}>
                        <Typography variant="caption" color="text.secondary">{k}</Typography>
                        <Typography variant="body2" fontWeight={600}>{String(v ?? '')}</Typography>
                      </Box>
                    ))}
                  </Box>
                </>
              )}
            </CardContent>
          </Card>

          {(wr.status === 'Rejected' || wr.status === 'Revision Required') && (
            <Card sx={{ mb: 2.5, border: '1px solid', borderColor: 'error.main' }}>
              <CardContent sx={{ p: 3, display: 'flex', flexDirection: 'column', gap: 2 }}>
                <Alert severity="error">
                  <strong>{wr.status}</strong>
                  {wr.rejectedByName ? ` by ${wr.rejectedByName}` : ''}:{' '}
                  {wr.rejectionReason || 'Returned to original creator for updates and clarification.'}
                </Alert>
                {profile && (profile.uid === (wr.originCounterUserId || wr.createdBy) || profile.roleId === 'super_admin') && (
                  <>
                    <Typography variant="subtitle1" fontWeight={700}>
                      Update &amp; Resubmit Work Request
                    </Typography>
                    <TextField
                      size="small"
                      label="Updated Title (Optional)"
                      placeholder={wr.title}
                      value={resubmitTitle}
                      onChange={(e) => setResubmitTitle(e.target.value)}
                    />
                    <TextField
                      size="small"
                      label="Updated Description (Optional)"
                      placeholder={wr.description}
                      value={resubmitDesc}
                      onChange={(e) => setResubmitDesc(e.target.value)}
                      multiline
                      rows={2}
                    />
                    <TextField
                      size="small"
                      label="Clarification Notes"
                      value={resubmitNotes}
                      onChange={(e) => setResubmitNotes(e.target.value)}
                      multiline
                      rows={2}
                      required
                    />
                    <TextField
                      size="small"
                      label="Supporting Attachment Link (Optional)"
                      value={resubmitLink}
                      onChange={(e) => setResubmitLink(e.target.value)}
                    />
                    <Box sx={{ display: 'flex', justifyContent: 'flex-end' }}>
                      <Button
                        variant="contained"
                        color="primary"
                        disabled={resubmitting || !resubmitNotes.trim()}
                        onClick={async () => {
                          setActionError(null);
                          setResubmitting(true);
                          try {
                            await useUiStore.getState().withLoading(async () => {
                              await resubmitWorkRequest(
                                {
                                  workRequestId: wr.id,
                                  title: resubmitTitle || undefined,
                                  description: resubmitDesc || undefined,
                                  clarificationNotes: resubmitNotes,
                                  attachmentLink: resubmitLink || undefined,
                                },
                                profile,
                              );
                              setResubmitTitle('');
                              setResubmitDesc('');
                              setResubmitNotes('');
                              setResubmitLink('');
                              await refreshAll();
                            }, 'Resubmitting Work Request...');
                          } catch (err: unknown) {
                            setActionError(err instanceof Error ? err.message : 'Resubmission failed.');
                          } finally {
                            setResubmitting(false);
                          }
                        }}
                      >
                        {resubmitting ? 'Resubmitting...' : 'Resubmit for Approval'}
                      </Button>
                    </Box>
                  </>
                )}
              </CardContent>
            </Card>
          )}

          <Card sx={{ mb: 2.5 }}>
            <CardContent sx={{ p: 3, display: 'flex', flexDirection: 'column', gap: 2 }}>
              <Typography variant="subtitle1" fontWeight={700}>
                Approval Workflow Progress
              </Typography>
              <Stepper
                activeStep={
                  wr.approvalStatus === 'Approved' || wr.approvalStatus === 'Rejected'
                    ? 3
                    : wr.approvalInstanceId
                      ? 2
                      : 1
                }
                alternativeLabel
              >
                <Step completed>
                  <StepLabel>Submitted</StepLabel>
                </Step>
                <Step completed={Boolean(wr.approvalInstanceId) || wr.approvalStatus === 'Approved'}>
                  <StepLabel>
                    {approvalInst ? `Rule (${approvalInst.method} v${approvalInst.ruleVersion})` : 'Rule Evaluation'}
                  </StepLabel>
                </Step>
                <Step completed={wr.approvalStatus === 'Approved' || wr.approvalStatus === 'Rejected'}>
                  <StepLabel error={wr.approvalStatus === 'Rejected'}>
                    {wr.approvalStatus === 'Approved'
                      ? 'Approved'
                      : wr.approvalStatus === 'Rejected'
                        ? 'Rejected'
                        : 'Pending Approval'}
                  </StepLabel>
                </Step>
              </Stepper>
              {approvalInstances.some((i) => (i.approverUids ?? []).length > 0) && (
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, pt: 1 }}>
                  {approvalInstances
                    .filter((i) => (i.approverUids ?? []).length > 0)
                    .map((inst) => {
                      const stepIdx = inst.currentStepIndex ?? 0;
                      const uids = inst.approverUids ?? [];
                      return (
                        <Box key={inst.id} sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap' }}>
                          <Typography variant="caption" color="text.secondary" fontWeight={600}>
                            {inst.method === 'SEQUENTIAL' || inst.method === 'FIXED_WORKFLOW'
                              ? 'Sequential Approvers:'
                              : 'Approvers:'}
                          </Typography>
                          {uids.map((uid, idx) => {
                            const u = allUsers.find((usr) => usr.uid === uid);
                            const name = u ? `${u.firstName} ${u.lastName}` : uid;
                            const isDone = inst.status === 'Approved' || idx < stepIdx;
                            const isCurrent = inst.status === 'Pending' && idx === stepIdx;
                            return (
                              <Chip
                                key={`${inst.id}-${uid}-${idx}`}
                                size="small"
                                color={isDone ? 'success' : isCurrent ? 'primary' : 'default'}
                                variant={isCurrent ? 'filled' : 'outlined'}
                                label={`${idx + 1}. ${name}${isDone ? ' ✓' : isCurrent ? ' (Current)' : ''}`}
                              />
                            );
                          })}
                        </Box>
                      );
                    })}
                </Box>
              )}
            </CardContent>
          </Card>

          {canViewEvaluationActions && (
            <Card>
              <CardContent sx={{ p: 3, display: 'flex', flexDirection: 'column', gap: 2 }}>
                <Typography variant="subtitle1" fontWeight={700}>
                  Evaluation &amp; Workflow Actions
                </Typography>
                {myPendingInstance && (
                  <Alert severity="info" sx={{ py: 0.5 }}>
                    You are the current assigned approver (Step {(myPendingInstance.currentStepIndex ?? 0) + 1} of{' '}
                    {myPendingInstance.approverUids?.length ?? 1}).
                  </Alert>
                )}
                <TextField
                  label="Internal Remarks (Private)"
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  multiline
                  rows={2}
                  size="small"
                  fullWidth
                />
                <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
                  {!hasAssignedPendingInstances && (
                    <Button size="small" variant="outlined" startIcon={<Rule />} onClick={handleEvaluateRules}>
                      Run Approval Rules
                    </Button>
                  )}
                  {(myPendingInstance || (canApprove && wr.status !== 'Approved')) && (
                    <Button
                      size="small"
                      variant="contained"
                      color="success"
                      startIcon={<CheckCircle />}
                      onClick={() => (myPendingInstance ? handleInstanceDecision('Approve') : handleTransition('Approved'))}
                    >
                      Approve
                    </Button>
                  )}
                  {(myPendingInstance || (canApprove && wr.status !== 'Rejected')) && (
                    <Button
                      size="small"
                      variant="outlined"
                      color="error"
                      onClick={() => (myPendingInstance ? handleInstanceDecision('Reject') : handleTransition('Rejected'))}
                    >
                      Reject
                    </Button>
                  )}
                  {canCreateWo && wr.status === 'Approved' && !wr.linkedWorkOrderId && (
                    <Button
                      size="small"
                      variant="contained"
                      color="secondary"
                      startIcon={<Engineering />}
                      onClick={() => handleConvertToWo()}
                    >
                      Convert to Work Order
                    </Button>
                  )}
                </Box>
              </CardContent>
            </Card>
          )}
        </Grid>

        <Grid size={{ xs: 12, lg: 5 }}>
          <Card>
            <CardContent sx={{ p: 3, display: 'flex', flexDirection: 'column', gap: 2 }}>
              <Typography variant="h6" fontWeight={700}>
                Action Logs ({wrLogs.length + auditEntries.length})
              </Typography>
              <Divider />
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, maxHeight: 540, overflowY: 'auto' }}>
                {wrLogs.map((log) => (
                  <Box key={log.id} sx={{ p: 1.5, borderRadius: 1.5, border: '1px solid', borderColor: 'divider' }}>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Chip size="small" label={log.action} color="primary" variant="outlined" />
                      <Typography variant="caption" color="text.secondary">
                        {log.timestamp?.toDate ? log.timestamp.toDate().toLocaleString() : 'Just now'}
                      </Typography>
                    </Box>
                    <Typography variant="body2" fontWeight={600} sx={{ mt: 0.75 }}>
                      {log.actorName}
                    </Typography>
                    {log.publicNote && (
                      <Typography variant="caption" color="text.secondary" display="block">
                        {log.publicNote}
                      </Typography>
                    )}
                  </Box>
                ))}

                {auditEntries.map((a) => (
                  <Box key={a.id} sx={{ p: 1.5, borderRadius: 1.5, bgcolor: 'action.hover' }}>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Chip size="small" label={a.action} variant="outlined" />
                      <Typography variant="caption" color="text.secondary">
                        {a.timestamp?.toDate ? a.timestamp.toDate().toLocaleString() : 'Just now'}
                      </Typography>
                    </Box>
                    <Typography variant="body2" fontWeight={600} sx={{ mt: 0.75 }}>
                      {a.actorName}
                    </Typography>
                    <Typography variant="caption" color="text.secondary" display="block">
                      {a.description}
                    </Typography>
                  </Box>
                ))}

                {wrLogs.length === 0 && auditEntries.length === 0 && (
                  <Typography variant="body2" color="text.secondary">
                    No action logs recorded yet.
                  </Typography>
                )}
              </Box>
            </CardContent>
          </Card>
        </Grid>
      </Grid>

      <HalfA4ReceiptDialog receipt={receiptData} onClose={() => setReceiptData(null)} />
      <LoadingOverlay open={regeneratingReceipt} message="Regenerating Receipt (QR)..." />
    </Box>
  );
};
