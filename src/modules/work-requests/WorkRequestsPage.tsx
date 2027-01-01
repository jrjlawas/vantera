import React, { useEffect, useState } from 'react';
import {
  Alert,
  Autocomplete,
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
  IconButton,
  InputAdornment,
  MenuItem,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { DataGrid, GridColDef, GridToolbar } from '@mui/x-data-grid';
import { Add, CheckCircle, ContentCopy, DeleteOutline, Engineering, Print, QrCode2, Rule, Search, Tune } from '@mui/icons-material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { collection, doc, getDoc, getDocs, limit, orderBy, query, where } from 'firebase/firestore';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { db } from '@/services/firebase/config';
import {
  createWorkOrder,
  evaluateApprovalForWorkRequest,
  regenerateReceiptForRecord,
  submitWorkRequest,
  transitionWorkRequestStatus,
} from '@/services/operations/workService';
import { HalfA4ReceiptDialog, ReceiptViewData } from '@/components/dialogs/HalfA4ReceiptDialog';
import { LoadingOverlay } from '@/components/feedback/LoadingOverlay';
import { Asset, PriorityLevel, WorkRequest, WorkRequestCategory } from '@/types/work';
import { DynamicFieldDefinition, DynamicFormVersion } from '@/types/dynamicFields';
import { DynamicFormRenderer } from '@/components/forms/DynamicFormRenderer';
import { MoneyField } from '@/components/forms/MoneyField';
import { SearchableSelect } from '@/components/forms/SearchableSelect';
import { useAuthStore } from '@/stores/authStore';
import { useUiStore } from '@/stores/uiStore';
import { getTerminology } from '@/utils/terminology';

export const WorkRequestsPage: React.FC = () => {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { profile, hasPermission } = useAuthStore();
  const { businessProfile } = useUiStore();
  const { assetSingular, assetPlural, workCategorySingular } = getTerminology(businessProfile);
  const [searchFilter, setSearchFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('OPEN_ONLY');
  const [priorityFilter, setPriorityFilter] = useState('ALL');
  const [sourceFilter, setSourceFilter] = useState('ALL');

  const canCreate = hasPermission('work_requests', 'requests', 'Create');
  const canApprove = hasPermission('work_requests', 'requests', 'Approve');
  const canCreateWo = hasPermission('work_orders', 'orders', 'Create');
  const canConfigFields =
    hasPermission('workflow_management', 'configure_fields', 'Manage') ||
    hasPermission('workflow_management', 'configure_fields', 'Edit') ||
    hasPermission('workflow_management', 'dynamic_fields', 'Manage');

  const [createOpen, setCreateOpen] = useState(false);
  const [copiedFromNumber, setCopiedFromNumber] = useState<string | null>(null);
  const [selected, setSelected] = useState<WorkRequest | null>(null);
  const [receiptData, setReceiptData] = useState<ReceiptViewData | null>(null);
  const [regeneratingReceipt, setRegeneratingReceipt] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [remarks, setRemarks] = useState('');

  const [form, setForm] = useState({
    priority: 'Medium' as PriorityLevel,
    dueDate: '',
    location: { building: '', floor: '', room: '' } as { building?: string; floor?: string; room?: string; notes?: string },
    serviceItems: [
      {
        id: crypto.randomUUID(),
        assetId: '',
        assetNameSnapshot: '',
        categoryId: '',
        title: '',
        description: '',
        quantity: 1,
        estimatedCost: 0,
        dynamicData: {} as Record<string, unknown>,
      },
    ],
  });

  const { data: requests = [], isLoading } = useQuery({
    queryKey: ['work-requests'],
    queryFn: async () => {
      const snap = await getDocs(query(collection(db, 'workRequests'), orderBy('createdAt', 'desc'), limit(100)));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as WorkRequest);
    },
  });

  const { data: categories = [] } = useQuery({
    queryKey: ['work-categories'],
    queryFn: async () => {
      const snap = await getDocs(collection(db, 'workRequestCategories'));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as WorkRequestCategory);
    },
  });

  const { data: assets = [] } = useQuery({
    queryKey: ['work-request-assets'],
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

  const { data: fieldDefs = [] } = useQuery({
    queryKey: ['dynamic-fields'],
    queryFn: async () => {
      const snap = await getDocs(collection(db, 'dynamicFieldDefinitions'));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as DynamicFieldDefinition);
    },
  });

  const { data: wrFormConfig } = useQuery({
    queryKey: ['work-request-form-config'],
    queryFn: async () => {
      const snap = await getDoc(doc(db, 'dynamicFormVersions', 'work_requests_default'));
      return snap.exists() ? (snap.data() as DynamicFormVersion) : null;
    },
  });

  const applyTemplateFromRequest = (sourceWr: WorkRequest) => {
    const items =
      sourceWr.serviceItems && sourceWr.serviceItems.length > 0
        ? sourceWr.serviceItems.map((it) => ({
            id: crypto.randomUUID(),
            assetId: it.assetId ?? '',
            assetNameSnapshot: it.assetNameSnapshot ?? '',
            categoryId: it.categoryId ?? sourceWr.categoryId ?? '',
            title: it.title ?? '',
            description: it.description ?? '',
            quantity: Number(it.quantity ?? 1),
            estimatedCost: Number(it.estimatedCost ?? it.serviceFee ?? 0),
            dynamicData: { ...(it.dynamicData ?? {}) },
          }))
        : [
            {
              id: crypto.randomUUID(),
              assetId: sourceWr.assetId ?? '',
              assetNameSnapshot: sourceWr.assetNameSnapshot ?? '',
              categoryId: sourceWr.categoryId ?? '',
              title: sourceWr.title ?? '',
              description: sourceWr.description ?? '',
              quantity: 1,
              estimatedCost: Number(sourceWr.estimatedCost ?? 0),
              dynamicData: { ...(sourceWr.dynamicData ?? {}) },
            },
          ];

    setForm({
      priority: sourceWr.priority ?? 'Medium',
      dueDate: sourceWr.dueDate ?? '',
      location: {
        building: sourceWr.location?.building ?? '',
        floor: sourceWr.location?.floor ?? '',
        room: sourceWr.location?.room ?? '',
        ...(sourceWr.location?.notes ? { notes: sourceWr.location.notes } : {}),
      },
      serviceItems: items,
    });
    setCopiedFromNumber(sourceWr.requestNumber);
  };

  useEffect(() => {
    const copyFromId = searchParams.get('copyFrom');
    if (!copyFromId || !canCreate || requests.length === 0) return;
    const target = requests.find((r) => r.id === copyFromId);
    if (target) {
      applyTemplateFromRequest(target);
      setCreateOpen(true);
      const next = new URLSearchParams(searchParams);
      next.delete('copyFrom');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, requests, canCreate, setSearchParams]);

  const { data: wrLogs = [] } = useQuery({
    queryKey: ['work-request-history', selected?.id],
    queryFn: async () => {
      if (!selected) return [];
      const snap = await getDocs(
        query(collection(db, 'workRequestHistory'), where('workRequestId', '==', selected.id), limit(50)),
      );
      return snap.docs
        .map((d) => ({ id: d.id, ...d.data() }) as { id: string; action: string; actorName: string; publicNote?: string; timestamp?: { toDate?: () => Date } })
        .sort((a, b) => (b.timestamp?.toDate?.()?.getTime() ?? 0) - (a.timestamp?.toDate?.()?.getTime() ?? 0));
    },
    enabled: Boolean(selected?.id),
  });

  const updateServiceItem = (
    itemId: string,
    patch: Partial<(typeof form.serviceItems)[number]>,
  ) => {
    setForm((prev) => ({
      ...prev,
      serviceItems: prev.serviceItems.map((it) => (it.id === itemId ? { ...it, ...patch } : it)),
    }));
  };

  const addServiceItem = () => {
    const defaultCat = categories.find((c) => c.isActive) ?? categories[0];
    const catAssets = getAssetsForCategory(defaultCat?.id ?? '');
    const defaultAsset = catAssets[0];
    setForm((prev) => ({
      ...prev,
      serviceItems: [
        ...prev.serviceItems,
        {
          id: crypto.randomUUID(),
          assetId: defaultAsset?.id ?? '',
          assetNameSnapshot: defaultAsset ? `${defaultAsset.assetTag} — ${defaultAsset.name}` : '',
          categoryId: defaultCat?.id ?? '',
          title: '',
          description: '',
          quantity: 1,
          estimatedCost: 0,
          dynamicData: {},
        },
      ],
    }));
  };

  const removeServiceItem = (itemId: string) => {
    setForm((prev) => ({
      ...prev,
      serviceItems: prev.serviceItems.length > 1 ? prev.serviceItems.filter((it) => it.id !== itemId) : prev.serviceItems,
    }));
  };

  const handleSubmit = async () => {
    if (!profile) return;
    setError(null);
    setSubmitting(true);
    try {
      const normalizedItems = form.serviceItems.map((it) => {
        const catId = it.categoryId || categories.find((c) => c.isActive)?.id || categories[0]?.id || '';
        const catAssets = getAssetsForCategory(catId);
        const assetId = it.assetId && catAssets.some((a) => a.id === it.assetId) ? it.assetId : catAssets[0]?.id || '';
        const assetObj = catAssets.find((a) => a.id === assetId);
        return {
          ...it,
          categoryId: catId,
          assetId,
          assetNameSnapshot: assetObj ? `${assetObj.assetTag} — ${assetObj.name}` : it.assetNameSnapshot || '',
        };
      });
      const first = normalizedItems[0];
      await submitWorkRequest(
        {
          title: first.title,
          description: first.description,
          categoryId: first.categoryId,
          assetId: first.assetId || undefined,
          assetNameSnapshot: first.assetNameSnapshot || undefined,
          priority: form.priority,
          dueDate: form.dueDate || undefined,
          estimatedCost: normalizedItems.reduce(
            (s, i) => s + Number(i.estimatedCost || 0) * Math.max(1, Number(i.quantity || 1)),
            0,
          ),
          dynamicData: first.dynamicData,
          serviceItems: normalizedItems,
          location: form.location,
        },
        profile,
      );
      await queryClient.invalidateQueries({ queryKey: ['work-requests'] });
      setCreateOpen(false);
      const resetCat = categories.find((c) => c.isActive) ?? categories[0];
      const resetAsset = getAssetsForCategory(resetCat?.id ?? '')[0];
      setForm({
        priority: 'Medium',
        dueDate: '',
        location: { building: '', floor: '', room: '' },
        serviceItems: [
          {
            id: crypto.randomUUID(),
            assetId: resetAsset?.id ?? '',
            assetNameSnapshot: resetAsset ? `${resetAsset.assetTag} — ${resetAsset.name}` : '',
            categoryId: resetCat?.id ?? '',
            title: '',
            description: '',
            quantity: 1,
            estimatedCost: 0,
            dynamicData: {},
          },
        ],
      });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to submit Work Request.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleTransition = async (newStatus: string) => {
    if (!selected || !profile) return;
    await transitionWorkRequestStatus(
      {
        workRequestId: selected.id,
        newStatus,
        internalRemarks: remarks || undefined,
      },
      profile,
    );
    await queryClient.invalidateQueries({ queryKey: ['work-requests'] });
    setSelected(null);
    setRemarks('');
  };

  const handleEvaluateRules = async () => {
    if (!selected || !profile) return;
    await evaluateApprovalForWorkRequest(selected.id, profile);
    await queryClient.invalidateQueries({ queryKey: ['work-requests'] });
    setSelected(null);
  };

  const handleConvertToWo = async () => {
    if (!selected || !profile) return;
    await createWorkOrder(
      {
        source: 'Converted',
        linkedWorkRequestId: selected.id,
        title: selected.title,
        description: selected.description,
        categoryId: selected.categoryId,
        priority: selected.priority,
        dynamicData: selected.dynamicData ?? {},
      },
      profile,
    );
    await queryClient.invalidateQueries({ queryKey: ['work-requests'] });
    await queryClient.invalidateQueries({ queryKey: ['work-orders'] });
    setSelected(null);
  };

  const columns: GridColDef<WorkRequest>[] = [
    { field: 'requestNumber', headerName: 'Request #', width: 150 },
    { field: 'title', headerName: 'Title', flex: 1, minWidth: 200 },
    { field: 'categoryName', headerName: 'Category', width: 160 },
    { field: 'source', headerName: 'Source', width: 130 },
    {
      field: 'priority',
      headerName: 'Priority',
      width: 110,
      renderCell: (p) => (
        <Chip
          size="small"
          label={p.value}
          color={p.value === 'Critical' || p.value === 'High' ? 'error' : 'default'}
        />
      ),
    },
    {
      field: 'status',
      headerName: 'Status',
      width: 170,
      renderCell: (p) => <Chip size="small" label={p.value} color="primary" variant="outlined" />,
    },
    {
      field: 'paymentStatus',
      headerName: 'Payment',
      width: 120,
      renderCell: (p) => (
        <Chip size="small" label={p.value} color={p.value === 'Paid' ? 'success' : 'default'} />
      ),
    },
    ...(canCreate
      ? [
          {
            field: 'actions',
            headerName: 'Actions',
            width: 90,
            sortable: false,
            filterable: false,
            renderCell: (p) => (
              <Tooltip title="Create New via Service Counter">
                <IconButton
                  size="small"
                  onClick={(e) => {
                    e.stopPropagation();
                    navigate(`/service-counter?copyFrom=${p.row.id}`);
                  }}
                >
                  <ContentCopy fontSize="small" />
                </IconButton>
              </Tooltip>
            ),
          } as GridColDef<WorkRequest>,
        ]
      : []),
  ];

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 2 }}>
        <Box>
          <Typography variant="h5" fontWeight={700}>
            Work Requests
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Submit, evaluate, approve, and convert operational service requests.
          </Typography>
        </Box>
        <Box sx={{ display: 'flex', gap: 1 }}>
          {canConfigFields && (
            <Button variant="outlined" startIcon={<Tune />} onClick={() => navigate('/admin/dynamic-fields')}>
              Configure Fields
            </Button>
          )}
          {canCreate && (
            <Button
              variant="contained"
              startIcon={<Add />}
              onClick={() => {
                setCopiedFromNumber(null);
                const defaultCat = categories.find((c) => c.isActive) ?? categories[0];
                const defaultAsset = getAssetsForCategory(defaultCat?.id ?? '')[0];
                setForm((f) => ({
                  ...f,
                  serviceItems: f.serviceItems.map((it, i) =>
                    i === 0
                      ? {
                          ...it,
                          categoryId: it.categoryId || defaultCat?.id || '',
                          assetId: it.assetId || defaultAsset?.id || '',
                          assetNameSnapshot:
                            it.assetNameSnapshot || (defaultAsset ? `${defaultAsset.assetTag} — ${defaultAsset.name}` : ''),
                        }
                      : it,
                  ),
                }));
                setCreateOpen(true);
              }}
            >
              New Work Request
            </Button>
          )}
        </Box>
      </Box>

      <Card sx={{ p: 2, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
        <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap', alignItems: 'center' }}>
          <TextField
            size="small"
            placeholder="Search work requests (request #, title, requester)..."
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
            {Array.from(new Set(requests.map((r) => r.status))).map((st) => (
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
            {Array.from(new Set(requests.map((r) => r.priority))).map((pr) => (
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
            sx={{ minWidth: 140 }}
          >
            <MenuItem value="ALL">All Sources</MenuItem>
            <MenuItem value="Service Counter">Service Counter</MenuItem>
            <MenuItem value="Internal">Internal</MenuItem>
            <MenuItem value="External">External</MenuItem>
          </TextField>
        </Box>
        <DataGrid
          rows={requests.filter((r) => {
            if (categoryFilter !== 'ALL' && r.categoryId !== categoryFilter) return false;
            if (statusFilter === 'OPEN_ONLY') {
              if (String(r.status ?? '').trim().toLowerCase().includes('closed')) return false;
            } else if (statusFilter !== 'ALL' && r.status !== statusFilter) {
              return false;
            }
            if (priorityFilter !== 'ALL' && r.priority !== priorityFilter) return false;
            if (sourceFilter !== 'ALL' && r.source !== sourceFilter) return false;
            const q = searchFilter.trim().toLowerCase();
            if (!q) return true;
            return (
              (r.requestNumber ?? '').toLowerCase().includes(q) ||
              (r.title ?? '').toLowerCase().includes(q) ||
              (r.requesterName ?? '').toLowerCase().includes(q) ||
              (r.categoryName ?? '').toLowerCase().includes(q)
            );
          })}
          columns={columns}
          loading={isLoading}
          autoHeight
          pageSizeOptions={[25, 50]}
          initialState={{ pagination: { paginationModel: { pageSize: 25 } } }}
          slots={{ toolbar: GridToolbar }}
          slotProps={{ toolbar: { showQuickFilter: true } }}
          onRowClick={(p) => navigate(`/work-requests/${p.row.id}`)}
          sx={{ cursor: 'pointer' }}
        />
      </Card>

      <Dialog open={createOpen} onClose={() => setCreateOpen(false)} maxWidth="md" fullWidth>
        <DialogTitle>Submit Work Request</DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: '12px !important' }}>
          {error && <Alert severity="error">{error}</Alert>}
          <Autocomplete
            size="small"
            options={requests}
            value={requests.find((r) => r.requestNumber === copiedFromNumber) ?? null}
            getOptionLabel={(r) => `${r.requestNumber} — ${r.title} (${r.categoryName})`}
            isOptionEqualToValue={(a, b) => a.id === b.id}
            onChange={(_, val) => {
              if (val) {
                applyTemplateFromRequest(val);
              } else {
                setCopiedFromNumber(null);
              }
            }}
            renderInput={(params) => (
              <TextField
                {...params}
                label="Copy from Existing Work Request (Optional)"
                placeholder="Search by WR number, title, or category..."
              />
            )}
          />
          {copiedFromNumber && (
            <Alert severity="info">
              Copied details from <strong>{copiedFromNumber}</strong>. Submitting will create a new Work Request following the latest workflow and approval policy.
            </Alert>
          )}
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2, maxWidth: 480 }}>
            <TextField
              select
              label="Overall Priority"
              value={form.priority}
              onChange={(e) => setForm({ ...form, priority: e.target.value as PriorityLevel })}
            >
              {(['Low', 'Medium', 'High', 'Critical'] as PriorityLevel[]).map((p) => (
                <MenuItem key={p} value={p}>
                  {p}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              label="Due Date"
              type="date"
              InputLabelProps={{ shrink: true }}
              value={form.dueDate}
              onChange={(e) => setForm({ ...form, dueDate: e.target.value })}
            />
          </Box>

          {form.serviceItems.map((item, idx) => (
            <Box
              key={item.id}
              sx={{ p: 2, borderRadius: 2, border: '1px solid', borderColor: 'divider', display: 'flex', flexDirection: 'column', gap: 2 }}
            >
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <Typography variant="subtitle2" fontWeight={700} color="primary">
                  Service Request Detail #{idx + 1}
                </Typography>
                {form.serviceItems.length > 1 && (
                  <IconButton size="small" color="error" onClick={() => removeServiceItem(item.id)}>
                    <DeleteOutline fontSize="small" />
                  </IconButton>
                )}
              </Box>
              <TextField
                label="Request Title"
                value={item.title}
                onChange={(e) => updateServiceItem(item.id, { title: e.target.value })}
                required
                fullWidth
              />
              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2 }}>
                <SearchableSelect
                  label={workCategorySingular}
                  value={item.categoryId || categories.find((c) => c.isActive && (c.allowDirectWorkRequest ?? true))?.id || ''}
                  options={categories
                    .filter((c) => c.isActive && (c.allowDirectWorkRequest ?? true))
                    .map((c) => ({
                      id: c.id,
                      label: c.name,
                      secondary: c.description || undefined,
                    }))}
                  onChange={(nextCatId) => {
                    const catAssets = getAssetsForCategory(nextCatId);
                    const firstA = catAssets[0];
                    updateServiceItem(item.id, {
                      categoryId: nextCatId,
                      assetId: firstA?.id ?? '',
                      assetNameSnapshot: firstA ? `${firstA.assetTag} — ${firstA.name}` : '',
                    });
                  }}
                  required
                />

                {(() => {
                  const catId = item.categoryId || categories.find((c) => c.isActive)?.id || '';
                  const catAssets = getAssetsForCategory(catId);
                  const effectiveAssetId =
                    item.assetId && catAssets.some((a) => a.id === item.assetId)
                      ? item.assetId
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
                      onChange={(selectedAssetId) => {
                        const assetObj = catAssets.find((a) => a.id === selectedAssetId);
                        updateServiceItem(item.id, {
                          categoryId: catId,
                          assetId: selectedAssetId,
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
              </Box>
              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2 }}>
                <TextField
                  label="Quantity"
                  type="number"
                  inputProps={{ min: 1, step: 1 }}
                  value={item.quantity}
                  onChange={(e) =>
                    updateServiceItem(item.id, {
                      quantity: Math.max(1, Math.floor(Number(e.target.value) || 1)),
                    })
                  }
                  required
                />
                {(wrFormConfig?.showEstimatedCost ?? true) && (
                  <MoneyField
                    label="Estimated Cost"
                    value={item.estimatedCost}
                    onChange={(val) => updateServiceItem(item.id, { estimatedCost: val })}
                  />
                )}
              </Box>
              <TextField
                label="Description"
                value={item.description}
                onChange={(e) => updateServiceItem(item.id, { description: e.target.value })}
                multiline
                rows={2}
                required
                fullWidth
              />
              <DynamicFormRenderer
                formVersion={wrFormConfig}
                fieldDefinitions={fieldDefs}
                values={item.dynamicData}
                onChange={(dynamicData) => updateServiceItem(item.id, { dynamicData })}
                location={idx === 0 ? form.location : undefined}
                onLocationChange={idx === 0 ? (location) => setForm({ ...form, location }) : undefined}
              />
            </Box>
          ))}
          <Button variant="outlined" fullWidth startIcon={<Add />} onClick={addServiceItem}>
            Add Service Item
          </Button>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCreateOpen(false)}>Cancel</Button>
          <Button variant="contained" onClick={handleSubmit} disabled={submitting}>
            {submitting ? 'Submitting...' : 'Submit Request'}
          </Button>
        </DialogActions>
      </Dialog>

      <Drawer anchor="right" open={Boolean(selected)} onClose={() => setSelected(null)}>
        {selected && (
          <Box sx={{ width: { xs: '100vw', sm: 460 }, p: 3, display: 'flex', flexDirection: 'column', gap: 2 }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <Typography variant="h6" fontWeight={700}>
                {selected.requestNumber}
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
                      const res = await regenerateReceiptForRecord({ type: 'workRequest', recordId: selected.id }, profile);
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
                <Chip label={selected.status} color="primary" size="small" />
              </Box>
            </Box>

            <Typography variant="subtitle1" fontWeight={600}>{selected.title}</Typography>
            <Typography variant="body2" color="text.secondary">{selected.description}</Typography>

            <Divider />

            <Typography variant="body2"><strong>Category:</strong> {selected.categoryName}</Typography>
            <Typography variant="body2"><strong>Requester:</strong> {selected.requesterName}</Typography>
            <Typography variant="body2"><strong>Source:</strong> {selected.source}</Typography>
            <Typography variant="body2"><strong>Payment Status:</strong> {selected.paymentStatus}</Typography>
            <Typography variant="body2"><strong>Approval Status:</strong> {selected.approvalStatus}</Typography>
            {selected.linkedWorkOrderNumber && (
              <Typography variant="body2">
                <strong>Linked Work Order:</strong> {selected.linkedWorkOrderNumber}
              </Typography>
            )}

            <Divider />

            <TextField
              label="Internal Remarks (Private)"
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              multiline
              rows={2}
              size="small"
            />

            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
              <Button size="small" variant="outlined" startIcon={<Rule />} onClick={handleEvaluateRules}>
                Run Approval Rules
              </Button>
              {canApprove && selected.status !== 'Approved' && (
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
              {canApprove && selected.status !== 'Rejected' && (
                <Button size="small" variant="outlined" color="error" onClick={() => handleTransition('Rejected')}>
                  Reject
                </Button>
              )}
              {canCreateWo && selected.status === 'Approved' && !selected.linkedWorkOrderId && (
                <Button
                  size="small"
                  variant="contained"
                  color="secondary"
                  startIcon={<Engineering />}
                  onClick={handleConvertToWo}
                >
                  Convert to Work Order
                </Button>
              )}
            </Box>

            <Divider />

            <Typography variant="subtitle2" fontWeight={700}>
              Activity &amp; Status Logs ({wrLogs.length})
            </Typography>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, maxHeight: 240, overflowY: 'auto' }}>
              {wrLogs.map((log) => (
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
                  {log.publicNote && (
                    <Typography variant="caption" display="block" sx={{ mt: 0.5 }}>
                      {log.publicNote}
                    </Typography>
                  )}
                </Box>
              ))}
              {wrLogs.length === 0 && (
                <Typography variant="caption" color="text.secondary">
                  No activity logs recorded yet.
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
