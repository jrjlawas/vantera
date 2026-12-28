import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  InputAdornment,
  MenuItem,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { DataGrid, GridColDef, GridPaginationModel } from '@mui/x-data-grid';
import { Add, DeleteOutline, Edit, Search, Tune } from '@mui/icons-material';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  arrayRemove,
  arrayUnion,
  collection,
  doc,
  DocumentData,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  QueryConstraint,
  QueryDocumentSnapshot,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from '@/services/firebase/config';
import { recordAuditLog } from '@/services/operations/auditService';
import { SearchableSelect } from '@/components/forms/SearchableSelect';
import { AssetFieldConfig, DynamicFormVersion } from '@/types/dynamicFields';
import { Asset, WorkRequestCategory } from '@/types/work';
import { useAuthStore } from '@/stores/authStore';
import { useUiStore } from '@/stores/uiStore';
import { getTerminology } from '@/utils/terminology';

export const AssetsPage: React.FC = () => {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { profile, hasPermission } = useAuthStore();
  const { businessProfile } = useUiStore();
  const { assetSingular, assetPlural, workCategorySingular } = getTerminology(businessProfile);
  const canCreate = hasPermission('asset_management', 'assets', 'Create');
  const canEdit =
    hasPermission('asset_management', 'assets', 'Edit') ||
    hasPermission('asset_management', 'assets', 'Manage');
  const canConfigFields =
    hasPermission('workflow_management', 'configure_fields', 'Manage') ||
    hasPermission('workflow_management', 'configure_fields', 'Edit') ||
    hasPermission('workflow_management', 'dynamic_fields', 'Manage');

  const [open, setOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [editingAsset, setEditingAsset] = useState<Asset | null>(null);
  const [saving, setSaving] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [paginationModel, setPaginationModel] = useState<GridPaginationModel>({
    page: 0,
    pageSize: 25,
  });

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim().toLowerCase());
      setPaginationModel((prev) => ({ ...prev, page: 0 }));
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  interface BulkAssetRow {
    rowId: string;
    assetTag: string;
    name: string;
    categoryId: string;
    status: Asset['status'];
    locationName: string;
    serialNumber: string;
    manufacturer: string;
    model: string;
    notes: string;
  }

  const makeBlankRow = (defaultCategoryId: string): BulkAssetRow => ({
    rowId: crypto.randomUUID(),
    assetTag: '',
    name: '',
    categoryId: defaultCategoryId,
    status: 'Active',
    locationName: '',
    serialNumber: '',
    manufacturer: '',
    model: '',
    notes: '',
  });

  const [bulkRows, setBulkRows] = useState<BulkAssetRow[]>(() =>
    Array.from({ length: 5 }, () => makeBlankRow('')),
  );
  const [form, setForm] = useState({
    assetTag: '',
    name: '',
    categoryId: '',
    categoryName: '',
    status: 'Active' as Asset['status'],
    locationName: '',
    serialNumber: '',
    manufacturer: '',
    model: '',
    notes: '',
  });

  const { data: assetFormConfig } = useQuery({
    queryKey: ['asset-form-config'],
    queryFn: async () => {
      const snap = await getDoc(doc(db, 'dynamicFormVersions', 'assets_default'));
      return snap.exists() ? (snap.data() as DynamicFormVersion) : null;
    },
  });

  const assetFields: AssetFieldConfig = {
    showCategory: true,
    showStatus: true,
    showLocation: true,
    showSerialNumber: true,
    showManufacturer: true,
    showModel: true,
    showNotes: true,
    ...(assetFormConfig?.assetFields ?? {}),
  };

  const { data: categories = [] } = useQuery({
    queryKey: ['work-categories'],
    queryFn: async () => {
      const snap = await getDocs(collection(db, 'workRequestCategories'));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as WorkRequestCategory);
    },
  });

  const activeCategories = useMemo(() => categories.filter((c) => c.isActive), [categories]);

  const { categoryById, categoryByAssetId } = useMemo(() => {
    const byId = new Map<string, WorkRequestCategory>();
    const byAsset = new Map<string, WorkRequestCategory>();
    for (const c of categories) {
      byId.set(c.id, c);
      if (Array.isArray(c.assetIds)) {
        for (const aId of c.assetIds) {
          if (!byAsset.has(aId)) byAsset.set(aId, c);
        }
      }
    }
    return { categoryById: byId, categoryByAssetId: byAsset };
  }, [categories]);

  const PAGE_SIZE = 50;

  const { data: totalAssetCount } = useQuery({
    queryKey: ['assets-count', categoryFilter, statusFilter],
    queryFn: async () => {
      const constraints: QueryConstraint[] = [];
      if (categoryFilter !== 'ALL') constraints.push(where('categoryId', '==', categoryFilter));
      if (statusFilter !== 'ALL') constraints.push(where('status', '==', statusFilter));
      const snap = await getCountFromServer(query(collection(db, 'assets'), ...constraints));
      return snap.data().count;
    },
  });

  const {
    data: assetPages,
    isLoading,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useInfiniteQuery({
    queryKey: ['assets', categoryFilter, statusFilter],
    initialPageParam: null as QueryDocumentSnapshot<DocumentData> | null,
    queryFn: async ({ pageParam }) => {
      const constraints: QueryConstraint[] = [];
      if (categoryFilter !== 'ALL') constraints.push(where('categoryId', '==', categoryFilter));
      if (statusFilter !== 'ALL') constraints.push(where('status', '==', statusFilter));
      constraints.push(orderBy('createdAt', 'desc'));
      if (pageParam) constraints.push(startAfter(pageParam));
      constraints.push(limit(PAGE_SIZE));

      const snap = await getDocs(query(collection(db, 'assets'), ...constraints));
      const items = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Asset);
      const lastDoc = snap.docs.length === PAGE_SIZE ? snap.docs[snap.docs.length - 1] : null;
      return { items, nextCursor: lastDoc };
    },
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });

  const loadedAssets = useMemo(
    () => assetPages?.pages.flatMap((p) => p.items) ?? [],
    [assetPages],
  );

  const filteredAssets = useMemo(() => {
    if (!debouncedSearch) return loadedAssets;
    return loadedAssets.filter((a) => {
      const catName =
        categoryById.get(a.categoryId ?? '')?.name ??
        categoryByAssetId.get(a.id)?.name ??
        a.categoryName ??
        '';
      return (
        (a.assetTag ?? '').toLowerCase().includes(debouncedSearch) ||
        (a.name ?? '').toLowerCase().includes(debouncedSearch) ||
        catName.toLowerCase().includes(debouncedSearch) ||
        (a.locationName ?? '').toLowerCase().includes(debouncedSearch) ||
        (a.serialNumber ?? '').toLowerCase().includes(debouncedSearch) ||
        (a.manufacturer ?? '').toLowerCase().includes(debouncedSearch) ||
        (a.model ?? '').toLowerCase().includes(debouncedSearch)
      );
    });
  }, [loadedAssets, debouncedSearch, categoryById, categoryByAssetId]);

  const resetForm = () => {
    const firstCat = activeCategories[0] ?? categories[0];
    setForm({
      assetTag: '',
      name: '',
      categoryId: firstCat?.id ?? '',
      categoryName: firstCat?.name ?? '',
      status: 'Active',
      locationName: '',
      serialNumber: '',
      manufacturer: '',
      model: '',
      notes: '',
    });
  };

  const openCreateDialog = () => {
    const defaultCatId = activeCategories[0]?.id ?? categories[0]?.id ?? '';
    setBulkError(null);
    setBulkRows(Array.from({ length: 5 }, () => makeBlankRow(defaultCatId)));
    setBulkOpen(true);
  };

  const updateBulkRow = (rowId: string, patch: Partial<BulkAssetRow>) => {
    setBulkRows((prev) => prev.map((r) => (r.rowId === rowId ? { ...r, ...patch } : r)));
  };

  const addBulkRows = (count: number) => {
    const defaultCatId = activeCategories[0]?.id ?? categories[0]?.id ?? '';
    setBulkRows((prev) => [...prev, ...Array.from({ length: count }, () => makeBlankRow(defaultCatId))]);
  };

  const removeBulkRow = (rowId: string) => {
    setBulkRows((prev) => (prev.length > 1 ? prev.filter((r) => r.rowId !== rowId) : prev));
  };

  const handleBulkSave = async () => {
    setBulkError(null);
    const nonEmptyRows = bulkRows.filter(
      (r) =>
        r.assetTag.trim() ||
        r.name.trim() ||
        r.locationName.trim() ||
        r.serialNumber.trim() ||
        r.manufacturer.trim() ||
        r.model.trim() ||
        r.notes.trim(),
    );
    if (nonEmptyRows.length === 0) {
      setBulkError(`Enter at least one ${assetSingular} row before submitting.`);
      return;
    }

    for (let i = 0; i < bulkRows.length; i++) {
      const r = bulkRows[i];
      const hasAny =
        r.assetTag.trim() ||
        r.name.trim() ||
        r.locationName.trim() ||
        r.serialNumber.trim() ||
        r.manufacturer.trim() ||
        r.model.trim() ||
        r.notes.trim();
      if (hasAny && (!r.assetTag.trim() || !r.name.trim())) {
        setBulkError(`Row #${i + 1} requires both ${assetSingular} Tag and ${assetSingular} Name.`);
        return;
      }
    }

    setSaving(true);
    try {
      const batch = writeBatch(db);
      const categoryAdditions = new Map<string, string[]>();

      for (const r of nonEmptyRows) {
        const selectedCat =
          categories.find((c) => c.id === r.categoryId) ?? activeCategories[0] ?? categories[0];
        const resolvedCatId = selectedCat?.id ?? '';
        const resolvedCatName = selectedCat?.name ?? '';

        const ref = doc(collection(db, 'assets'));
        batch.set(ref, {
          id: ref.id,
          assetTag: r.assetTag.trim(),
          name: r.name.trim(),
          categoryId: resolvedCatId,
          categoryName: resolvedCatName,
          status: r.status,
          locationName: r.locationName.trim(),
          serialNumber: r.serialNumber.trim(),
          manufacturer: r.manufacturer.trim(),
          model: r.model.trim(),
          notes: r.notes.trim(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        if (resolvedCatId) {
          const list = categoryAdditions.get(resolvedCatId) ?? [];
          list.push(ref.id);
          categoryAdditions.set(resolvedCatId, list);
        }
      }

      await batch.commit();

      // Sync category -> assetIds for all created assets
      for (const [catId, ids] of categoryAdditions.entries()) {
        await updateDoc(doc(db, 'workRequestCategories', catId), {
          assetIds: arrayUnion(...ids),
        }).catch(() => {});
      }

      if (profile) {
        await recordAuditLog({
          actorUid: profile.uid,
          actorName: `${profile.firstName} ${profile.lastName}`,
          action: 'BULK_CREATE',
          module: 'Asset Management',
          feature: 'Assets',
          targetRecordId: 'bulk_register',
          targetDisplayName: `${nonEmptyRows.length} ${assetPlural}`,
          description: `Bulk registered ${nonEmptyRows.length} ${assetPlural.toLowerCase()} via Excel-style grid`,
        });
      }

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['assets'] }),
        queryClient.invalidateQueries({ queryKey: ['assets-count'] }),
        queryClient.invalidateQueries({ queryKey: ['work-categories'] }),
        queryClient.invalidateQueries({ queryKey: ['work-category-assets'] }),
        queryClient.invalidateQueries({ queryKey: ['work-request-assets'] }),
        queryClient.invalidateQueries({ queryKey: ['service-counter-assets'] }),
        queryClient.invalidateQueries({ queryKey: ['work-order-assets'] }),
      ]);
      setBulkOpen(false);
    } catch (err: unknown) {
      setBulkError(err instanceof Error ? err.message : `Failed to register ${assetPlural.toLowerCase()}.`);
    } finally {
      setSaving(false);
    }
  };

  const openEditDialog = (asset: Asset) => {
    setEditingAsset(asset);
    const matchedCat =
      categories.find((c) => c.id === asset.categoryId) ??
      categories.find((c) => c.assetIds?.includes(asset.id));
    setForm({
      assetTag: asset.assetTag ?? '',
      name: asset.name ?? '',
      categoryId: matchedCat?.id ?? '',
      categoryName: matchedCat?.name ?? '',
      status: asset.status ?? 'Active',
      locationName: asset.locationName ?? '',
      serialNumber: asset.serialNumber ?? '',
      manufacturer: asset.manufacturer ?? '',
      model: asset.model ?? '',
      notes: asset.notes ?? '',
    });
    setOpen(true);
  };

  const handleSave = async () => {
    if (!form.assetTag.trim() || !form.name.trim()) return;
    const selectedCat =
      categories.find((c) => c.id === form.categoryId) ?? activeCategories[0] ?? categories[0];
    const resolvedCategoryId = selectedCat?.id ?? form.categoryId ?? '';
    const resolvedCategoryName = selectedCat?.name ?? form.categoryName ?? '';
    if (assetFields.showCategory && !resolvedCategoryId) return;

    setSaving(true);
    try {
      let targetAssetId: string;
      if (editingAsset) {
        targetAssetId = editingAsset.id;
        await updateDoc(doc(db, 'assets', editingAsset.id), {
          assetTag: form.assetTag.trim(),
          name: form.name.trim(),
          categoryId: resolvedCategoryId,
          categoryName: resolvedCategoryName,
          status: form.status,
          locationName: form.locationName.trim(),
          serialNumber: form.serialNumber.trim(),
          manufacturer: form.manufacturer.trim(),
          model: form.model.trim(),
          notes: form.notes.trim(),
          updatedAt: serverTimestamp(),
        });

        // Sync category -> assetIds relationship
        if (editingAsset.categoryId && editingAsset.categoryId !== resolvedCategoryId) {
          const prevCatExists = categories.some((c) => c.id === editingAsset.categoryId);
          if (prevCatExists) {
            await updateDoc(doc(db, 'workRequestCategories', editingAsset.categoryId), {
              assetIds: arrayRemove(editingAsset.id),
            }).catch(() => {});
          }
        }
        await updateDoc(doc(db, 'workRequestCategories', resolvedCategoryId), {
          assetIds: arrayUnion(editingAsset.id),
        }).catch(() => {});

        if (profile) {
          await recordAuditLog({
            actorUid: profile.uid,
            actorName: `${profile.firstName} ${profile.lastName}`,
            action: 'UPDATE',
            module: 'Asset Management',
            feature: 'Assets',
            targetRecordId: editingAsset.id,
            targetDisplayName: `${form.assetTag.trim()} — ${form.name.trim()}`,
            description: `Updated asset "${form.assetTag.trim()} — ${form.name.trim()}"`,
            previousValues: {
              assetTag: editingAsset.assetTag,
              name: editingAsset.name,
              status: editingAsset.status,
              categoryName: editingAsset.categoryName,
            },
            newValues: {
              assetTag: form.assetTag.trim(),
              name: form.name.trim(),
              status: form.status,
              categoryName: resolvedCategoryName,
            },
          });
        }
      } else {
        const ref = doc(collection(db, 'assets'));
        targetAssetId = ref.id;
        await setDoc(ref, {
          id: ref.id,
          assetTag: form.assetTag.trim(),
          name: form.name.trim(),
          categoryId: resolvedCategoryId,
          categoryName: resolvedCategoryName,
          status: form.status,
          locationName: form.locationName.trim(),
          serialNumber: form.serialNumber.trim(),
          manufacturer: form.manufacturer.trim(),
          model: form.model.trim(),
          notes: form.notes.trim(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        await updateDoc(doc(db, 'workRequestCategories', resolvedCategoryId), {
          assetIds: arrayUnion(targetAssetId),
        }).catch(() => {});

        if (profile) {
          await recordAuditLog({
            actorUid: profile.uid,
            actorName: `${profile.firstName} ${profile.lastName}`,
            action: 'CREATE',
            module: 'Asset Management',
            feature: 'Assets',
            targetRecordId: ref.id,
            targetDisplayName: `${form.assetTag.trim()} — ${form.name.trim()}`,
            description: `Registered asset "${form.assetTag.trim()} — ${form.name.trim()}"`,
          });
        }
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['assets'] }),
        queryClient.invalidateQueries({ queryKey: ['assets-count'] }),
        queryClient.invalidateQueries({ queryKey: ['work-categories'] }),
        queryClient.invalidateQueries({ queryKey: ['work-category-assets'] }),
        queryClient.invalidateQueries({ queryKey: ['work-request-assets'] }),
        queryClient.invalidateQueries({ queryKey: ['service-counter-assets'] }),
        queryClient.invalidateQueries({ queryKey: ['work-order-assets'] }),
      ]);
      setOpen(false);
      setEditingAsset(null);
      resetForm();
    } finally {
      setSaving(false);
    }
  };

  const columns: GridColDef<Asset>[] = [
    ...((assetFields.showAssetTagColumn ?? true)
      ? [{ field: 'assetTag', headerName: `${assetSingular} Tag`, width: 140 } as GridColDef<Asset>]
      : []),
    ...((assetFields.showNameColumn ?? true)
      ? [{ field: 'name', headerName: `${assetSingular} Name`, flex: 1, minWidth: 200 } as GridColDef<Asset>]
      : []),
    ...((assetFields.showCategoryColumn ?? assetFields.showCategory)
      ? [
          {
            field: 'categoryName',
            headerName: workCategorySingular,
            width: 170,
            valueGetter: (_val, row) => {
              const linkedCat = categoryById.get(row.categoryId ?? '') ?? categoryByAssetId.get(row.id);
              return linkedCat?.name ?? row.categoryName ?? '—';
            },
          } as GridColDef<Asset>,
        ]
      : []),
    ...((assetFields.showLocationColumn ?? assetFields.showLocation)
      ? [{ field: 'locationName', headerName: 'Location', width: 160 } as GridColDef<Asset>]
      : []),
    ...((assetFields.showSerialNumberColumn ?? assetFields.showSerialNumber)
      ? [{ field: 'serialNumber', headerName: 'Serial #', width: 150 } as GridColDef<Asset>]
      : []),
    ...(assetFields.showManufacturerColumn
      ? [{ field: 'manufacturer', headerName: 'Manufacturer', width: 150 } as GridColDef<Asset>]
      : []),
    ...(assetFields.showModelColumn
      ? [{ field: 'model', headerName: 'Model', width: 150 } as GridColDef<Asset>]
      : []),
    ...((assetFields.showStatusColumn ?? assetFields.showStatus)
      ? [
          {
            field: 'status',
            headerName: 'Status',
            width: 140,
            renderCell: (p) => (
              <Chip size="small" label={p.value} color={p.value === 'Active' ? 'success' : 'warning'} />
            ),
          } as GridColDef<Asset>,
        ]
      : []),
    ...(canEdit
      ? [
          {
            field: 'actions',
            headerName: 'Actions',
            width: 90,
            sortable: false,
            filterable: false,
            renderCell: (p) => (
              <Tooltip title="Edit Asset">
                <IconButton
                  size="small"
                  onClick={(e) => {
                    e.stopPropagation();
                    openEditDialog(p.row);
                  }}
                >
                  <Edit fontSize="small" />
                </IconButton>
              </Tooltip>
            ),
          } as GridColDef<Asset>,
        ]
      : []),
  ];

  const handlePaginationChange = (model: GridPaginationModel) => {
    setPaginationModel(model);
    const neededCount = (model.page + 1) * model.pageSize;
    if (neededCount >= loadedAssets.length && hasNextPage && !isFetchingNextPage) {
      fetchNextPage();
    }
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1.5 }}>
        <Box>
          <Typography variant="h5" fontWeight={700}>
            {assetSingular} Registry
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Organizational {assetPlural.toLowerCase()} integrated with Work Requests, Work Orders, and Reference Fields.
          </Typography>
        </Box>
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
          {canConfigFields && (
            <Button
              variant="outlined"
              startIcon={<Tune />}
              onClick={() => navigate('/admin/dynamic-fields?tab=assets')}
            >
              Configure Fields
            </Button>
          )}
          {canCreate && (
            <Button variant="contained" startIcon={<Add />} onClick={openCreateDialog}>
              Register {assetSingular}
            </Button>
          )}
        </Box>
      </Box>

      <Card sx={{ p: 2, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
        <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap', alignItems: 'center' }}>
          <TextField
            size="small"
            placeholder={`Search loaded ${assetPlural.toLowerCase()} (tag, name, serial, location)...`}
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            sx={{ flex: 1, minWidth: 240 }}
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
            onChange={(e) => {
              setCategoryFilter(e.target.value);
              setPaginationModel((prev) => ({ ...prev, page: 0 }));
            }}
            sx={{ minWidth: 190 }}
          >
            <MenuItem value="ALL">All {workCategorySingular}</MenuItem>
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
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPaginationModel((prev) => ({ ...prev, page: 0 }));
            }}
            sx={{ minWidth: 150 }}
          >
            <MenuItem value="ALL">All Statuses</MenuItem>
            <MenuItem value="Active">Active</MenuItem>
            <MenuItem value="Under Maintenance">Under Maintenance</MenuItem>
            <MenuItem value="Out of Service">Out of Service</MenuItem>
            <MenuItem value="Retired">Retired</MenuItem>
          </TextField>
        </Box>

        <DataGrid
          rows={filteredAssets}
          columns={columns}
          loading={isLoading || isFetchingNextPage}
          paginationModel={paginationModel}
          onPaginationModelChange={handlePaginationChange}
          pageSizeOptions={[25, 50, 100]}
          disableRowSelectionOnClick
          onRowClick={(p) => {
            if (canEdit) openEditDialog(p.row);
          }}
          sx={{ height: 560, cursor: canEdit ? 'pointer' : 'default' }}
        />

        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1 }}>
          <Typography variant="caption" color="text.secondary">
            Showing {filteredAssets.length} of {loadedAssets.length} loaded {assetPlural.toLowerCase()}
            {typeof totalAssetCount === 'number' ? ` (${totalAssetCount} total in registry)` : ''}
          </Typography>
          {hasNextPage && (
            <Button
              size="small"
              variant="outlined"
              disabled={isFetchingNextPage}
              startIcon={isFetchingNextPage ? <CircularProgress size={14} /> : undefined}
              onClick={() => fetchNextPage()}
            >
              {isFetchingNextPage ? 'Loading more...' : `Load Next ${PAGE_SIZE}`}
            </Button>
          )}
        </Box>
      </Card>

      <Dialog open={open} onClose={() => !saving && setOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>
          {editingAsset ? `Edit ${assetSingular}: ${editingAsset.assetTag}` : `Register New ${assetSingular}`}
        </DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: '12px !important' }}>
          <TextField label={`${assetSingular} Tag (e.g. AST-1001)`} value={form.assetTag} onChange={(e) => setForm({ ...form, assetTag: e.target.value })} required />
          <TextField label={`${assetSingular} Name`} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          {assetFields.showCategory && (
            <SearchableSelect
              label={workCategorySingular}
              value={form.categoryId || activeCategories[0]?.id || ''}
              options={activeCategories.map((c) => ({
                id: c.id,
                label: c.name,
                secondary: c.description || undefined,
              }))}
              onChange={(nextId) => {
                const cat = categories.find((c) => c.id === nextId);
                setForm({
                  ...form,
                  categoryId: nextId,
                  categoryName: cat?.name ?? '',
                });
              }}
              required
            />
          )}
          {assetFields.showStatus && (
            <TextField
              select
              label="Status"
              value={form.status}
              onChange={(e) => setForm({ ...form, status: e.target.value as Asset['status'] })}
            >
              <MenuItem value="Active">Active</MenuItem>
              <MenuItem value="In Maintenance">In Maintenance</MenuItem>
              <MenuItem value="Retired">Retired</MenuItem>
              <MenuItem value="Disposed">Disposed</MenuItem>
              <MenuItem value="Deactivated">Deactivated</MenuItem>
            </TextField>
          )}
          {assetFields.showLocation && (
            <TextField label="Location" value={form.locationName} onChange={(e) => setForm({ ...form, locationName: e.target.value })} />
          )}
          {assetFields.showSerialNumber && (
            <TextField label="Serial Number" value={form.serialNumber} onChange={(e) => setForm({ ...form, serialNumber: e.target.value })} />
          )}
          {assetFields.showManufacturer && (
            <TextField label="Manufacturer" value={form.manufacturer} onChange={(e) => setForm({ ...form, manufacturer: e.target.value })} />
          )}
          {assetFields.showModel && (
            <TextField label="Model" value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} />
          )}
          {assetFields.showNotes && (
            <TextField label="Notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} multiline rows={2} />
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)} disabled={saving}>Cancel</Button>
          <Button variant="contained" onClick={handleSave} disabled={saving || !form.assetTag.trim() || !form.name.trim()}>
            {saving ? 'Saving...' : editingAsset ? 'Save Changes' : 'Register'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Excel-Like Bulk Registration Dialog */}
      <Dialog open={bulkOpen} onClose={() => !saving && setBulkOpen(false)} maxWidth="xl" fullWidth>
        <DialogTitle sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1 }}>
          <span>Register {assetPlural} (Spreadsheet View)</span>
          <Box sx={{ display: 'flex', gap: 1 }}>
            <Button size="small" variant="outlined" startIcon={<Add />} onClick={() => addBulkRows(1)}>
              Add Row
            </Button>
            <Button size="small" variant="outlined" startIcon={<Add />} onClick={() => addBulkRows(5)}>
              Add 5 Rows
            </Button>
          </Box>
        </DialogTitle>
        <DialogContent sx={{ pt: '8px !important', display: 'flex', flexDirection: 'column', gap: 1.5 }}>
          <Typography variant="caption" color="text.secondary">
            Fill out rows like a spreadsheet (use Tab to move across cells). Empty rows are ignored on submit.
          </Typography>
          {bulkError && <Alert severity="error">{bulkError}</Alert>}
          <TableContainer sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 1, maxHeight: 460 }}>
            <Table size="small" stickyHeader sx={{ minWidth: 900 }}>
              <TableHead>
                <TableRow>
                  <TableCell sx={{ width: 44, fontWeight: 700, bgcolor: 'action.hover' }}>#</TableCell>
                  <TableCell sx={{ minWidth: 140, fontWeight: 700, bgcolor: 'action.hover' }}>{assetSingular} Tag *</TableCell>
                  <TableCell sx={{ minWidth: 180, fontWeight: 700, bgcolor: 'action.hover' }}>{assetSingular} Name *</TableCell>
                  {assetFields.showCategory && (
                    <TableCell sx={{ minWidth: 200, fontWeight: 700, bgcolor: 'action.hover' }}>{workCategorySingular}</TableCell>
                  )}
                  {assetFields.showStatus && (
                    <TableCell sx={{ minWidth: 140, fontWeight: 700, bgcolor: 'action.hover' }}>Status</TableCell>
                  )}
                  {assetFields.showLocation && (
                    <TableCell sx={{ minWidth: 150, fontWeight: 700, bgcolor: 'action.hover' }}>Location</TableCell>
                  )}
                  {assetFields.showSerialNumber && (
                    <TableCell sx={{ minWidth: 140, fontWeight: 700, bgcolor: 'action.hover' }}>Serial #</TableCell>
                  )}
                  {assetFields.showManufacturer && (
                    <TableCell sx={{ minWidth: 140, fontWeight: 700, bgcolor: 'action.hover' }}>Manufacturer</TableCell>
                  )}
                  {assetFields.showModel && (
                    <TableCell sx={{ minWidth: 130, fontWeight: 700, bgcolor: 'action.hover' }}>Model</TableCell>
                  )}
                  {assetFields.showNotes && (
                    <TableCell sx={{ minWidth: 170, fontWeight: 700, bgcolor: 'action.hover' }}>Notes</TableCell>
                  )}
                  <TableCell sx={{ width: 48, bgcolor: 'action.hover' }} />
                </TableRow>
              </TableHead>
              <TableBody>
                {bulkRows.map((row, idx) => (
                  <TableRow key={row.rowId} hover>
                    <TableCell sx={{ color: 'text.secondary', fontWeight: 600 }}>{idx + 1}</TableCell>
                    <TableCell sx={{ p: 0.5 }}>
                      <TextField
                        size="small"
                        fullWidth
                        placeholder="AST-1001"
                        value={row.assetTag}
                        onChange={(e) => updateBulkRow(row.rowId, { assetTag: e.target.value })}
                      />
                    </TableCell>
                    <TableCell sx={{ p: 0.5 }}>
                      <TextField
                        size="small"
                        fullWidth
                        placeholder={`Enter ${assetSingular.toLowerCase()} name`}
                        value={row.name}
                        onChange={(e) => updateBulkRow(row.rowId, { name: e.target.value })}
                      />
                    </TableCell>
                    {assetFields.showCategory && (
                      <TableCell sx={{ p: 0.5 }}>
                        <SearchableSelect
                          size="small"
                          label=""
                          placeholder={`Select ${workCategorySingular.toLowerCase()}...`}
                          value={row.categoryId || activeCategories[0]?.id || ''}
                          options={activeCategories.map((c) => ({
                            id: c.id,
                            label: c.name,
                          }))}
                          onChange={(nextId) => updateBulkRow(row.rowId, { categoryId: nextId })}
                        />
                      </TableCell>
                    )}
                    {assetFields.showStatus && (
                      <TableCell sx={{ p: 0.5 }}>
                        <TextField
                          select
                          size="small"
                          fullWidth
                          value={row.status}
                          onChange={(e) => updateBulkRow(row.rowId, { status: e.target.value as Asset['status'] })}
                        >
                          <MenuItem value="Active">Active</MenuItem>
                          <MenuItem value="In Maintenance">In Maintenance</MenuItem>
                          <MenuItem value="Retired">Retired</MenuItem>
                          <MenuItem value="Disposed">Disposed</MenuItem>
                          <MenuItem value="Deactivated">Deactivated</MenuItem>
                        </TextField>
                      </TableCell>
                    )}
                    {assetFields.showLocation && (
                      <TableCell sx={{ p: 0.5 }}>
                        <TextField
                          size="small"
                          fullWidth
                          placeholder="Location"
                          value={row.locationName}
                          onChange={(e) => updateBulkRow(row.rowId, { locationName: e.target.value })}
                        />
                      </TableCell>
                    )}
                    {assetFields.showSerialNumber && (
                      <TableCell sx={{ p: 0.5 }}>
                        <TextField
                          size="small"
                          fullWidth
                          placeholder="Serial #"
                          value={row.serialNumber}
                          onChange={(e) => updateBulkRow(row.rowId, { serialNumber: e.target.value })}
                        />
                      </TableCell>
                    )}
                    {assetFields.showManufacturer && (
                      <TableCell sx={{ p: 0.5 }}>
                        <TextField
                          size="small"
                          fullWidth
                          placeholder="Manufacturer"
                          value={row.manufacturer}
                          onChange={(e) => updateBulkRow(row.rowId, { manufacturer: e.target.value })}
                        />
                      </TableCell>
                    )}
                    {assetFields.showModel && (
                      <TableCell sx={{ p: 0.5 }}>
                        <TextField
                          size="small"
                          fullWidth
                          placeholder="Model"
                          value={row.model}
                          onChange={(e) => updateBulkRow(row.rowId, { model: e.target.value })}
                        />
                      </TableCell>
                    )}
                    {assetFields.showNotes && (
                      <TableCell sx={{ p: 0.5 }}>
                        <TextField
                          size="small"
                          fullWidth
                          placeholder="Notes"
                          value={row.notes}
                          onChange={(e) => updateBulkRow(row.rowId, { notes: e.target.value })}
                        />
                      </TableCell>
                    )}
                    <TableCell sx={{ p: 0.5 }} align="center">
                      <IconButton
                        size="small"
                        color="error"
                        disabled={bulkRows.length <= 1}
                        onClick={() => removeBulkRow(row.rowId)}
                      >
                        <DeleteOutline fontSize="small" />
                      </IconButton>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setBulkOpen(false)} disabled={saving}>
            Cancel
          </Button>
          <Button variant="contained" onClick={handleBulkSave} disabled={saving}>
            {saving
              ? 'Saving...'
              : `Save & Submit (${bulkRows.filter((r) => r.assetTag.trim() || r.name.trim()).length})`}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};
