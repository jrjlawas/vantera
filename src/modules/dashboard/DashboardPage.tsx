import React, { useEffect, useMemo, useState } from 'react';
import {
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Grid2 as Grid,
  IconButton,
  LinearProgress,
  MenuItem,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import {
  Add,
  ArrowDownward,
  ArrowUpward,
  Assignment,
  Chat,
  Engineering,
  Inventory2,
  Payments,
  RestartAlt,
  Storefront,
  Tune,
} from '@mui/icons-material';
import { useQuery } from '@tanstack/react-query';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { useNavigate } from 'react-router-dom';
import { db } from '@/services/firebase/config';
import { getOperationalSummaryReport } from '@/services/operations/governanceService';
import { useAuthStore } from '@/stores/authStore';
import { useUiStore } from '@/stores/uiStore';
import { WorkflowTask, WorkWorkflowInstance } from '@/types/work';
import { formatMoney } from '@/utils/currency';
import { getTerminology } from '@/utils/terminology';

type DatePreset = '7d' | '30d' | '90d' | 'ytd' | 'all' | 'custom';

function getPresetDates(preset: DatePreset): { startDate: string; endDate: string } {
  const today = new Date();
  const end = today.toISOString().slice(0, 10);
  if (preset === 'all') return { startDate: '', endDate: '' };
  if (preset === 'ytd') return { startDate: `${today.getFullYear()}-01-01`, endDate: end };
  const days = preset === '7d' ? 7 : preset === '90d' ? 90 : 30;
  const start = new Date(today.getTime() - days * 86_400_000).toISOString().slice(0, 10);
  return { startDate: start, endDate: end };
}

type WidgetSize = 3 | 6 | 12;

interface WidgetConfig {
  id: string;
  label: string;
  visible: boolean;
  size: WidgetSize;
}

const DEFAULT_WIDGETS: WidgetConfig[] = [
  { id: 'kpi_work_requests', label: 'KPI: Work Requests', visible: true, size: 3 },
  { id: 'kpi_work_orders', label: 'KPI: Work Orders', visible: true, size: 3 },
  { id: 'kpi_payments', label: 'KPI: Collected Payments', visible: true, size: 3 },
  { id: 'kpi_assets', label: 'KPI: Managed Assets', visible: true, size: 3 },
  { id: 'wr_breakdown', label: 'Work Request Status Breakdown', visible: true, size: 6 },
  { id: 'pending_approvals', label: 'Pending Approvals Assigned to You', visible: true, size: 6 },
  { id: 'my_workflow_tasks', label: 'My Workflow Tasks & Design Reviews', visible: true, size: 6 },
  { id: 'asset_breakdown', label: 'Asset Fleet Summary', visible: true, size: 6 },
];

export const DashboardPage: React.FC = () => {
  const navigate = useNavigate();
  const { profile, hasPermission, getDataScope } = useAuthStore();
  const canCustomizeWidgets = hasPermission('dashboard', 'customize_widgets', 'Manage');
  const { businessProfile } = useUiStore();
  const { assetSingular, assetPlural } = getTerminology(businessProfile);
  const currency = businessProfile.currency || 'USD';

  const canViewReports = hasPermission('reports', 'operational', 'View');
  const scope = getDataScope('reports', 'operational', 'View');

  const storageKey = `vantera_dashboard_widgets_${profile?.uid ?? 'default'}`;
  const [widgets, setWidgets] = useState<WidgetConfig[]>(() => {
    if (typeof window !== 'undefined') {
      try {
        const saved = localStorage.getItem(storageKey);
        if (saved) {
          const parsed = (JSON.parse(saved) as WidgetConfig[]).filter((w) => w.id !== 'wo_breakdown');
          const existingIds = new Set(parsed.map((w) => w.id));
          const missingDefaults = DEFAULT_WIDGETS.filter((dw) => !existingIds.has(dw.id));
          return [...parsed, ...missingDefaults];
        }
      } catch {
        // Fallback to defaults
      }
    }
    return DEFAULT_WIDGETS;
  });
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [draggedWidgetId, setDraggedWidgetId] = useState<string | null>(null);
  const [dragOverWidgetId, setDragOverWidgetId] = useState<string | null>(null);
  const [preset, setPreset] = useState<DatePreset>('30d');
  const [startDate, setStartDate] = useState(() => getPresetDates('30d').startDate);
  const [endDate, setEndDate] = useState(() => getPresetDates('30d').endDate);

  const handlePresetChange = (nextPreset: DatePreset) => {
    setPreset(nextPreset);
    if (nextPreset !== 'custom') {
      const range = getPresetDates(nextPreset);
      setStartDate(range.startDate);
      setEndDate(range.endDate);
    }
  };

  useEffect(() => {
    if (typeof window !== 'undefined' && profile?.uid) {
      try {
        localStorage.setItem(storageKey, JSON.stringify(widgets));
      } catch {
        // Ignore storage quota errors
      }
    }
  }, [widgets, storageKey, profile?.uid]);

  const { data, isLoading } = useQuery({
    queryKey: ['dashboard-summary', profile?.uid, scope, startDate, endDate],
    queryFn: async () =>
      getOperationalSummaryReport(scope, profile!, {
        startDate: startDate || undefined,
        endDate: endDate || undefined,
      }),
    enabled: canViewReports && Boolean(profile),
  });

  const { data: myApprovals = [] } = useQuery({
    queryKey: ['dashboard-my-approvals', profile?.uid],
    queryFn: async () => {
      if (!profile?.uid) return [];
      const snap = await getDocs(
        query(
          collection(db, 'approvalInstances'),
          where('status', '==', 'Pending'),
          where('approverUids', 'array-contains', profile.uid),
          limit(10),
        ),
      );
      return snap.docs.map(
        (d) =>
          ({ id: d.id, ...d.data() }) as {
            id: string;
            workRequestId: string;
            requestNumber?: string;
            requestTitle?: string;
            method: string;
          },
      );
    },
    enabled: Boolean(profile?.uid),
  });

  const { data: myTasks = [] } = useQuery({
    queryKey: ['dashboard-my-workflow-tasks', profile?.uid, profile?.roleId, profile?.departmentId, profile?.teamId],
    queryFn: async () => {
      if (!profile?.uid) return [];
      const [instSnap, tasksSnap, woSnap] = await Promise.all([
        getDocs(
          query(
            collection(db, 'workWorkflowInstances'),
            where('recordType', '==', 'workOrder'),
            where('state', 'in', ['Active', 'Pending Approval']),
            limit(50),
          ),
        ),
        getDocs(
          query(collection(db, 'workflowTasks'), where('assignedUserId', '==', profile.uid), limit(50)),
        ),
        getDocs(query(collection(db, 'workOrders'), limit(100))),
      ]);

      const taskByInstanceStage = new Map<string, WorkflowTask>();
      tasksSnap.docs.forEach((d) => {
        const t = { id: d.id, ...d.data() } as WorkflowTask;
        if (['Pending', 'In Progress', 'For Review', 'Revision Requested'].includes(t.status)) {
          taskByInstanceStage.set(`${t.workflowInstanceId}::${t.workflowStageId}`, t);
        }
      });

      const woDeptById = new Map<string, { departmentId?: string; teamId?: string }>();
      woSnap.docs.forEach((d) => {
        const data = d.data();
        woDeptById.set(d.id, {
          departmentId: data.departmentId as string | undefined,
          teamId: data.teamId as string | undefined,
        });
      });

      return instSnap.docs
        .map((d) => ({ id: d.id, ...d.data() }) as WorkWorkflowInstance)
        .filter((inst) => {
          if (profile.roleId === 'super_admin') return true;
          const assignedUids = inst.assignedPersonnelUids ?? [];
          if (assignedUids.includes(profile.uid)) return true;
          const matchingTask = taskByInstanceStage.get(`${inst.id}::${inst.currentStepId}`);
          if (matchingTask) return true;
          const woMeta = woDeptById.get(inst.recordId);
          if (assignedUids.length === 0) {
            if (profile.teamId && (inst.assignedTeamId === profile.teamId || woMeta?.teamId === profile.teamId)) {
              return true;
            }
            if (profile.departmentId && woMeta?.departmentId === profile.departmentId) {
              return true;
            }
          }
          return false;
        })
        .map((inst) => {
          const currentTask = taskByInstanceStage.get(`${inst.id}::${inst.currentStepId}`);
          const displayStatus =
            currentTask?.status === 'Revision Requested'
              ? 'Revision Requested'
              : currentTask?.status === 'For Review' || inst.state === 'Pending Approval'
                ? 'For Review'
                : inst.currentStatusName;
          return {
            id: inst.id,
            workOrderId: inst.workOrderId || inst.recordId,
            workRequestId: inst.originalWorkRequestId || '',
            recordNumber: inst.recordNumber,
            workflowStageName: inst.currentStepName,
            currentStatusName: inst.currentStatusName,
            categoryName: inst.categoryName,
            status: displayStatus,
          };
        });
    },
    enabled: Boolean(profile?.uid),
  });

  const isWidgetAllowed = useMemo(() => {
    const map: Record<string, boolean> = {
      kpi_work_requests: hasPermission('work_requests', 'requests', 'View'),
      kpi_work_orders: hasPermission('work_orders', 'orders', 'View'),
      kpi_payments: hasPermission('payments', 'transactions', 'View'),
      kpi_assets: hasPermission('asset_management', 'assets', 'View'),
      wr_breakdown: hasPermission('work_requests', 'requests', 'View'),
      pending_approvals:
        hasPermission('dashboard', 'pending_approvals', 'View') ||
        hasPermission('approval_management', 'approvals', 'View'),
      my_workflow_tasks:
        hasPermission('dashboard', 'my_workflow_tasks', 'View') ||
        hasPermission('workflow_management', 'workflow_tasks', 'View') ||
        hasPermission('work_orders', 'orders', 'View'),
      asset_breakdown: hasPermission('asset_management', 'assets', 'View'),
    };
    return map;
  }, [hasPermission]);

  const moveWidget = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= widgets.length) return;
    const next = [...widgets];
    const [removed] = next.splice(index, 1);
    next.splice(target, 0, removed);
    setWidgets(next);
  };

  const reorderWidgets = (sourceId: string, targetId: string) => {
    const fromIdx = widgets.findIndex((w) => w.id === sourceId);
    const toIdx = widgets.findIndex((w) => w.id === targetId);
    if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return;
    const next = [...widgets];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    setWidgets(next);
  };

  const renderKpiCard = (label: string, value: string | number, icon: React.ReactNode, path: string) => (
    <Card
      onClick={() => navigate(path)}
      sx={{
        height: '100%',
        cursor: 'pointer',
        transition: 'transform 0.15s ease',
        '&:hover': { transform: 'translateY(-2px)' },
      }}
    >
      <CardContent sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', p: 2.5 }}>
        <Box>
          <Typography variant="caption" color="text.secondary" fontWeight={600}>
            {label}
          </Typography>
          <Typography variant="h4" fontWeight={700} sx={{ mt: 0.5 }}>
            {value}
          </Typography>
        </Box>
        <Box
          sx={{
            p: 1.5,
            borderRadius: 2,
            bgcolor: 'action.hover',
            display: 'flex',
            alignItems: 'center',
          }}
        >
          {icon}
        </Box>
      </CardContent>
    </Card>
  );

  const renderWidget = (w: WidgetConfig) => {
    switch (w.id) {
      case 'kpi_work_requests':
        return renderKpiCard('Work Requests', data?.workRequests.total ?? 0, <Assignment color="primary" />, '/work-requests');
      case 'kpi_work_orders':
        return renderKpiCard('Work Orders', data?.workOrders.total ?? 0, <Engineering color="primary" />, '/work-orders');
      case 'kpi_payments':
        return renderKpiCard(
          'Collected Payments',
          formatMoney(data?.payments.totalPaid ?? 0, currency),
          <Payments color="primary" />,
          '/service-counter',
        );
      case 'kpi_assets':
        return renderKpiCard(`Managed ${assetPlural}`, data?.assets.total ?? 0, <Inventory2 color="primary" />, '/assets');
      case 'wr_breakdown':
        return (
          <Card sx={{ height: '100%' }}>
            <CardContent sx={{ p: 3 }}>
              <Typography variant="h6" fontWeight={700} gutterBottom>
                Work Request Status Breakdown
              </Typography>
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, mt: 2 }}>
                {data && Object.keys(data.workRequests.byStatus).length > 0 ? (
                  Object.entries(data.workRequests.byStatus).map(([status, count]) => (
                    <Chip key={status} label={`${status}: ${count}`} variant="outlined" />
                  ))
                ) : (
                  <Typography variant="body2" color="text.secondary">
                    No work requests recorded yet.
                  </Typography>
                )}
              </Box>
            </CardContent>
          </Card>
        );
      case 'my_workflow_tasks':
        return (
          <Card sx={{ height: '100%' }}>
            <CardContent sx={{ p: 3 }}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1.5 }}>
                <Typography variant="h6" fontWeight={700}>
                  My Workflow Tasks &amp; Design Reviews ({myTasks.length})
                </Typography>
                <Box sx={{ display: 'flex', gap: 0.75 }}>
                  <Chip
                    size="small"
                    color="warning"
                    label={`For Review: ${myTasks.filter((t) => t.status === 'For Review').length}`}
                  />
                  <Chip
                    size="small"
                    color="error"
                    variant="outlined"
                    label={`Revisions: ${myTasks.filter((t) => t.status === 'Revision Requested').length}`}
                  />
                </Box>
              </Box>
              {myTasks.length === 0 ? (
                <Typography variant="body2" color="text.secondary">
                  No pending workflow tasks or design reviews assigned to you.
                </Typography>
              ) : (
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                  {myTasks.slice(0, 6).map((t) => (
                    <Box
                      key={t.id}
                      onClick={() =>
                        navigate(t.workOrderId ? `/work-orders/${t.workOrderId}` : `/work-requests/${t.workRequestId}`)
                      }
                      sx={{
                        p: 1.25,
                        borderRadius: 1.5,
                        border: '1px solid',
                        borderColor: 'divider',
                        cursor: 'pointer',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        '&:hover': { bgcolor: 'action.hover' },
                      }}
                    >
                      <Box sx={{ minWidth: 0 }}>
                        <Typography variant="subtitle2" fontWeight={700} noWrap>
                          {t.recordNumber} — {t.currentStatusName}
                        </Typography>
                        <Typography variant="caption" color="text.secondary" noWrap display="block">
                          {t.categoryName} • Stage: {t.workflowStageName}
                        </Typography>
                      </Box>
                      <Chip
                        size="small"
                        label={t.status}
                        color={
                          t.status === 'For Review'
                            ? 'warning'
                            : t.status === 'Revision Requested'
                              ? 'error'
                              : 'primary'
                        }
                      />
                    </Box>
                  ))}
                </Box>
              )}
            </CardContent>
          </Card>
        );
      case 'pending_approvals':
        return (
          <Card sx={{ height: '100%' }}>
            <CardContent sx={{ p: 3 }}>
              <Typography variant="h6" fontWeight={700} gutterBottom>
                Pending Approvals Assigned to You ({myApprovals.length})
              </Typography>
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, mt: 1.5 }}>
                {myApprovals.map((ap) => (
                  <Box
                    key={ap.id}
                    onClick={() => navigate(`/work-requests/${ap.workRequestId}`)}
                    sx={{
                      p: 1.25,
                      borderRadius: 1.5,
                      border: '1px solid',
                      borderColor: 'divider',
                      cursor: 'pointer',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      '&:hover': { bgcolor: 'action.hover' },
                    }}
                  >
                    <Box>
                      <Typography variant="subtitle2" fontWeight={700}>
                        {ap.requestNumber || ap.workRequestId}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {ap.requestTitle || ap.method}
                      </Typography>
                    </Box>
                    <Chip size="small" label="Review" color="warning" />
                  </Box>
                ))}
                {myApprovals.length === 0 && (
                  <Typography variant="body2" color="text.secondary">
                    No pending approvals assigned to you.
                  </Typography>
                )}
              </Box>
            </CardContent>
          </Card>
        );
      case 'asset_breakdown':
        return (
          <Card sx={{ height: '100%' }}>
            <CardContent sx={{ p: 3 }}>
              <Typography variant="h6" fontWeight={700} gutterBottom>
                {assetSingular} Fleet Summary ({data?.assets.total ?? 0})
              </Typography>
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, mt: 2 }}>
                {data && Object.keys(data.assets.byStatus).length > 0 ? (
                  Object.entries(data.assets.byStatus).map(([status, count]) => (
                    <Chip key={status} label={`${status}: ${count}`} variant="outlined" />
                  ))
                ) : (
                  <Typography variant="body2" color="text.secondary">
                    No {assetPlural.toLowerCase()} registered yet.
                  </Typography>
                )}
              </Box>
            </CardContent>
          </Card>
        );
      default:
        return null;
    }
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 2 }}>
        <Box>
          <Typography variant="h4" fontWeight={700}>
            Welcome back, {profile?.firstName}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Enterprise Operations Control Center {data?.scopeApplied ? `• Data Scope: ${data.scopeApplied}` : ''}
          </Typography>
        </Box>

        <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap' }}>
          {canCustomizeWidgets && (
            <Button variant="outlined" startIcon={<Tune />} onClick={() => setCustomizeOpen(true)}>
              Customize Widgets
            </Button>
          )}
          {hasPermission('work_requests', 'requests', 'Create') && (
            <Button variant="contained" startIcon={<Add />} onClick={() => navigate('/work-requests')}>
              New Work Request
            </Button>
          )}
          {hasPermission('service_counter', 'counter', 'View') && (
            <Button variant="outlined" startIcon={<Storefront />} onClick={() => navigate('/service-counter')}>
              Service Counter
            </Button>
          )}
          {hasPermission('communications', 'messages', 'View') && (
            <Button variant="outlined" startIcon={<Chat />} onClick={() => navigate('/communications')}>
              Communications
            </Button>
          )}
        </Box>
      </Box>

      <Card>
        <CardContent sx={{ p: 2, display: 'flex', gap: 2, flexWrap: 'wrap', alignItems: 'center' }}>
          <TextField
            select
            size="small"
            label="Date Range"
            value={preset}
            onChange={(e) => handlePresetChange(e.target.value as DatePreset)}
            sx={{ minWidth: 170, width: { xs: '100%', sm: 'auto' } }}
          >
            <MenuItem value="7d">Last 7 Days</MenuItem>
            <MenuItem value="30d">Last 30 Days</MenuItem>
            <MenuItem value="90d">Last 90 Days</MenuItem>
            <MenuItem value="ytd">Year to Date</MenuItem>
            <MenuItem value="all">All Time</MenuItem>
            <MenuItem value="custom">Custom Range</MenuItem>
          </TextField>
          <TextField
            size="small"
            label="From Date"
            type="date"
            InputLabelProps={{ shrink: true }}
            value={startDate}
            onChange={(e) => {
              setPreset('custom');
              setStartDate(e.target.value);
            }}
            sx={{ width: { xs: 'calc(50% - 8px)', sm: 'auto' } }}
          />
          <TextField
            size="small"
            label="To Date"
            type="date"
            InputLabelProps={{ shrink: true }}
            value={endDate}
            onChange={(e) => {
              setPreset('custom');
              setEndDate(e.target.value);
            }}
            sx={{ width: { xs: 'calc(50% - 8px)', sm: 'auto' } }}
          />
          <Chip label={`Scope: ${data?.scopeApplied ?? scope ?? 'All Records'}`} size="small" variant="outlined" />
        </CardContent>
      </Card>

      {isLoading && <LinearProgress />}

      <Grid container spacing={2.5}>
        {widgets
          .filter((w) => w.visible && isWidgetAllowed[w.id])
          .map((w) => {
            const isDragging = draggedWidgetId === w.id;
            const isDragOver = dragOverWidgetId === w.id && draggedWidgetId !== w.id;
            return (
              <Grid
                key={w.id}
                size={{
                  xs: 12,
                  sm: w.size === 3 ? 6 : 12,
                  lg: w.size,
                }}
                draggable
                onDragStart={(e) => {
                  setDraggedWidgetId(w.id);
                  e.dataTransfer.effectAllowed = 'move';
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  if (dragOverWidgetId !== w.id) setDragOverWidgetId(w.id);
                }}
                onDragLeave={() => {
                  if (dragOverWidgetId === w.id) setDragOverWidgetId(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (draggedWidgetId && draggedWidgetId !== w.id) {
                    reorderWidgets(draggedWidgetId, w.id);
                  }
                  setDraggedWidgetId(null);
                  setDragOverWidgetId(null);
                }}
                onDragEnd={() => {
                  setDraggedWidgetId(null);
                  setDragOverWidgetId(null);
                }}
                sx={{
                  cursor: 'grab',
                  opacity: isDragging ? 0.55 : 1,
                  outline: isDragOver ? '2px dashed' : 'none',
                  outlineColor: isDragOver ? 'primary.main' : 'transparent',
                  borderRadius: 2,
                  transition: 'opacity 0.15s ease, outline-color 0.15s ease',
                }}
              >
                {renderWidget(w)}
              </Grid>
            );
          })}
      </Grid>

      <Dialog open={customizeOpen && canCustomizeWidgets} onClose={() => setCustomizeOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span>Customize Dashboard Widgets</span>
          <Button
            size="small"
            startIcon={<RestartAlt />}
            onClick={() => setWidgets(DEFAULT_WIDGETS)}
          >
            Reset Default
          </Button>
        </DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 1.25, pt: '12px !important' }}>
          {widgets
            .filter((w) => isWidgetAllowed[w.id])
            .map((w, idx) => (
              <Box
                key={w.id}
                sx={{
                  px: 2,
                  py: 1,
                  borderRadius: 1.5,
                  border: '1px solid',
                  borderColor: 'divider',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 1,
                }}
              >
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  <Switch
                    size="small"
                    checked={w.visible}
                    onChange={() =>
                      setWidgets((prev) =>
                        prev.map((item) => (item.id === w.id ? { ...item, visible: !item.visible } : item)),
                      )
                    }
                  />
                  <Typography variant="body2" fontWeight={600}>
                    {w.id === 'kpi_assets'
                      ? `KPI: Managed ${assetPlural}`
                      : w.id === 'asset_breakdown'
                        ? `${assetSingular} Fleet Summary`
                        : w.label}
                  </Typography>
                </Box>

                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                  <TextField
                    select
                    size="small"
                    value={w.size}
                    onChange={(e) =>
                      setWidgets((prev) =>
                        prev.map((item) =>
                          item.id === w.id ? { ...item, size: Number(e.target.value) as WidgetSize } : item,
                        ),
                      )
                    }
                    sx={{ width: 105 }}
                  >
                    <MenuItem value={3}>Quarter</MenuItem>
                    <MenuItem value={6}>Half</MenuItem>
                    <MenuItem value={12}>Full</MenuItem>
                  </TextField>
                  <IconButton size="small" disabled={idx === 0} onClick={() => moveWidget(idx, -1)}>
                    <ArrowUpward fontSize="small" />
                  </IconButton>
                  <IconButton size="small" disabled={idx === widgets.length - 1} onClick={() => moveWidget(idx, 1)}>
                    <ArrowDownward fontSize="small" />
                  </IconButton>
                </Box>
              </Box>
            ))}
        </DialogContent>
        <DialogActions>
          <Button variant="contained" onClick={() => setCustomizeOpen(false)}>
            Done
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};
