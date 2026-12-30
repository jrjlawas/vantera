import React, { useEffect, useState } from 'react';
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
  MenuItem,
  Slider,
  TextField,
  Typography,
} from '@mui/material';
import { ArrowBack, OpenInNew, Print, QrCode2, Save } from '@mui/icons-material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { collection, doc, getDoc, getDocs, limit, query, where } from 'firebase/firestore';
import { useNavigate, useParams } from 'react-router-dom';
import { db } from '@/services/firebase/config';
import {
  regenerateReceiptForRecord,
  updateWorkOrderExecution,
} from '@/services/operations/workService';
import { HalfA4ReceiptDialog, ReceiptViewData } from '@/components/dialogs/HalfA4ReceiptDialog';
import { LoadingOverlay } from '@/components/feedback/LoadingOverlay';
import { WorkflowExecutionPanel } from '@/components/common/WorkflowExecutionPanel';
import { MoneyField } from '@/components/forms/MoneyField';
import { DynamicFormVersion } from '@/types/dynamicFields';
import { WorkOrder, WorkOrderStatus } from '@/types/work';
import { useAuthStore } from '@/stores/authStore';

export const WorkOrderDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { profile, hasPermission } = useAuthStore();
  const canEdit = hasPermission('work_orders', 'orders', 'Edit');

  const [receiptData, setReceiptData] = useState<ReceiptViewData | null>(null);
  const [regeneratingReceipt, setRegeneratingReceipt] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [execState, setExecState] = useState({
    status: 'Open' as WorkOrderStatus,
    progressPercent: 0,
    laborTotal: 0,
    materialsTotal: 0,
    expensesTotal: 0,
    completionNotes: '',
  });

  const { data: wo, isLoading } = useQuery({
    queryKey: ['work-order-detail', id],
    queryFn: async () => {
      if (!id) return null;
      const snap = await getDoc(doc(db, 'workOrders', id));
      return snap.exists() ? ({ id: snap.id, ...snap.data() } as WorkOrder) : null;
    },
    enabled: Boolean(id),
  });

  const { data: woFormConfig } = useQuery({
    queryKey: ['work-order-form-config'],
    queryFn: async () => {
      const snap = await getDoc(doc(db, 'dynamicFormVersions', 'work_orders_default'));
      return snap.exists() ? (snap.data() as DynamicFormVersion) : null;
    },
  });

  useEffect(() => {
    if (wo) {
      setExecState({
        status: wo.status,
        progressPercent: wo.progressPercent ?? 0,
        laborTotal: wo.laborTotal ?? 0,
        materialsTotal: wo.materialsTotal ?? 0,
        expensesTotal: wo.expensesTotal ?? 0,
        completionNotes: wo.completionNotes ?? '',
      });
    }
  }, [wo]);

  const { data: woLogs = [] } = useQuery({
    queryKey: ['work-order-history', id],
    queryFn: async () => {
      if (!id) return [];
      const snap = await getDocs(
        query(collection(db, 'workOrderHistory'), where('workOrderId', '==', id), limit(100)),
      );
      return snap.docs
        .map(
          (d) =>
            ({ id: d.id, ...d.data() }) as {
              id: string;
              action: string;
              actorName: string;
              notes?: string;
              timestamp?: { toDate?: () => Date };
            },
        )
        .sort((a, b) => (b.timestamp?.toDate?.()?.getTime() ?? 0) - (a.timestamp?.toDate?.()?.getTime() ?? 0));
    },
    enabled: Boolean(id),
  });

  const { data: auditEntries = [] } = useQuery({
    queryKey: ['work-order-audit', id],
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

  const handleUpdateExecution = async () => {
    if (!wo || !profile) return;
    setActionError(null);
    setSaving(true);
    try {
      await updateWorkOrderExecution({ workOrderId: wo.id, ...execState }, profile);
      await queryClient.invalidateQueries({ queryKey: ['work-order-detail', id] });
      await queryClient.invalidateQueries({ queryKey: ['work-order-history', id] });
      await queryClient.invalidateQueries({ queryKey: ['work-order-audit', id] });
      await queryClient.invalidateQueries({ queryKey: ['work-orders'] });
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Failed to update execution.');
    } finally {
      setSaving(false);
    }
  };

  if (isLoading) {
    return (
      <Box sx={{ py: 8, textAlign: 'center' }}>
        <CircularProgress />
      </Box>
    );
  }

  if (!wo) {
    return (
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, maxWidth: 500 }}>
        <Alert severity="warning">Work Order not found.</Alert>
        <Button startIcon={<ArrowBack />} onClick={() => navigate('/work-orders')}>
          Back to Work Orders
        </Button>
      </Box>
    );
  }

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 2 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}>
          <Button variant="outlined" size="small" startIcon={<ArrowBack />} onClick={() => navigate('/work-orders')}>
            Back
          </Button>
          <Typography variant="h5" fontWeight={700}>
            {wo.workOrderNumber}
          </Typography>
          <Chip label={wo.status} color="primary" size="small" />
          <Chip
            label={wo.priority}
            color={wo.priority === 'Critical' || wo.priority === 'High' ? 'error' : 'default'}
            size="small"
            variant="outlined"
          />
        </Box>

        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
          <Button
            variant="outlined"
            startIcon={<QrCode2 />}
            disabled={regeneratingReceipt}
            onClick={async () => {
              if (!profile) return;
              setActionError(null);
              setRegeneratingReceipt(true);
              try {
                const res = await regenerateReceiptForRecord({ type: 'workOrder', recordId: wo.id }, profile);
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
                const res = await regenerateReceiptForRecord({ type: 'workOrder', recordId: wo.id }, profile);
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
                {wo.title}
              </Typography>
              <Typography variant="body1" color="text.secondary">
                {wo.description}
              </Typography>

              <Divider />

              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2 }}>
                <Box>
                  <Typography variant="caption" color="text.secondary">Category</Typography>
                  <Typography variant="body2" fontWeight={600}>{wo.categoryName}</Typography>
                </Box>
                <Box>
                  <Typography variant="caption" color="text.secondary">Source</Typography>
                  <Typography variant="body2" fontWeight={600}>{wo.source}</Typography>
                </Box>
                <Box>
                  <Typography variant="caption" color="text.secondary">Target Completion</Typography>
                  <Typography variant="body2" fontWeight={600}>{wo.targetCompletionDate || 'Not set'}</Typography>
                </Box>
                <Box>
                  <Typography variant="caption" color="text.secondary">Total Execution Cost</Typography>
                  <Typography variant="body2" fontWeight={700}>${Number(wo.totalCost ?? 0).toFixed(2)}</Typography>
                </Box>
                {wo.linkedWorkRequestNumber && (
                  <Box>
                    <Typography variant="caption" color="text.secondary">Linked Work Request</Typography>
                    <Typography
                      variant="body2"
                      fontWeight={700}
                      color="primary"
                      sx={{ cursor: 'pointer', textDecoration: 'underline' }}
                      onClick={() => wo.linkedWorkRequestId && navigate(`/work-requests/${wo.linkedWorkRequestId}`)}
                    >
                      {wo.linkedWorkRequestNumber}
                    </Typography>
                  </Box>
                )}
              </Box>

              {wo.instructions && (
                <>
                  <Divider />
                  <Box>
                    <Typography variant="caption" color="text.secondary">Execution Instructions</Typography>
                    <Typography variant="body2">{wo.instructions}</Typography>
                  </Box>
                </>
              )}
            </CardContent>
          </Card>

          <WorkflowExecutionPanel
            recordType="workOrder"
            recordId={wo.id}
            recordNumber={wo.workOrderNumber}
            categoryId={wo.categoryId}
            workflowInstanceId={wo.workflowInstanceId}
            evaluationContext={{
              categoryId: wo.categoryId,
              priority: wo.priority,
              requesterDepartmentId: wo.departmentId,
              estimatedCost: wo.totalCost,
              actualCost: wo.totalCost,
              assetId: wo.assetId,
              customFields: wo.dynamicData,
            }}
            canAssign={hasPermission('work_orders', 'orders', 'Assign')}
            onUpdated={async () => {
              await queryClient.invalidateQueries({ queryKey: ['work-order-detail', id] });
            }}
          />

          <Card>
            <CardContent sx={{ p: 3, display: 'flex', flexDirection: 'column', gap: 2 }}>
              <Typography variant="subtitle1" fontWeight={700}>
                Execution &amp; Cost Tracking
              </Typography>

              <TextField
                select
                label="Status"
                value={execState.status}
                disabled={!canEdit}
                onChange={(e) => setExecState({ ...execState, status: e.target.value as WorkOrderStatus })}
                size="small"
              >
                {(
                  woFormConfig?.workOrderStatuses?.filter((s) => s.isActive) ?? [
                    { id: 'open', label: 'Open', category: 'Pending', isActive: true },
                    { id: 'assigned', label: 'Assigned', category: 'Pending', isActive: true },
                    { id: 'scheduled', label: 'Scheduled', category: 'Pending', isActive: true },
                    { id: 'in_progress', label: 'In Progress', category: 'In Progress', isActive: true },
                    { id: 'on_hold', label: 'On Hold', category: 'In Progress', isActive: true },
                    { id: 'pending_verification', label: 'Pending Verification', category: 'In Progress', isActive: true },
                    { id: 'completed', label: 'Completed', category: 'Completed', isActive: true },
                    { id: 'closed', label: 'Closed', category: 'Closed', isActive: true },
                    { id: 'reopened', label: 'Reopened', category: 'In Progress', isActive: true },
                  ]
                ).map((s) => (
                  <MenuItem key={s.id} value={s.label}>
                    {s.label} ({s.category})
                  </MenuItem>
                ))}
              </TextField>

              {(woFormConfig?.executionFields?.showProgressSlider ?? true) && (
                <Box>
                  <Typography variant="caption" color="text.secondary">
                    Completion Progress: {execState.progressPercent}%
                  </Typography>
                  <Slider
                    value={execState.progressPercent}
                    disabled={!canEdit}
                    onChange={(_, v) => setExecState({ ...execState, progressPercent: v as number })}
                    step={5}
                    marks
                    min={0}
                    max={100}
                  />
                </Box>
              )}

              <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 1.5 }}>
                {(woFormConfig?.executionFields?.showLaborCost ?? true) && (
                  <MoneyField
                    label="Labor"
                    size="small"
                    disabled={!canEdit}
                    value={execState.laborTotal}
                    onChange={(val) => setExecState({ ...execState, laborTotal: val })}
                  />
                )}
                {(woFormConfig?.executionFields?.showMaterialsCost ?? true) && (
                  <MoneyField
                    label="Materials"
                    size="small"
                    disabled={!canEdit}
                    value={execState.materialsTotal}
                    onChange={(val) => setExecState({ ...execState, materialsTotal: val })}
                  />
                )}
                {(woFormConfig?.executionFields?.showExpensesCost ?? true) && (
                  <MoneyField
                    label="Expenses"
                    size="small"
                    disabled={!canEdit}
                    value={execState.expensesTotal}
                    onChange={(val) => setExecState({ ...execState, expensesTotal: val })}
                  />
                )}
              </Box>

              {(woFormConfig?.executionFields?.showCompletionNotes ?? true) && (
                <TextField
                  label="Completion / Execution Notes"
                  disabled={!canEdit}
                  value={execState.completionNotes}
                  onChange={(e) => setExecState({ ...execState, completionNotes: e.target.value })}
                  multiline
                  rows={3}
                />
              )}

              {canEdit && (
                <Box>
                  <Button variant="contained" startIcon={<Save />} onClick={handleUpdateExecution} disabled={saving}>
                    {saving ? 'Saving...' : 'Save Execution Update'}
                  </Button>
                </Box>
              )}
            </CardContent>
          </Card>
        </Grid>

        <Grid size={{ xs: 12, lg: 5 }}>
          <Card>
            <CardContent sx={{ p: 3, display: 'flex', flexDirection: 'column', gap: 2 }}>
              <Typography variant="h6" fontWeight={700}>
                Action Logs ({woLogs.length + auditEntries.length})
              </Typography>
              <Divider />
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, maxHeight: 540, overflowY: 'auto' }}>
                {woLogs.map((log) => (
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
                    {log.notes && (
                      <Typography variant="caption" color="text.secondary" display="block">
                        {log.notes}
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

                {woLogs.length === 0 && auditEntries.length === 0 && (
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
