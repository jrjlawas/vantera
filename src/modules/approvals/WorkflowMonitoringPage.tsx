import React, { useMemo, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Grid2 as Grid,
  Tab,
  Tabs,
  Typography,
} from '@mui/material';
import { EscalatorWarning, Upgrade } from '@mui/icons-material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { collection, getDocs, limit, orderBy, query, where } from 'firebase/firestore';
import { db } from '@/services/firebase/config';
import {
  migrateWorkflowInstance,
  triggerWorkflowEscalation,
} from '@/services/operations/workflowEngineService';
import { useAuthStore } from '@/stores/authStore';
import {
  WorkCategoryWorkflowVersion,
  WorkOrder,
  WorkRequest,
  WorkRequestCategory,
  WorkWorkflowInstance,
} from '@/types/work';

export const WorkflowMonitoringPage: React.FC = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { profile, hasPermission } = useAuthStore();
  const canManage = hasPermission('workflow_management', 'workflow_monitoring', 'Manage');
  const [tab, setTab] = useState(0);
  const [feedback, setFeedback] = useState<string | null>(null);

  const { data: categories = [] } = useQuery({
    queryKey: ['work-categories'],
    queryFn: async () => {
      const snap = await getDocs(collection(db, 'workRequestCategories'));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as WorkRequestCategory);
    },
  });

  const { data: workflows = [] } = useQuery({
    queryKey: ['all-published-workflows'],
    queryFn: async () => {
      const snap = await getDocs(
        query(collection(db, 'workCategoryWorkflowVersions'), where('state', '==', 'Published')),
      );
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as WorkCategoryWorkflowVersion);
    },
  });

  const { data: instances = [] } = useQuery({
    queryKey: ['workflow-instances-monitor'],
    queryFn: async () => {
      const snap = await getDocs(
        query(collection(db, 'workWorkflowInstances'), orderBy('createdAt', 'desc'), limit(200)),
      );
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as WorkWorkflowInstance);
    },
  });

  const { data: workRequests = [] } = useQuery({
    queryKey: ['work-requests-monitor'],
    queryFn: async () => {
      const snap = await getDocs(query(collection(db, 'workRequests'), limit(300)));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as WorkRequest);
    },
  });

  const { data: workOrders = [] } = useQuery({
    queryKey: ['work-orders-monitor'],
    queryFn: async () => {
      const snap = await getDocs(query(collection(db, 'workOrders'), limit(300)));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as WorkOrder);
    },
  });

  const { data: approvalInstances = [] } = useQuery({
    queryKey: ['approval-instances'],
    queryFn: async () => {
      const snap = await getDocs(query(collection(db, 'approvalInstances'), limit(200)));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() })) as {
        id: string;
        requestNumber?: string;
        requestTitle?: string;
        workRequestId?: string;
        status: string;
        method: string;
      }[];
    },
  });

  const { data: configHistory = [] } = useQuery({
    queryKey: ['workflow-config-history'],
    queryFn: async () => {
      const snap = await getDocs(
        query(
          collection(db, 'auditLogs'),
          where('module', '==', 'Workflow Management'),
          orderBy('timestamp', 'desc'),
          limit(100),
        ),
      );
      return snap.docs.map((d) => ({ id: d.id, ...d.data() })) as {
        id: string;
        action: string;
        actorName: string;
        feature: string;
        targetDisplayName?: string;
        description: string;
      }[];
    },
  });

  const kpis = useMemo(() => {
    const activeCats = categories.filter((c) => c.isActive).length;
    const pendingApprovals = approvalInstances.filter((a) => a.status === 'Pending').length;
    const unassigned = instances.filter((i) => (i.assignedPersonnelUids ?? []).length === 0 && i.state === 'Active').length;
    const inProgress = instances.filter((i) => i.state === 'Active' || i.state === 'Pending Approval').length;
    const completed = instances.filter((i) => i.state === 'Completed').length;
    const slaBreaches = instances.filter(
      (i) => i.isSlaBreached || (i.slaDueAt && new Date(i.slaDueAt) < new Date() && i.state !== 'Completed'),
    ).length;

    return [
      { label: 'Active Categories', value: activeCats, color: 'primary.main' },
      { label: 'Published Workflows', value: workflows.length, color: 'secondary.main' },
      { label: 'Work Requests', value: workRequests.length, color: 'info.main' },
      { label: 'Work Orders', value: workOrders.length, color: 'info.dark' },
      { label: 'Pending Approvals', value: pendingApprovals, color: 'warning.main' },
      { label: 'Unassigned Work', value: unassigned, color: 'warning.dark' },
      { label: 'In Progress', value: inProgress, color: 'primary.dark' },
      { label: 'Completed', value: completed, color: 'success.main' },
      { label: 'SLA Breaches', value: slaBreaches, color: 'error.main' },
    ];
  }, [categories, workflows, workRequests, workOrders, approvalInstances, instances]);

  const handleMigrate = async (inst: WorkWorkflowInstance, targetVerId: string) => {
    if (!profile) return;
    await migrateWorkflowInstance(inst.id, targetVerId, profile);
    setFeedback(`Migrated ${inst.recordNumber} to latest published workflow version.`);
    await queryClient.invalidateQueries({ queryKey: ['workflow-instances-monitor'] });
  };

  const handleEscalate = async (inst: WorkWorkflowInstance) => {
    if (!profile) return;
    const cat = categories.find((c) => c.id === inst.categoryId);
    await triggerWorkflowEscalation(
      {
        workflowInstanceId: inst.id,
        recordType: inst.recordType,
        recordId: inst.recordId,
        recordNumber: inst.recordNumber,
        categoryId: inst.categoryId,
        reason: `SLA escalation triggered at step "${inst.currentStepName}"`,
        actionTaken: 'notify_manager',
        escalatedToUid: cat?.coordinatorUid,
      },
      profile,
    );
    setFeedback(`Escalation recorded for ${inst.recordNumber}.`);
    await queryClient.invalidateQueries({ queryKey: ['workflow-instances-monitor'] });
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
      <Box>
        <Typography variant="h5" fontWeight={700}>
          Workflow &amp; Approval Monitoring
        </Typography>
        <Typography variant="body2" color="text.secondary">
          Real-time operational overview across all category workflows, SLA tracking, version migration, and configuration audit history.
        </Typography>
      </Box>

      {feedback && <Alert severity="success" onClose={() => setFeedback(null)}>{feedback}</Alert>}

      <Grid container spacing={2}>
        {kpis.map((k) => (
          <Grid key={k.label} size={{ xs: 6, sm: 4, md: 3, lg: 2 }}>
            <Card>
              <CardContent sx={{ p: 2 }}>
                <Typography variant="caption" color="text.secondary">
                  {k.label}
                </Typography>
                <Typography variant="h5" fontWeight={700} sx={{ color: k.color }}>
                  {k.value}
                </Typography>
              </CardContent>
            </Card>
          </Grid>
        ))}
      </Grid>

      <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ borderBottom: 1, borderColor: 'divider' }}>
        <Tab label={`Ongoing Workflows (${instances.length})`} />
        <Tab label={`Approval Queue (${approvalInstances.length})`} />
        <Tab label={`Configuration History (${configHistory.length})`} />
      </Tabs>

      {tab === 0 && (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
          {instances.map((inst) => {
            const latestPublished = workflows.find((w) => w.categoryId === inst.categoryId);
            const canMigrate =
              canManage &&
              latestPublished &&
              latestPublished.id !== inst.workflowVersionId &&
              inst.state !== 'Completed' &&
              inst.state !== 'Cancelled';
            const isOverdue = Boolean(
              inst.isSlaBreached || (inst.slaDueAt && new Date(inst.slaDueAt) < new Date() && inst.state !== 'Completed'),
            );

            return (
              <Card key={inst.id}>
                <CardContent sx={{ p: 2, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1.5 }}>
                  <Box>
                    <Typography
                      variant="subtitle1"
                      fontWeight={700}
                      sx={{ cursor: 'pointer', '&:hover': { textDecoration: 'underline' } }}
                      onClick={() =>
                        navigate(inst.recordType === 'workRequest' ? `/work-requests/${inst.recordId}` : `/work-orders/${inst.recordId}`)
                      }
                    >
                      {inst.recordNumber} — {inst.categoryName}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      Step: {inst.currentStepName} • Status: {inst.currentStatusName} • Workflow v{inst.workflowVersionNumber}
                    </Typography>
                  </Box>
                  <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
                    <Chip size="small" label={inst.state} color={inst.state === 'Completed' ? 'success' : 'primary'} />
                    {isOverdue && <Chip size="small" label="SLA Breached" color="error" />}
                    {canMigrate && latestPublished && (
                      <Button
                        size="small"
                        variant="outlined"
                        startIcon={<Upgrade />}
                        onClick={() => handleMigrate(inst, latestPublished.id)}
                      >
                        Migrate to v{latestPublished.version}
                      </Button>
                    )}
                    {canManage && inst.state !== 'Completed' && (
                      <Button
                        size="small"
                        variant="outlined"
                        color="warning"
                        startIcon={<EscalatorWarning />}
                        onClick={() => handleEscalate(inst)}
                      >
                        Escalate
                      </Button>
                    )}
                  </Box>
                </CardContent>
              </Card>
            );
          })}
          {instances.length === 0 && (
            <Typography variant="body2" color="text.secondary">
              No workflow instances recorded yet.
            </Typography>
          )}
        </Box>
      )}

      {tab === 1 && (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
          {approvalInstances.map((a) => (
            <Card key={a.id}>
              <CardContent sx={{ p: 2, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1 }}>
                <Box>
                  <Typography
                    variant="subtitle2"
                    fontWeight={700}
                    sx={{ cursor: 'pointer', '&:hover': { textDecoration: 'underline' } }}
                    onClick={() => a.workRequestId && navigate(`/work-requests/${a.workRequestId}`)}
                  >
                    {a.requestNumber || a.id} — {a.requestTitle || 'Approval'}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    Method: {a.method}
                  </Typography>
                </Box>
                <Chip
                  size="small"
                  label={a.status}
                  color={a.status === 'Approved' ? 'success' : a.status === 'Rejected' ? 'error' : 'warning'}
                />
              </CardContent>
            </Card>
          ))}
        </Box>
      )}

      {tab === 2 && (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
          {configHistory.map((log) => (
            <Card key={log.id}>
              <CardContent sx={{ p: 1.75, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1 }}>
                <Box>
                  <Typography variant="body2" fontWeight={700}>
                    {log.action} — {log.targetDisplayName}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    By {log.actorName} • {log.description}
                  </Typography>
                </Box>
                <Chip size="small" label={log.feature} variant="outlined" />
              </CardContent>
            </Card>
          ))}
        </Box>
      )}
    </Box>
  );
};
