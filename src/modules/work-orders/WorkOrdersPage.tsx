import React, { useMemo, useState } from 'react';
import {
  Box,
  Button,
  Card,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  Drawer,
  InputAdornment,
  LinearProgress,
  MenuItem,
  Slider,
  TextField,
  Typography,
} from '@mui/material';
import { DataGrid, GridColDef, GridToolbar } from '@mui/x-data-grid';
import { Add, Print, QrCode2, Save, Search, Tune } from '@mui/icons-material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { collection, getDocs, limit, orderBy, query, where } from 'firebase/firestore';
import { useNavigate } from 'react-router-dom';
import { db } from '@/services/firebase/config';
import {
  createWorkOrder,
  regenerateReceiptForRecord,
  updateWorkOrderExecution,
} from '@/services/operations/workService';
import { computeWorkflowProgressPercent } from '@/services/operations/workflowEngineService';
import { HalfA4ReceiptDialog, ReceiptViewData } from '@/components/dialogs/HalfA4ReceiptDialog';
import { LoadingOverlay } from '@/components/feedback/LoadingOverlay';
import { SearchableSelect } from '@/components/forms/SearchableSelect';
import { Asset, PriorityLevel, WorkOrder, WorkOrderStatus, WorkRequestCategory, WorkWorkflowInstance } from '@/types/work';
import { useAuthStore } from '@/stores/authStore';
import { useUiStore } from '@/stores/uiStore';
import { getTerminology } from '@/utils/terminology';

