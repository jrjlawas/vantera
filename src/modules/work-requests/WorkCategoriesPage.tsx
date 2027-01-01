import React, { useRef, useState } from 'react';
import {
  Alert,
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
  FormControlLabel,
  IconButton,
  MenuItem,
  Radio,
  Switch,
  Tab,
  Tabs,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import {
  AccountTree,
  Add,
  ArrowDownward,
  ArrowUpward,
  DeleteOutline,
  Download,
  DragIndicator,
  Edit,
  Policy,
  Settings,
  Upload,
} from '@mui/icons-material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { collection, doc, getDocs, setDoc, updateDoc } from 'firebase/firestore';
import { db } from '@/services/firebase/config';
import { recordAuditLog } from '@/services/operations/auditService';
import {
  exportCategoryConfigurations,
  importCategoryConfigurations,
  parsePortableCategoryFile,
  PortableCategoryExportFile,
} from '@/services/operations/categoryPortabilityService';
import { useAuthStore } from '@/stores/authStore';
import { useUiStore } from '@/stores/uiStore';
import { getTerminology } from '@/utils/terminology';
import { PriorityLevel, WorkflowNotificationEvent, WorkRequestCategory } from '@/types/work';
import { CategoryApprovalInlinePanel } from './CategoryApprovalInlinePanel';
import { CategoryStatusesPanel } from './CategoryStatusesPanel';
import { SimpleWorkflowBuilder } from './SimpleWorkflowBuilder';

const CATEGORY_COLORS = ['#1976d2', '#2e7d32', '#ed6c02', '#9c27b0', '#0288d1', '#d32f2f', '#455a64'];

const NOTIFICATION_EVENTS: { key: WorkflowNotificationEvent; label: string }[] = [
  { key: 'WORK_REQUEST_SUBMITTED', label: 'Work Request Submitted' },
  { key: 'APPROVAL_REQUIRED', label: 'Approval Required' },
  { key: 'APPROVAL_COMPLETED', label: 'Approval Completed' },
  { key: 'APPROVAL_REJECTED', label: 'Approval Rejected' },
  { key: 'WORK_ASSIGNED', label: 'Work Assigned' },
  { key: 'WORK_REASSIGNED', label: 'Work Reassigned' },
  { key: 'STATUS_CHANGED', label: 'Status Changed' },
  { key: 'WORK_RETURNED_FOR_REVISION', label: 'Returned for Revision' },
  { key: 'ADDITIONAL_INFO_REQUESTED', label: 'Additional Info Requested' },
  { key: 'SLA_APPROACHING', label: 'SLA Approaching' },
  { key: 'SLA_BREACHED', label: 'SLA Breached' },
  { key: 'WORK_COMPLETED', label: 'Work Completed' },
  { key: 'WORK_CANCELLED', label: 'Work Cancelled' },
];

export const WorkCategoriesPage: React.FC = () => {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { profile, hasPermission } = useAuthStore();
  const { businessProfile } = useUiStore();
  const { workCategorySingular, workCategoryPlural } = getTerminology(businessProfile);
  const canManage = hasPermission('work_requests', 'categories', 'Manage');
  const canExportCategories = hasPermission('work_requests', 'categories', 'Export') || canManage;

  const [open, setOpen] = useState(false);
  const [activeTab, setActiveTab] = useState(0);
  const [editingCategory, setEditingCategory] = useState<WorkRequestCategory | null>(null);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [description, setDescription] = useState('');
  const [color, setColor] = useState('#1976d2');
  const [defaultDepartmentId, setDefaultDepartmentId] = useState('');
  const [defaultTeamId, setDefaultTeamId] = useState('');
  const [workOrderPolicy, setWorkOrderPolicy] = useState<WorkRequestCategory['workOrderPolicy']>('AutomaticAfterApproval');
  const [defaultPriority, setDefaultPriority] = useState<PriorityLevel>('Medium');
  const [allowedPriorities, setAllowedPriorities] = useState<PriorityLevel[]>(['Low', 'Medium', 'High', 'Critical']);
  const [newPriorityInput, setNewPriorityInput] = useState('');
  const [dragPriorityIdx, setDragPriorityIdx] = useState<number | null>(null);
  const [allowDirectWorkRequest, setAllowDirectWorkRequest] = useState(true);
  const [allowDirectWorkOrder, setAllowDirectWorkOrder] = useState(true);
  const [enabledNotifEvents, setEnabledNotifEvents] = useState<WorkflowNotificationEvent[]>([
    'WORK_REQUEST_SUBMITTED',
    'APPROVAL_REQUIRED',
    'APPROVAL_COMPLETED',
    'WORK_ASSIGNED',
    'STATUS_CHANGED',
    'SLA_BREACHED',
    'WORK_COMPLETED',
  ]);
  const [sendInApp, setSendInApp] = useState(true);
  const [sendChannelNotice, setSendChannelNotice] = useState(false);
  const [slaWarningHours, setSlaWarningHours] = useState(4);
  const [saving, setSaving] = useState(false);
  const [portError, setPortError] = useState<string | null>(null);
  const [portSuccess, setPortSuccess] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [importBundle, setImportBundle] = useState<PortableCategoryExportFile | null>(null);
  const [importMode, setImportMode] = useState<'overwrite' | 'create_new'>('overwrite');
  const [importing, setImporting] = useState(false);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const { data: categories = [] } = useQuery({
    queryKey: ['work-categories'],
    queryFn: async () => {
      const snap = await getDocs(collection(db, 'workRequestCategories'));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as WorkRequestCategory);
    },
  });

  const { data: departments = [] } = useQuery({
    queryKey: ['departments'],
    queryFn: async () => {
      const snap = await getDocs(collection(db, 'departments'));
      return snap.docs
        .map((d) => ({ id: d.id, ...d.data() }) as { id: string; name: string; status?: string })
        .filter((d) => d.status === 'Active');
    },
  });

  const { data: teams = [] } = useQuery({
    queryKey: ['teams'],
    queryFn: async () => {
      const snap = await getDocs(collection(db, 'teams'));
      return snap.docs
        .map((d) => ({ id: d.id, ...d.data() }) as { id: string; name: string; status?: string })
        .filter((t) => t.status === 'Active');
    },
  });

  const openCreate = () => {
    setEditingCategory(null);
    setActiveTab(0);
    setName('');
    setCode('');
    setDescription('');
    setColor('#1976d2');
    setDefaultDepartmentId('');
    setDefaultTeamId('');
    setWorkOrderPolicy('AutomaticAfterApproval');
    setDefaultPriority('Medium');
    setAllowedPriorities(['Low', 'Medium', 'High', 'Critical']);
    setNewPriorityInput('');
    setAllowDirectWorkRequest(true);
    setAllowDirectWorkOrder(true);
    setEnabledNotifEvents([
      'WORK_REQUEST_SUBMITTED',
      'APPROVAL_REQUIRED',
      'APPROVAL_COMPLETED',
      'WORK_ASSIGNED',
      'STATUS_CHANGED',
      'SLA_BREACHED',
      'WORK_COMPLETED',
    ]);
    setSendInApp(true);
    setSendChannelNotice(false);
    setSlaWarningHours(4);
    setOpen(true);
  };

  const openEdit = (cat: WorkRequestCategory, initialTab = 0) => {
    setEditingCategory(cat);
    setActiveTab(initialTab);
    setName(cat.name);
    setCode(cat.code ?? '');
    setDescription(cat.description ?? '');
    setColor(cat.color ?? '#1976d2');
    setDefaultDepartmentId(cat.defaultDepartmentId ?? '');
    setDefaultTeamId(cat.defaultTeamId ?? '');
    setWorkOrderPolicy(cat.workOrderPolicy ?? 'AutomaticAfterApproval');
    const initialAllowed =
      cat.allowedPriorities && cat.allowedPriorities.length > 0
        ? cat.allowedPriorities
        : ['Low', 'Medium', 'High', 'Critical'];
    setAllowedPriorities(initialAllowed);
    setDefaultPriority(
      cat.defaultPriority && initialAllowed.includes(cat.defaultPriority)
        ? cat.defaultPriority
        : initialAllowed[0],
    );
    setNewPriorityInput('');
    setAllowDirectWorkRequest(cat.allowDirectWorkRequest ?? true);
    setAllowDirectWorkOrder(
      cat.allowDirectWorkOrder ??
        (cat.workOrderPolicy === 'DirectCreation' ||
          cat.workOrderPolicy === 'Manual' ||
          cat.workOrderPolicy === 'AutomaticAfterApproval'),
    );
    setEnabledNotifEvents(
      cat.notificationConfig?.enabledEvents ?? [
        'WORK_REQUEST_SUBMITTED',
        'APPROVAL_REQUIRED',
        'APPROVAL_COMPLETED',
        'WORK_ASSIGNED',
        'STATUS_CHANGED',
        'SLA_BREACHED',
        'WORK_COMPLETED',
      ],
    );
    setSendInApp(cat.notificationConfig?.sendInApp ?? true);
    setSendChannelNotice(cat.notificationConfig?.sendChannelNotice ?? false);
    setSlaWarningHours(cat.notificationConfig?.slaWarningHoursBefore ?? 4);
    setOpen(true);
  };

  const handleSave = async () => {
    if (!name.trim()) return;
    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        code: code.trim().toUpperCase() || name.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_').slice(0, 16),
        description: description.trim(),
        color,
        defaultDepartmentId,
        defaultTeamId,
        defaultPriority,
        allowedPriorities: allowedPriorities.includes(defaultPriority)
          ? allowedPriorities
          : [...allowedPriorities, defaultPriority],
        workOrderPolicy,
        allowDirectWorkRequest,
        allowDirectWorkOrder,
        notificationConfig: {
          enabledEvents: enabledNotifEvents,
          slaWarningHoursBefore: slaWarningHours,
          sendInApp,
          sendChannelNotice,
        },
      };

      if (editingCategory) {
        await updateDoc(doc(db, 'workRequestCategories', editingCategory.id), payload);
        if (profile) {
          await recordAuditLog({
            actorUid: profile.uid,
            actorName: `${profile.firstName} ${profile.lastName}`,
            action: 'UPDATE',
            module: 'Work Requests',
            feature: 'Categories',
            targetRecordId: editingCategory.id,
            targetDisplayName: name.trim(),
            description: `Updated category "${name.trim()}" configuration`,
            previousValues: {
              name: editingCategory.name,
              workOrderPolicy: editingCategory.workOrderPolicy,
              allowDirectWorkRequest: editingCategory.allowDirectWorkRequest ?? true,
              allowDirectWorkOrder: editingCategory.allowDirectWorkOrder ?? true,
            },
            newValues: {
              name: payload.name,
              workOrderPolicy: payload.workOrderPolicy,
              allowDirectWorkRequest,
              allowDirectWorkOrder,
            },
          });
        }
      } else {
        const ref = doc(collection(db, 'workRequestCategories'));
        const newCat: WorkRequestCategory = {
          id: ref.id,
          ...payload,
          assetIds: [],
          isActive: true,
          subcategories: [],
        };
        await setDoc(ref, newCat);
        setEditingCategory(newCat);
        if (profile) {
          await recordAuditLog({
            actorUid: profile.uid,
            actorName: `${profile.firstName} ${profile.lastName}`,
            action: 'CREATE',
            module: 'Work Requests',
            feature: 'Categories',
            targetRecordId: ref.id,
            targetDisplayName: name.trim(),
            description: `Created category "${name.trim()}" (${payload.code})`,
          });
        }
      }
      await queryClient.invalidateQueries({ queryKey: ['work-categories'] });
      if (editingCategory) setOpen(false);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (cat: WorkRequestCategory) => {
    const nextActive = !cat.isActive;
    await updateDoc(doc(db, 'workRequestCategories', cat.id), {
      isActive: nextActive,
    });
    if (profile) {
      await recordAuditLog({
        actorUid: profile.uid,
        actorName: `${profile.firstName} ${profile.lastName}`,
        action: 'STATUS_CHANGE',
        module: 'Work Requests',
        feature: 'Categories',
        targetRecordId: cat.id,
        targetDisplayName: cat.name,
        description: `${nextActive ? 'Enabled' : 'Disabled'} category "${cat.name}"`,
        previousValues: { isActive: cat.isActive },
        newValues: { isActive: nextActive },
      });
    }
    await queryClient.invalidateQueries({ queryKey: ['work-categories'] });
  };

  const toggleNotifEvent = (key: WorkflowNotificationEvent) => {
    setEnabledNotifEvents((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    );
  };

  const handleExport = async (categoryIds?: string[], fileLabel?: string) => {
    setPortError(null);
    setPortSuccess(null);
    setExporting(true);
    try {
      const bundle = await exportCategoryConfigurations(categoryIds);
      const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const slug = (fileLabel || 'all-categories')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
      a.href = url;
      a.download = `vantera-${slug}-config-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setPortSuccess(`Exported ${bundle.items.length} category configuration(s).`);
    } catch (err: unknown) {
      setPortError(err instanceof Error ? err.message : 'Failed to export configuration.');
    } finally {
      setExporting(false);
    }
  };

  const handleImportFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setPortError(null);
    setPortSuccess(null);
    try {
      const text = await file.text();
      const parsed = parsePortableCategoryFile(text);
      setImportBundle(parsed);
    } catch (err: unknown) {
      setPortError(err instanceof Error ? err.message : 'Invalid configuration file.');
    }
  };

  const handleConfirmImport = async () => {
    if (!importBundle || !profile) return;
    setPortError(null);
    setImporting(true);
    try {
      const res = await importCategoryConfigurations(importBundle, importMode, profile);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['work-categories'] }),
        queryClient.invalidateQueries({ queryKey: ['approval-rules'] }),
        queryClient.invalidateQueries({ queryKey: ['category-statuses'] }),
        queryClient.invalidateQueries({ queryKey: ['category-workflows'] }),
      ]);
      setImportBundle(null);
      setPortSuccess(`Imported ${res.importedCount} configuration(s): ${res.names.join(', ')}.`);
    } catch (err: unknown) {
      setPortError(err instanceof Error ? err.message : 'Failed to import configuration.');
    } finally {
      setImporting(false);
    }
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1.5 }}>
        <Box>
          <Typography variant="h5" fontWeight={700}>
            {workCategoryPlural} &amp; Policies
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Each {workCategorySingular.toLowerCase()} maintains its own statuses, operational workflow, personnel assignments, and approval hierarchy.
          </Typography>
        </Box>
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
          {canExportCategories && (
            <Button
              variant="outlined"
              startIcon={<Download />}
              disabled={exporting || categories.length === 0}
              onClick={() => handleExport()}
            >
              Export All
            </Button>
          )}
          {canManage && (
            <>
              <input
                ref={importInputRef}
                type="file"
                accept=".json,application/json"
                style={{ display: 'none' }}
                onChange={handleImportFileSelect}
              />
              <Button
                variant="outlined"
                startIcon={<Upload />}
                onClick={() => importInputRef.current?.click()}
              >
                Import Config
              </Button>
              <Button variant="contained" startIcon={<Add />} onClick={openCreate}>
                Add {workCategorySingular}
              </Button>
            </>
          )}
        </Box>
      </Box>

      {portError && <Alert severity="error" onClose={() => setPortError(null)}>{portError}</Alert>}
      {portSuccess && <Alert severity="success" onClose={() => setPortSuccess(null)}>{portSuccess}</Alert>}

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'repeat(3, 1fr)' }, gap: 2 }}>
        {categories.map((c) => {
          const dept = departments.find((d) => d.id === c.defaultDepartmentId);
          return (
            <Card
              key={c.id}
              sx={{
                opacity: c.isActive ? 1 : 0.7,
                borderTop: '4px solid',
                borderTopColor: c.color || 'primary.main',
              }}
            >
              <CardContent sx={{ p: 2.5 }}>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1, gap: 1 }}>
                  <Box sx={{ minWidth: 0 }}>
                    <Typography variant="subtitle1" fontWeight={700} noWrap>
                      {c.name}
                    </Typography>
                    {c.code && (
                      <Typography variant="caption" color="text.secondary">
                        Code: {c.code}
                      </Typography>
                    )}
                  </Box>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, flexShrink: 0 }}>
                    <Chip
                      size="small"
                      label={c.isActive ? 'Active' : 'Disabled'}
                      color={c.isActive ? 'success' : 'default'}
                    />
                    {canExportCategories && (
                      <Tooltip title="Export Configuration">
                        <IconButton size="small" disabled={exporting} onClick={() => handleExport([c.id], c.name)}>
                          <Download fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    )}
                    {canManage && (
                      <>
                        <Tooltip title={c.isActive ? 'Disable Category' : 'Enable Category'}>
                          <Switch size="small" checked={c.isActive} onChange={() => handleToggleActive(c)} />
                        </Tooltip>
                        <Tooltip title="Configure Category">
                          <IconButton size="small" onClick={() => openEdit(c, 0)}>
                            <Edit fontSize="small" />
                          </IconButton>
                        </Tooltip>
                      </>
                    )}
                  </Box>
                </Box>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                  {c.description || 'No description'}
                </Typography>
                <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, mb: 1.5 }}>
                  {dept && <Chip size="small" label={`Dept: ${dept.name}`} variant="outlined" />}
                  <Chip
                    size="small"
                    label={`Priority: ${c.defaultPriority ?? 'Medium'}`}
                    color={
                      c.defaultPriority === 'Critical' || c.defaultPriority === 'High'
                        ? 'warning'
                        : 'default'
                    }
                    variant="outlined"
                  />
                  {c.activeWorkflowVersionNumber && (
                    <Chip
                      size="small"
                      color="primary"
                      variant="outlined"
                      label={`Workflow v${c.activeWorkflowVersionNumber}`}
                    />
                  )}
                  {c.activeApprovalVersionNumber && (
                    <Chip
                      size="small"
                      color="secondary"
                      variant="outlined"
                      label={`Approval v${c.activeApprovalVersionNumber}`}
                    />
                  )}
                  <Chip
                    size="small"
                    icon={
                      <Box
                        component="span"
                        sx={{
                          width: 8,
                          height: 8,
                          borderRadius: '50%',
                          bgcolor: (c.allowDirectWorkRequest ?? true) ? 'success.contrastText' : 'error.main',
                          ml: 0.75,
                        }}
                      />
                    }
                    label={`Direct Request: ${(c.allowDirectWorkRequest ?? true) ? 'Enabled' : 'Disabled'}`}
                    color={(c.allowDirectWorkRequest ?? true) ? 'success' : 'error'}
                    variant={(c.allowDirectWorkRequest ?? true) ? 'filled' : 'outlined'}
                  />
                  <Chip
                    size="small"
                    icon={
                      <Box
                        component="span"
                        sx={{
                          width: 8,
                          height: 8,
                          borderRadius: '50%',
                          bgcolor: (c.allowDirectWorkOrder ?? true) ? 'success.contrastText' : 'error.main',
                          ml: 0.75,
                        }}
                      />
                    }
                    label={`Direct Work Order: ${(c.allowDirectWorkOrder ?? true) ? 'Enabled' : 'Disabled'}`}
                    color={(c.allowDirectWorkOrder ?? true) ? 'success' : 'error'}
                    variant={(c.allowDirectWorkOrder ?? true) ? 'filled' : 'outlined'}
                  />
                </Box>
                {canManage && (
                  <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
                    <Button size="small" variant="outlined" startIcon={<Settings />} onClick={() => openEdit(c, 1)}>
                      Statuses
                    </Button>
                    <Button
                      size="small"
                      variant="outlined"
                      startIcon={<AccountTree />}
                      onClick={() => navigate(`/workflow/designer?categoryId=${c.id}`)}
                    >
                      Workflow
                    </Button>
                    <Button
                      size="small"
                      variant="outlined"
                      startIcon={<Policy />}
                      onClick={() => navigate(`/workflow/approvals?categoryId=${c.id}`)}
                    >
                      Approvals
                    </Button>
                  </Box>
                )}
              </CardContent>
            </Card>
          );
        })}
      </Box>

      <Dialog open={open} onClose={() => !saving && setOpen(false)} maxWidth="md" fullWidth>
        <DialogTitle>
          {editingCategory ? `Configure ${workCategorySingular}: ${editingCategory.name}` : `New ${workCategorySingular}`}
        </DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: '8px !important' }}>
          <Tabs
            value={activeTab}
            onChange={(_, v) => setActiveTab(v)}
            variant="scrollable"
            scrollButtons="auto"
            sx={{ borderBottom: 1, borderColor: 'divider' }}
          >
            <Tab label="A. General Info" />
            <Tab label="B. Work Statuses" disabled={!editingCategory} />
            <Tab label="C. Workflow" disabled={!editingCategory} />
            <Tab label="D. Approvals & Notifications" />
          </Tabs>

          {!editingCategory && (
            <Alert severity="info">
              Save General Information first to unlock Category Statuses and Workflow Builder.
            </Alert>
          )}

          {activeTab === 0 && (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '2fr 1fr 1fr' }, gap: 1.5 }}>
                <TextField
                  size="small"
                  label={`${workCategorySingular} Name`}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
                <TextField
                  size="small"
                  label="Category Code"
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  placeholder="e.g. IT_SUP"
                />
                <TextField
                  select
                  size="small"
                  label="Category Color"
                  value={color}
                  onChange={(e) => setColor(e.target.value)}
                >
                  {CATEGORY_COLORS.map((hex) => (
                    <MenuItem key={hex} value={hex}>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                        <Box sx={{ width: 14, height: 14, borderRadius: '50%', bgcolor: hex }} />
                        {hex}
                      </Box>
                    </MenuItem>
                  ))}
                </TextField>
              </Box>
              <TextField
                size="small"
                label="Description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                multiline
                rows={2}
              />
              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1.5 }}>
                <TextField
                  select
                  size="small"
                  label="Department Ownership"
                  value={defaultDepartmentId}
                  onChange={(e) => setDefaultDepartmentId(e.target.value)}
                >
                  <MenuItem value="">None</MenuItem>
                  {departments.map((d) => (
                    <MenuItem key={d.id} value={d.id}>
                      {d.name}
                    </MenuItem>
                  ))}
                </TextField>
                <TextField
                  select
                  size="small"
                  label="Default Responsible Team"
                  value={defaultTeamId}
                  onChange={(e) => setDefaultTeamId(e.target.value)}
                >
                  <MenuItem value="">None</MenuItem>
                  {teams.map((t) => (
                    <MenuItem key={t.id} value={t.id}>
                      {t.name}
                    </MenuItem>
                  ))}
                </TextField>
              </Box>
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, p: 2, borderRadius: 1.5, border: '1px solid', borderColor: 'divider' }}>
                <Box>
                  <Typography variant="subtitle2" fontWeight={700}>
                    Prioritization Configuration (Sequential Order)
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    Add priorities, drag or use arrows to set their sequence, and choose the default priority.
                  </Typography>
                </Box>
                <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
                  <TextField
                    size="small"
                    label="Add Priority"
                    placeholder="e.g. Rush, VIP, P1 - Urgent"
                    value={newPriorityInput}
                    onChange={(e) => setNewPriorityInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        const trimmed = newPriorityInput.trim();
                        if (trimmed && !allowedPriorities.some((p) => p.toLowerCase() === trimmed.toLowerCase())) {
                          const next = [...allowedPriorities, trimmed];
                          setAllowedPriorities(next);
                          if (!defaultPriority) setDefaultPriority(trimmed);
                          setNewPriorityInput('');
                        }
                      }
                    }}
                    sx={{ flex: 1, minWidth: 220 }}
                  />
                  <Button
                    size="small"
                    variant="contained"
                    startIcon={<Add />}
                    disabled={!newPriorityInput.trim()}
                    onClick={() => {
                      const trimmed = newPriorityInput.trim();
                      if (trimmed && !allowedPriorities.some((p) => p.toLowerCase() === trimmed.toLowerCase())) {
                        const next = [...allowedPriorities, trimmed];
                        setAllowedPriorities(next);
                        if (!defaultPriority) setDefaultPriority(trimmed);
                        setNewPriorityInput('');
                      }
                    }}
                  >
                    Add
                  </Button>
                </Box>
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
                  {allowedPriorities.map((lvl, idx) => {
                    const isDefault = lvl === defaultPriority;
                    const movePriority = (dir: -1 | 1) => {
                      const target = idx + dir;
                      if (target < 0 || target >= allowedPriorities.length) return;
                      const next = [...allowedPriorities];
                      const [moved] = next.splice(idx, 1);
                      next.splice(target, 0, moved);
                      setAllowedPriorities(next);
                    };
                    return (
                      <Box
                        key={lvl}
                        draggable
                        onDragStart={() => setDragPriorityIdx(idx)}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={() => {
                          if (dragPriorityIdx === null || dragPriorityIdx === idx) return;
                          const next = [...allowedPriorities];
                          const [moved] = next.splice(dragPriorityIdx, 1);
                          next.splice(idx, 0, moved);
                          setAllowedPriorities(next);
                          setDragPriorityIdx(null);
                        }}
                        sx={{
                          px: 1.25,
                          py: 0.75,
                          borderRadius: 1,
                          border: '1px solid',
                          borderColor: isDefault ? 'primary.main' : 'divider',
                          bgcolor: isDefault ? 'action.selected' : 'background.paper',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 1,
                        }}
                      >
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0 }}>
                          <DragIndicator fontSize="small" color="action" sx={{ cursor: 'grab' }} />
                          <Chip size="small" label={`#${idx + 1}`} variant="outlined" />
                          <Typography variant="body2" fontWeight={isDefault ? 700 : 500} noWrap>
                            {lvl}
                          </Typography>
                          {isDefault && <Chip size="small" label="Default" color="primary" />}
                        </Box>
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.25, flexShrink: 0 }}>
                          <Tooltip title="Set as Default Priority">
                            <Radio
                              size="small"
                              checked={isDefault}
                              onChange={() => setDefaultPriority(lvl)}
                            />
                          </Tooltip>
                          <Tooltip title="Move Up">
                            <span>
                              <IconButton size="small" disabled={idx === 0} onClick={() => movePriority(-1)}>
                                <ArrowUpward fontSize="small" />
                              </IconButton>
                            </span>
                          </Tooltip>
                          <Tooltip title="Move Down">
                            <span>
                              <IconButton
                                size="small"
                                disabled={idx === allowedPriorities.length - 1}
                                onClick={() => movePriority(1)}
                              >
                                <ArrowDownward fontSize="small" />
                              </IconButton>
                            </span>
                          </Tooltip>
                          <Tooltip title="Remove Priority">
                            <span>
                              <IconButton
                                size="small"
                                color="error"
                                disabled={allowedPriorities.length <= 1}
                                onClick={() => {
                                  const next = allowedPriorities.filter((p) => p !== lvl);
                                  setAllowedPriorities(next);
                                  if (isDefault) setDefaultPriority(next[0] ?? 'Medium');
                                }}
                              >
                                <DeleteOutline fontSize="small" />
                              </IconButton>
                            </span>
                          </Tooltip>
                        </Box>
                      </Box>
                    );
                  })}
                </Box>
              </Box>
              <TextField
                select
                size="small"
                label="Work Order Creation Policy"
                value={workOrderPolicy}
                onChange={(e) => setWorkOrderPolicy(e.target.value as WorkRequestCategory['workOrderPolicy'])}
              >
                <MenuItem value="Manual">Manual Work Order Creation</MenuItem>
                <MenuItem value="AutomaticAfterApproval">Automatic Work Order Creation After Approval</MenuItem>
                <MenuItem value="DirectCreation">Direct Work Order Creation (When Approval Not Required)</MenuItem>
              </TextField>
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 2 }}>
                <FormControlLabel
                  control={
                    <Switch
                      checked={allowDirectWorkRequest}
                      onChange={(e) => setAllowDirectWorkRequest(e.target.checked)}
                    />
                  }
                  label="Enable Direct Work Request Creation"
                />
                <FormControlLabel
                  control={
                    <Switch
                      checked={allowDirectWorkOrder}
                      onChange={(e) => setAllowDirectWorkOrder(e.target.checked)}
                    />
                  }
                  label="Enable Direct Work Order Creation"
                />
              </Box>
            </Box>
          )}

          {activeTab === 1 && editingCategory && (
            <CategoryStatusesPanel
              categoryId={editingCategory.id}
              categoryName={editingCategory.name}
              canManage={canManage}
            />
          )}

          {activeTab === 2 && editingCategory && (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <SimpleWorkflowBuilder
                categoryId={editingCategory.id}
                categoryName={editingCategory.name}
                canManage={canManage}
              />
              <Divider />
              <Box sx={{ display: 'flex', justifyContent: 'flex-end' }}>
                <Button
                  size="small"
                  variant="text"
                  startIcon={<AccountTree />}
                  onClick={() => {
                    setOpen(false);
                    navigate(`/workflow/designer?categoryId=${editingCategory.id}`);
                  }}
                >
                  Open Advanced Workflow Designer
                </Button>
              </Box>
            </Box>
          )}

          {activeTab === 3 && (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              {editingCategory && (
                <CategoryApprovalInlinePanel
                  categoryId={editingCategory.id}
                  categoryName={editingCategory.name}
                  canManage={canManage}
                />
              )}
              {editingCategory && (
                <Box sx={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <Button
                    size="small"
                    variant="text"
                    startIcon={<Policy />}
                    onClick={() => {
                      setOpen(false);
                      navigate(`/workflow/approvals?categoryId=${editingCategory.id}`);
                    }}
                  >
                    Open Advanced Conditional Approval Rules
                  </Button>
                </Box>
              )}
              <Divider />
              <Typography variant="subtitle2" fontWeight={700}>
                Notifications &amp; Escalations
              </Typography>
              <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', alignItems: 'center' }}>
                <FormControlLabel
                  control={<Switch checked={sendInApp} onChange={(e) => setSendInApp(e.target.checked)} />}
                  label="In-App Notifications"
                />
                <FormControlLabel
                  control={<Switch checked={sendChannelNotice} onChange={(e) => setSendChannelNotice(e.target.checked)} />}
                  label="Post Notice to Communication Channel"
                />
                <TextField
                  size="small"
                  type="number"
                  label="SLA Warning (Hours Before)"
                  value={slaWarningHours}
                  onChange={(e) => setSlaWarningHours(Math.max(1, Number(e.target.value) || 1))}
                  sx={{ width: 200 }}
                />
              </Box>
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
                {NOTIFICATION_EVENTS.map((ev) => {
                  const active = enabledNotifEvents.includes(ev.key);
                  return (
                    <Chip
                      key={ev.key}
                      label={ev.label}
                      color={active ? 'primary' : 'default'}
                      variant={active ? 'filled' : 'outlined'}
                      onClick={() => toggleNotifEvent(ev.key)}
                      sx={{ cursor: 'pointer' }}
                    />
                  );
                })}
              </Box>
            </Box>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)} disabled={saving}>
            Close
          </Button>
          {(activeTab === 0 || activeTab === 3) && (
            <Button variant="contained" onClick={handleSave} disabled={saving || !name.trim()}>
              {saving ? 'Saving...' : editingCategory ? 'Save Configuration' : 'Create & Continue'}
            </Button>
          )}
        </DialogActions>
      </Dialog>

      <Dialog open={Boolean(importBundle)} onClose={() => !importing && setImportBundle(null)} maxWidth="sm" fullWidth>
        <DialogTitle>Import {workCategorySingular} Configuration</DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: '12px !important' }}>
          <Alert severity="info">
            Ready to import <strong>{importBundle?.items.length ?? 0}</strong> configuration(s). Departments, Teams, and Approvers are matched by ID or name/email in this instance.
          </Alert>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, maxHeight: 220, overflowY: 'auto' }}>
            {(importBundle?.items ?? []).map((item, idx) => (
              <Box key={idx} sx={{ p: 1.25, borderRadius: 1.5, border: '1px solid', borderColor: 'divider' }}>
                <Typography variant="subtitle2" fontWeight={700}>
                  {item.category.name} {item.category.code ? `(${item.category.code})` : ''}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {item.statuses.length} Status(es) • {item.workflowVersions.length} Workflow Version(s) • {item.approvalRules.length} Approval Policy(ies)
                </Typography>
              </Box>
            ))}
          </Box>
          <TextField
            select
            size="small"
            label="If matching category exists"
            value={importMode}
            onChange={(e) => setImportMode(e.target.value as 'overwrite' | 'create_new')}
          >
            <MenuItem value="overwrite">Overwrite existing category statuses, workflow &amp; approval rules</MenuItem>
            <MenuItem value="create_new">Create as a new imported category</MenuItem>
          </TextField>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setImportBundle(null)} disabled={importing}>
            Cancel
          </Button>
          <Button variant="contained" onClick={handleConfirmImport} disabled={importing}>
            {importing ? 'Importing...' : 'Confirm Import'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};
