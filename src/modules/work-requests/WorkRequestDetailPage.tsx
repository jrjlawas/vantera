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
import { ArrowBack, CheckCircle, Engineering, Print, QrCode2, Rule } from '@mui/icons-material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { collection, doc, getDoc, getDocs, limit, query, where } from 'firebase/firestore';
import { useNavigate, useParams } from 'react-router-dom';
import { db } from '@/services/firebase/config';
import {
  createWorkOrder,
  evaluateApprovalForWorkRequest,
  regenerateReceiptForRecord,
  transitionWorkRequestStatus,
} from '@/services/operations/workService';
import { HalfA4ReceiptDialog, ReceiptViewData } from '@/components/dialogs/HalfA4ReceiptDialog';
import { LoadingOverlay } from '@/components/feedback/LoadingOverlay';
import { WorkRequest } from '@/types/work';
import { useAuthStore } from '@/stores/authStore';

export const WorkRequestDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { profile, hasPermission } = useAuthStore();

  const canApprove = hasPermission('work_requests', 'requests', 'Approve');
  const canCreateWo = hasPermission('work_orders', 'orders', 'Create');

  const [remarks, setRemarks] = useState('');
  const [receiptData, setReceiptData] = useState<ReceiptViewData | null>(null);
  const [regeneratingReceipt, setRegeneratingReceipt] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const { data: wr, isLoading } = useQuery({
    queryKey: ['work-request-detail', id],
    queryFn: async () => {
      if (!id) return null;
      const snap = await getDoc(doc(db, 'workRequests', id));
      return snap.exists() ? ({ id: snap.id, ...snap.data() } as WorkRequest) : null;
    },
    enabled: Boolean(id),
  });

  const { data: approvalInst } = useQuery({
    queryKey: ['work-request-approval', wr?.approvalInstanceId],
    queryFn: async () => {
      if (!wr?.approvalInstanceId) return null;
      const snap = await getDoc(doc(db, 'approvalInstances', wr.approvalInstanceId));
      return snap.exists()
        ? (snap.data() as { id: string; method: string; status: string; ruleVersion: number })
        : null;
    },
    enabled: Boolean(wr?.approvalInstanceId),
  });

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
    await queryClient.invalidateQueries({ queryKey: ['work-request-history', id] });
    await queryClient.invalidateQueries({ queryKey: ['work-request-audit', id] });
    await queryClient.invalidateQueries({ queryKey: ['work-requests'] });
  };

  const handleTransition = async (newStatus: string) => {
    if (!wr || !profile) return;
    setActionError(null);
    try {
      await transitionWorkRequestStatus(
        { workRequestId: wr.id, newStatus, internalRemarks: remarks || undefined },
        profile,
      );
      setRemarks('');
      await refreshAll();
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Status update failed.');
    }
  };

  const handleEvaluateRules = async () => {
    if (!wr || !profile) return;
    setActionError(null);
    try {
      await evaluateApprovalForWorkRequest(wr.id, profile);
      await refreshAll();
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Rule evaluation failed.');
    }
  };

  const handleConvertToWo = async (serviceItemId?: string) => {
    if (!wr || !profile) return;
    setActionError(null);
    try {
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
          <Chip label={wr.status} color="primary" size="small" />
          <Chip
            label={wr.priority}
            color={wr.priority === 'Critical' || wr.priority === 'High' ? 'error' : 'default'}
            size="small"
            variant="outlined"
          />
        </Box>

        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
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
              setRegeneratingReceipt(true);
              try {
                const res = await regenerateReceiptForRecord({ type: 'workRequest', recordId: wr.id }, profile);
                setReceiptData(res);
              } finally {
                setRegeneratingReceipt(false);
              }
            }}
          >
            Regenerate Receipt (QR)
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
                    {wr.serviceItems.map((item, idx) => (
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
                            (wr.status === 'Approved' || wr.status === 'Converted to Work Order') && (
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
                        <Typography variant="caption" color="text.secondary">
                          Category: {item.categoryName}
                          {item.serviceFee || item.estimatedCost
                            ? ` • Fee/Cost: $${Number(item.serviceFee ?? item.estimatedCost ?? 0).toFixed(2)}`
                            : ''}
                        </Typography>
                        <Typography variant="body2" color="text.secondary">
                          {item.description}
                        </Typography>
                      </Box>
                    ))}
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
            </CardContent>
          </Card>

          <Card>
            <CardContent sx={{ p: 3, display: 'flex', flexDirection: 'column', gap: 2 }}>
              <Typography variant="subtitle1" fontWeight={700}>
                Evaluation &amp; Workflow Actions
              </Typography>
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
                <Button size="small" variant="outlined" startIcon={<Rule />} onClick={handleEvaluateRules}>
                  Run Approval Rules
                </Button>
                {canApprove && wr.status !== 'Approved' && (
                  <Button
                    size="small"
                    variant="contained"
                    color="success"
                    startIcon={<CheckCircle />}
                    onClick={() => handleTransition('Approved')}
                  >
                    Approve
                  </Button>
                )}
                {canApprove && wr.status !== 'Rejected' && (
                  <Button size="small" variant="outlined" color="error" onClick={() => handleTransition('Rejected')}>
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