export const WorkOrdersPage: React.FC = () => {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { profile, hasPermission } = useAuthStore();
  const { businessProfile } = useUiStore();
  const { assetSingular, assetPlural, workCategorySingular } = getTerminology(businessProfile);
  const [searchFilter, setSearchFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('OPEN_ONLY');
  const [priorityFilter, setPriorityFilter] = useState('ALL');
  const [sourceFilter, setSourceFilter] = useState('ALL');

  const canCreate = hasPermission('work_orders', 'orders', 'Create');
  const canConfigFields =
    hasPermission('workflow_management', 'configure_fields', 'Manage') ||
    hasPermission('workflow_management', 'configure_fields', 'Edit') ||
    hasPermission('workflow_management', 'dynamic_fields', 'Manage');

  const [createOpen, setCreateOpen] = useState(false);
  const [selected, setSelected] = useState<WorkOrder | null>(null);
  const [receiptData, setReceiptData] = useState<ReceiptViewData | null>(null);
  const [regeneratingReceipt, setRegeneratingReceipt] = useState(false);
  const [execState, setExecState] = useState({
    status: 'In Progress' as WorkOrderStatus,
    progressPercent: 0,
    laborTotal: 0,
    materialsTotal: 0,
    expensesTotal: 0,
    completionNotes: '',
  });

  const [directForm, setDirectForm] = useState({
    title: '',
    description: '',
    categoryId: '',
    assetId: '',
    assetNameSnapshot: '',
    quantity: 1,
    priority: 'Medium' as PriorityLevel,
    targetCompletionDate: '',
    instructions: '',
  });

  const { data: orders = [], isLoading } = useQuery({
    queryKey: ['work-orders'],
    queryFn: async () => {
      const snap = await getDocs(query(collection(db, 'workOrders'), orderBy('createdAt', 'desc'), limit(100)));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as WorkOrder);
    },
  });

  const { data: workflowProgressByWoId = new Map<string, number>() } = useQuery({
    queryKey: ['work-orders-workflow-progress'],
    queryFn: async () => {
      const snap = await getDocs(
        query(collection(db, 'workWorkflowInstances'), where('recordType', '==', 'workOrder')),
      );
      const map = new Map<string, number>();
      snap.docs.forEach((d) => {
        const inst = d.data() as WorkWorkflowInstance;
        const pct = computeWorkflowProgressPercent(inst.stepProgress, inst.currentStepId, inst.state);
        if (inst.recordId) map.set(inst.recordId, pct);
        if (inst.workOrderId) map.set(inst.workOrderId, pct);
      });
      return map;
    },
  });

  const filteredOrders = useMemo(() => {
    const q = searchFilter.trim().toLowerCase();
    return orders.filter((o) => {
      if (categoryFilter !== 'ALL' && o.categoryId !== categoryFilter) return false;
      if (statusFilter === 'OPEN_ONLY') {
        if (String(o.status ?? '').trim().toLowerCase().includes('closed')) return false;
      } else if (statusFilter !== 'ALL' && o.status !== statusFilter) {
        return false;
      }
      if (priorityFilter !== 'ALL' && o.priority !== priorityFilter) return false;
      if (sourceFilter !== 'ALL' && o.source !== sourceFilter) return false;
      if (!q) return true;
      return (
        (o.workOrderNumber ?? '').toLowerCase().includes(q) ||
        (o.title ?? '').toLowerCase().includes(q) ||
        (o.linkedWorkRequestNumber ?? '').toLowerCase().includes(q) ||
        (o.categoryName ?? '').toLowerCase().includes(q)
      );
    });
  }, [orders, searchFilter, categoryFilter, statusFilter, priorityFilter, sourceFilter]);

  const { data: categories = [] } = useQuery({
    queryKey: ['work-categories'],
    queryFn: async () => {
      const snap = await getDocs(collection(db, 'workRequestCategories'));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as WorkRequestCategory);
    },
  });

  const { data: assets = [] } = useQuery({
    queryKey: ['work-order-assets'],
    queryFn: async () => {
      const snap = await getDocs(query(collection(db, 'assets'), limit(500)));
      return snap.docs
        .map((d) => ({ id: d.id, ...d.data() }) as Asset)
        .filter((a) => a.status !== 'Deactivated' && a.status !== 'Disposed');
    },
  });

  const getAssetsForCategory = (categoryId: string): Asset[] => {
    const cat = categories.find((c) => c.id === categoryId);
    const allowed = new Set(cat?.assetIds ?? []);
    return assets.filter((a) => allowed.has(a.id) || a.categoryId === categoryId);
  };

  const { data: woLogs = [] } = useQuery({
    queryKey: ['work-order-history', selected?.id],
    queryFn: async () => {
      if (!selected) return [];
      const snap = await getDocs(
        query(collection(db, 'workOrderHistory'), where('workOrderId', '==', selected.id), limit(50)),
      );
      return snap.docs
        .map((d) => ({ id: d.id, ...d.data() }) as { id: string; action: string; actorName: string; notes?: string; timestamp?: { toDate?: () => Date } })
        .sort((a, b) => (b.timestamp?.toDate?.()?.getTime() ?? 0) - (a.timestamp?.toDate?.()?.getTime() ?? 0));
    },
    enabled: Boolean(selected?.id),
  });

  const handleCreateDirect = async () => {
    if (!profile) return;
    const catId = directForm.categoryId || categories.find((c) => c.isActive)?.id || '';
    const catAssets = getAssetsForCategory(catId);
    const assetId =
      directForm.assetId && catAssets.some((a) => a.id === directForm.assetId)
        ? directForm.assetId
        : catAssets[0]?.id || '';
    const assetObj = catAssets.find((a) => a.id === assetId);
    await createWorkOrder(
      {
        source: 'Direct',
        ...directForm,
        categoryId: catId,
        assetId: assetId || undefined,
        assetNameSnapshot: assetObj ? `${assetObj.assetTag} — ${assetObj.name}` : directForm.assetNameSnapshot || undefined,
      },
      profile,
    );
    await queryClient.invalidateQueries({ queryKey: ['work-orders'] });
    setCreateOpen(false);
  };

  const handleUpdateExecution = async () => {
    if (!selected || !profile) return;
    await updateWorkOrderExecution(
      {
        workOrderId: selected.id,
        ...execState,
      },
      profile,
    );
    await queryClient.invalidateQueries({ queryKey: ['work-orders'] });
    setSelected(null);
  };

  const columns: GridColDef<WorkOrder>[] = [
    { field: 'workOrderNumber', headerName: 'Work Order #', width: 150 },
    { field: 'title', headerName: 'Title', flex: 1, minWidth: 200 },
    { field: 'source', headerName: 'Source', width: 110 },
    { field: 'linkedWorkRequestNumber', headerName: 'Linked WR', width: 150 },
    {
      field: 'progressPercent',
      headerName: 'Progress',
      width: 140,
      valueGetter: (_, row) => workflowProgressByWoId.get(row.id) ?? row.progressPercent ?? 0,
      renderCell: (p) => {
        const pct = Number(p.value ?? 0);
        return (
          <Box sx={{ width: '100%', display: 'flex', alignItems: 'center', gap: 1 }}>
            <LinearProgress variant="determinate" value={pct} sx={{ flex: 1, height: 6, borderRadius: 3 }} />
            <Typography variant="caption">{pct}%</Typography>
          </Box>
        );
      },
    },
    {
      field: 'totalCost',
      headerName: 'Total Cost',
      width: 120,
      valueFormatter: (v) => `$${Number(v ?? 0).toFixed(2)}`,
    },
    {
      field: 'status',
      headerName: 'Status',
      width: 150,
      renderCell: (p) => <Chip size="small" label={p.value} color="primary" variant="outlined" />,
    },
  ];

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <Box>
          <Typography variant="h5" fontWeight={700}>
            Work Orders
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Manage execution, labor, materials, expenses, verification, and closure.
          </Typography>
        </Box>
        <Box sx={{ display: 'flex', gap: 1 }}>
          {canConfigFields && (
            <Button variant="outlined" startIcon={<Tune />} onClick={() => navigate('/admin/dynamic-fields?tab=work_orders')}>
              Configure Fields &amp; Statuses
            </Button>
          )}
          {canCreate && (
            <Button
              variant="contained"
              startIcon={<Add />}
              onClick={() => {
                setDirectForm((f) => ({ ...f, categoryId: f.categoryId || categories[0]?.id || '' }));
                setCreateOpen(true);
              }}
            >
              Direct Work Order
            </Button>
          )}
        </Box>
      </Box>

      <Card sx={{ p: 2, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
        <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap', alignItems: 'center' }}>
          <TextField
            size="small"
            placeholder="Search work orders (WO #, title, linked WR #)..."
            value={searchFilter}
            onChange={(e) => setSearchFilter(e.target.value)}
            sx={{ flex: 1, minWidth: 220 }}
            InputProps={{
              startAdornment: (
                <InputAdornment position="start">
                  <Search fontSize="small" />
                </InputAdornment>
              ),
            }}
          />
          <TextField
            select
            size="small"
            label={workCategorySingular}
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            sx={{ minWidth: 165 }}
          >
            <MenuItem value="ALL">All Categories</MenuItem>
            {categories.map((c) => (
              <MenuItem key={c.id} value={c.id}>
                {c.name}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            select
            size="small"
            label="Status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            sx={{ minWidth: 150 }}
          >
            <MenuItem value="OPEN_ONLY">Not Closed (Default)</MenuItem>
            <MenuItem value="ALL">All Statuses</MenuItem>
            {Array.from(new Set(orders.map((o) => o.status))).map((st) => (
              <MenuItem key={st} value={st}>
                {st}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            select
            size="small"
            label="Priority"
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value)}
            sx={{ minWidth: 135 }}
          >
            <MenuItem value="ALL">All Priorities</MenuItem>
            {Array.from(new Set(orders.map((o) => o.priority))).map((pr) => (
              <MenuItem key={pr} value={pr}>
                {pr}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            select
            size="small"
            label="Source"
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value)}
            sx={{ minWidth: 130 }}
          >
            <MenuItem value="ALL">All Sources</MenuItem>
            <MenuItem value="Converted">Converted</MenuItem>
            <MenuItem value="Direct">Direct</MenuItem>
          </TextField>
        </Box>
        <DataGrid
          rows={filteredOrders}
          columns={columns}
          loading={isLoading}
          autoHeight
          pageSizeOptions={[25, 50]}
          slots={{ toolbar: GridToolbar }}
          slotProps={{ toolbar: { showQuickFilter: true } }}
          onRowClick={(p) => navigate(`/work-orders/${p.row.id}`)}
          sx={{ cursor: 'pointer' }}
        />
      </Card>

      <Dialog open={createOpen} onClose={() => setCreateOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Create Direct Work Order</DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: '12px !important' }}>
          <TextField
            label="Title"
            value={directForm.title}
            onChange={(e) => setDirectForm({ ...directForm, title: e.target.value })}
            required
          />
          <SearchableSelect
            label={workCategorySingular}
            value={directForm.categoryId || categories.find((c) => c.isActive && (c.allowDirectWorkOrder ?? true))?.id || ''}
            options={categories
              .filter((c) => c.isActive && (c.allowDirectWorkOrder ?? true))
              .map((c) => ({
                id: c.id,
                label: c.name,
                secondary: c.description || undefined,
              }))}
            onChange={(nextCatId) => {
              const nextAssets = getAssetsForCategory(nextCatId);
              const firstA = nextAssets[0];
              setDirectForm({
                ...directForm,
                categoryId: nextCatId,
                assetId: firstA?.id ?? '',
                assetNameSnapshot: firstA ? `${firstA.assetTag} — ${firstA.name}` : '',
              });
            }}
            required
          />
          {(() => {
            const catId = directForm.categoryId || categories.find((c) => c.isActive)?.id || '';
            const catAssets = getAssetsForCategory(catId);
            const effectiveAssetId =
              directForm.assetId && catAssets.some((a) => a.id === directForm.assetId)
                ? directForm.assetId
                : catAssets[0]?.id || '';
            return (
              <SearchableSelect
                label={assetSingular}
                value={effectiveAssetId}
                options={catAssets.map((a) => ({
                  id: a.id,
                  label: `${a.assetTag} — ${a.name}`,
                  secondary: [a.locationName, a.serialNumber].filter(Boolean).join(' • ') || undefined,
                }))}
                onChange={(nextAssetId) => {
                  const assetObj = catAssets.find((a) => a.id === nextAssetId);
                  setDirectForm({
                    ...directForm,
                    categoryId: catId,
                    assetId: nextAssetId,
                    assetNameSnapshot: assetObj ? `${assetObj.assetTag} — ${assetObj.name}` : '',
                  });
                }}
                disabled={catAssets.length === 0}
                helperText={
                  catAssets.length === 0
                    ? `No ${assetPlural.toLowerCase()} assigned to this ${workCategorySingular}`
                    : undefined
                }
              />
            );
          })()}
          <TextField
            label="Quantity"
            type="number"
            inputProps={{ min: 1, step: 1 }}
            value={directForm.quantity}
            onChange={(e) =>
              setDirectForm({
                ...directForm,
                quantity: Math.max(1, Math.floor(Number(e.target.value) || 1)),
              })
            }
            required
          />
          <TextField
            label="Description"
            value={directForm.description}
            onChange={(e) => setDirectForm({ ...directForm, description: e.target.value })}
            multiline
            rows={3}
            required
          />
          <TextField
            label="Due Date / Target Completion Date"
            type="date"
            InputLabelProps={{ shrink: true }}
            value={directForm.targetCompletionDate}
            onChange={(e) => setDirectForm({ ...directForm, targetCompletionDate: e.target.value })}
          />
          <TextField
            label="Execution Instructions"
            value={directForm.instructions}
            onChange={(e) => setDirectForm({ ...directForm, instructions: e.target.value })}
            multiline
            rows={2}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCreateOpen(false)}>Cancel</Button>
          <Button variant="contained" onClick={handleCreateDirect}>Create Work Order</Button>
        </DialogActions>
      </Dialog>

      <Drawer anchor="right" open={Boolean(selected)} onClose={() => setSelected(null)}>
        {selected && (
          <Box sx={{ width: { xs: '100vw', sm: 460 }, p: 3, display: 'flex', flexDirection: 'column', gap: 2 }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <Typography variant="h6" fontWeight={700}>
                {selected.workOrderNumber}
              </Typography>
              <Box sx={{ display: 'flex', gap: 1 }}>
                <Button
                  size="small"
                  variant="outlined"
                  startIcon={<QrCode2 />}
                  disabled={regeneratingReceipt}
                  onClick={async () => {
                    if (!profile) return;
                    setRegeneratingReceipt(true);
                    try {
                      const res = await regenerateReceiptForRecord({ type: 'workOrder', recordId: selected.id }, profile);
                      setReceiptData(res);
                    } finally {
                      setRegeneratingReceipt(false);
                    }
                  }}
                >
                  Receipt (QR)
                </Button>
                <Button size="small" startIcon={<Print />} onClick={() => window.print()}>
                  Print
                </Button>
              </Box>
            </Box>
            <Typography variant="subtitle1" fontWeight={600}>{selected.title}</Typography>
            <Typography variant="body2" color="text.secondary">{selected.description}</Typography>

            <Divider />

            <TextField
              select
              label="Status"
              value={execState.status}
              onChange={(e) => setExecState({ ...execState, status: e.target.value as WorkOrderStatus })}
              size="small"
            >
              {(
                [
                  'Open',
                  'Assigned',
                  'Scheduled',
                  'In Progress',
                  'On Hold',
                  'Pending Parts/Materials',
                  'Pending Verification',
                  'Completed',
                  'Closed',
                  'Reopened',
                ] as WorkOrderStatus[]
              ).map((s) => (
                <MenuItem key={s} value={s}>{s}</MenuItem>
              ))}
            </TextField>

            <Box>
              <Typography variant="caption" color="text.secondary">
                Completion Progress: {execState.progressPercent}%
              </Typography>
              <Slider
                value={execState.progressPercent}
                onChange={(_, v) => setExecState({ ...execState, progressPercent: v as number })}
                step={5}
                marks
                min={0}
                max={100}
              />
            </Box>

            <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 1.5 }}>
              <TextField
                label="Labor ($)"
                type="number"
                size="small"
                value={execState.laborTotal}
                onChange={(e) => setExecState({ ...execState, laborTotal: Number(e.target.value) })}
              />
              <TextField
                label="Materials ($)"
                type="number"
                size="small"
                value={execState.materialsTotal}
                onChange={(e) => setExecState({ ...execState, materialsTotal: Number(e.target.value) })}
              />
              <TextField
                label="Expenses ($)"
                type="number"
                size="small"
                value={execState.expensesTotal}
                onChange={(e) => setExecState({ ...execState, expensesTotal: Number(e.target.value) })}
              />
            </Box>

            <TextField
              label="Completion / Execution Notes"
              value={execState.completionNotes}
              onChange={(e) => setExecState({ ...execState, completionNotes: e.target.value })}
              multiline
              rows={3}
            />

            <Button variant="contained" startIcon={<Save />} onClick={handleUpdateExecution}>
              Save Execution Update
            </Button>

            <Divider />

            <Typography variant="subtitle2" fontWeight={700}>
              Execution &amp; Activity Logs ({woLogs.length})
            </Typography>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, maxHeight: 240, overflowY: 'auto' }}>
              {woLogs.map((log) => (
                <Box key={log.id} sx={{ p: 1.25, borderRadius: 1.5, border: '1px solid', borderColor: 'divider' }}>
                  <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <Typography variant="caption" fontWeight={700}>
                      {log.action}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {log.timestamp?.toDate ? log.timestamp.toDate().toLocaleString() : 'Just now'}
                    </Typography>
                  </Box>
                  <Typography variant="caption" color="text.secondary" display="block">
                    By {log.actorName}
                  </Typography>
                  {log.notes && (
                    <Typography variant="caption" display="block" sx={{ mt: 0.5 }}>
                      {log.notes}
                    </Typography>
                  )}
                </Box>
              ))}
              {woLogs.length === 0 && (
                <Typography variant="caption" color="text.secondary">
                  No execution logs recorded yet.
                </Typography>
              )}
            </Box>
          </Box>
        )}
      </Drawer>

      <HalfA4ReceiptDialog receipt={receiptData} onClose={() => setReceiptData(null)} />
      <LoadingOverlay open={regeneratingReceipt} message="Regenerating Receipt (QR)..." />
    </Box>
  );
};
