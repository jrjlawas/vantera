import React, { useEffect, useState } from 'react';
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
  Switch,
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { Add, Archive, DeleteOutline, Save } from '@mui/icons-material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { collection, doc, getDoc, getDocs, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { useSearchParams } from 'react-router-dom';
import { db } from '@/services/firebase/config';
import { recordAuditLog } from '@/services/operations/auditService';
import {
  AssetFieldConfig,
  DynamicFieldDefinition,
  DynamicFieldType,
  DynamicFormVersion,
  FieldLifecycleStatus,
  SensitivityLevel,
  ServiceCounterFieldConfig,
  WorkOrderStatusCategory,
  WorkOrderStatusOption,
} from '@/types/dynamicFields';
import { useAuthStore } from '@/stores/authStore';

const FIELD_TYPES: DynamicFieldType[] = [
  'short_text',
  'long_text',
  'number',
  'decimal',
  'currency',
  'dropdown',
  'multi_select',
  'radio',
  'checkbox',
  'toggle',
  'date',
  'time',
  'datetime',
  'email',
  'phone',
  'url',
  'file_upload',
  'image_upload',
  'reference',
  'calculated',
];

const DEFAULT_WO_STATUSES: WorkOrderStatusOption[] = [
  { id: 'open', label: 'Open', category: 'Pending', isActive: true },
  { id: 'assigned', label: 'Assigned', category: 'Pending', isActive: true },
  { id: 'scheduled', label: 'Scheduled', category: 'Pending', isActive: true },
  { id: 'pending_parts', label: 'Pending Parts/Materials', category: 'Pending', isActive: true },
  { id: 'in_progress', label: 'In Progress', category: 'In Progress', isActive: true },
  { id: 'on_hold', label: 'On Hold', category: 'In Progress', isActive: true },
  { id: 'pending_verification', label: 'Pending Verification', category: 'In Progress', isActive: true },
  { id: 'reopened', label: 'Reopened', category: 'In Progress', isActive: true },
  { id: 'completed', label: 'Completed', category: 'Completed', isActive: true },
  { id: 'closed', label: 'Closed', category: 'Closed', isActive: true },
];

const DEFAULT_SC_FIELDS: ServiceCounterFieldConfig = {
  showCustomerType: true,
  showCustomerName: true,
  showCompanyName: true,
  showContactNumber: true,
  showEmailAddress: true,
  showCustomerReference: false,
  showPickupDate: true,
  showRequestDescription: true,
  showServiceCategory: true,
  showServiceAsset: true,
  showServiceSummary: true,
  showServiceDetails: true,
  allowMultipleServiceItems: true,
  showItemQuantity: true,
  showItemPriority: true,
  showItemFileLink: true,
  showItemFee: true,
  showDiscount: true,
  showTotalDue: true,
  showPaymentMethod: true,
  allowOnlinePayment: true,
};

const DEFAULT_ASSET_FIELDS: AssetFieldConfig = {
  showCategory: true,
  showStatus: true,
  showLocation: true,
  showSerialNumber: true,
  showManufacturer: true,
  showModel: true,
  showNotes: true,
  showAssetTagColumn: true,
  showNameColumn: true,
  showCategoryColumn: true,
  showLocationColumn: true,
  showSerialNumberColumn: true,
  showManufacturerColumn: false,
  showModelColumn: false,
  showStatusColumn: true,
};

export const DynamicFieldsAdminPage: React.FC = () => {
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const { profile, hasPermission } = useAuthStore();
  const isSuperAdmin = profile?.roleId === 'super_admin';
  const canManageForms =
    hasPermission('workflow_management', 'configure_fields', 'Manage') ||
    hasPermission('workflow_management', 'configure_fields', 'Edit') ||
    hasPermission('workflow_management', 'dynamic_fields', 'Manage') ||
    isSuperAdmin;

  const initialTab =
    (searchParams.get('tab') as 'visibility' | 'work_orders' | 'service_counter' | 'assets' | 'library') ||
    'visibility';
  const [tab, setTab] = useState<'visibility' | 'work_orders' | 'service_counter' | 'assets' | 'library'>(initialTab);
  const [open, setOpen] = useState(false);
  const [visFeedback, setVisFeedback] = useState<string | null>(null);
  const [savingVis, setSavingVis] = useState(false);
  const [woFeedback, setWoFeedback] = useState<string | null>(null);
  const [savingWo, setSavingWo] = useState(false);
  const [scFeedback, setScFeedback] = useState<string | null>(null);
  const [savingSc, setSavingSc] = useState(false);
  const [scFields, setScFields] = useState<ServiceCounterFieldConfig>(DEFAULT_SC_FIELDS);
  const [assetFeedback, setAssetFeedback] = useState<string | null>(null);
  const [savingAssets, setSavingAssets] = useState(false);
  const [assetFields, setAssetFields] = useState<AssetFieldConfig>(DEFAULT_ASSET_FIELDS);

  const [newStatusLabel, setNewStatusLabel] = useState('');
  const [newStatusCategory, setNewStatusCategory] = useState<WorkOrderStatusCategory>('Pending');

  const [woConfig, setWoConfig] = useState<{
    executionFields: {
      showProgressSlider: boolean;
      showLaborCost: boolean;
      showMaterialsCost: boolean;
      showExpensesCost: boolean;
      showCompletionNotes: boolean;
    };
    workOrderStatuses: WorkOrderStatusOption[];
    hiddenFieldIds: string[];
  }>({
    executionFields: {
      showProgressSlider: true,
      showLaborCost: true,
      showMaterialsCost: true,
      showExpensesCost: true,
      showCompletionNotes: true,
    },
    workOrderStatuses: DEFAULT_WO_STATUSES,
    hiddenFieldIds: [],
  });

  const [wrConfig, setWrConfig] = useState<{
    showEstimatedCost: boolean;
    showLocationSection: boolean;
    visibleLocationFields: ('building' | 'floor' | 'room' | 'notes')[];
    hiddenFieldIds: string[];
  }>({
    showEstimatedCost: true,
    showLocationSection: true,
    visibleLocationFields: ['building', 'floor', 'room', 'notes'],
    hiddenFieldIds: [],
  });

  const { data: savedScForm } = useQuery({
    queryKey: ['service-counter-form-config'],
    queryFn: async () => {
      const snap = await getDoc(doc(db, 'dynamicFormVersions', 'service_counter_default'));
      return snap.exists() ? (snap.data() as DynamicFormVersion) : null;
    },
  });

  useEffect(() => {
    if (savedScForm?.serviceCounterFields) {
      setScFields({ ...DEFAULT_SC_FIELDS, ...savedScForm.serviceCounterFields });
    }
  }, [savedScForm]);

  const handleSaveScConfig = async () => {
    if (!profile) return;
    setSavingSc(true);
    setScFeedback(null);
    try {
      await setDoc(
        doc(db, 'dynamicFormVersions', 'service_counter_default'),
        {
          id: 'service_counter_default',
          targetModule: 'service_counter',
          versionNumber: (savedScForm?.versionNumber ?? 0) + 1,
          status: 'Published',
          showLocationSection: false,
          visibleLocationFields: [],
          serviceCounterFields: scFields,
          sections: [],
          publishedAt: serverTimestamp(),
          createdAt: savedScForm?.createdAt ?? serverTimestamp(),
          createdBy: profile.uid,
        },
        { merge: true },
      );
      await recordAuditLog({
        actorUid: profile.uid,
        actorName: `${profile.firstName} ${profile.lastName}`,
        action: 'UPDATE',
        module: 'Workflow Management',
        feature: 'Service Counter Configuration',
        targetRecordId: 'service_counter_default',
        targetDisplayName: 'Service Counter Fields',
        description: 'Updated Service Counter field visibility configuration',
      });
      await queryClient.invalidateQueries({ queryKey: ['service-counter-form-config'] });
      setScFeedback('Service Counter field configuration saved.');
    } finally {
      setSavingSc(false);
    }
  };

  const { data: savedAssetForm } = useQuery({
    queryKey: ['asset-form-config'],
    queryFn: async () => {
      const snap = await getDoc(doc(db, 'dynamicFormVersions', 'assets_default'));
      return snap.exists() ? (snap.data() as DynamicFormVersion) : null;
    },
  });

  useEffect(() => {
    if (savedAssetForm?.assetFields) {
      setAssetFields({ ...DEFAULT_ASSET_FIELDS, ...savedAssetForm.assetFields });
    }
  }, [savedAssetForm]);

  const handleSaveAssetConfig = async () => {
    if (!profile) return;
    setSavingAssets(true);
    setAssetFeedback(null);
    try {
      await setDoc(
        doc(db, 'dynamicFormVersions', 'assets_default'),
        {
          id: 'assets_default',
          targetModule: 'assets',
          versionNumber: (savedAssetForm?.versionNumber ?? 0) + 1,
          status: 'Published',
          showLocationSection: false,
          visibleLocationFields: [],
          assetFields,
          sections: [],
          publishedAt: serverTimestamp(),
          createdAt: savedAssetForm?.createdAt ?? serverTimestamp(),
          createdBy: profile.uid,
        },
        { merge: true },
      );
      await recordAuditLog({
        actorUid: profile.uid,
        actorName: `${profile.firstName} ${profile.lastName}`,
        action: 'UPDATE',
        module: 'Workflow Management',
        feature: 'Asset Registry Configuration',
        targetRecordId: 'assets_default',
        targetDisplayName: 'Asset Registry Fields',
        description: 'Updated Asset Registry field visibility configuration',
      });
      await queryClient.invalidateQueries({ queryKey: ['asset-form-config'] });
      setAssetFeedback('Asset Registry field configuration saved.');
    } finally {
      setSavingAssets(false);
    }
  };

  const { data: savedWoForm } = useQuery({
    queryKey: ['work-order-form-config'],
    queryFn: async () => {
      const snap = await getDoc(doc(db, 'dynamicFormVersions', 'work_orders_default'));
      return snap.exists() ? (snap.data() as DynamicFormVersion) : null;
    },
  });

  useEffect(() => {
    if (savedWoForm) {
      setWoConfig({
        executionFields: savedWoForm.executionFields ?? {
          showProgressSlider: true,
          showLaborCost: true,
          showMaterialsCost: true,
          showExpensesCost: true,
          showCompletionNotes: true,
        },
        workOrderStatuses:
          savedWoForm.workOrderStatuses && savedWoForm.workOrderStatuses.length > 0
            ? savedWoForm.workOrderStatuses
            : DEFAULT_WO_STATUSES,
        hiddenFieldIds: savedWoForm.hiddenFieldIds ?? [],
      });
    }
  }, [savedWoForm]);

  const handleSaveWoConfig = async () => {
    if (!profile) return;
    setSavingWo(true);
    setWoFeedback(null);
    try {
      await setDoc(
        doc(db, 'dynamicFormVersions', 'work_orders_default'),
        {
          id: 'work_orders_default',
          targetModule: 'work_orders',
          versionNumber: (savedWoForm?.versionNumber ?? 0) + 1,
          status: 'Published',
          showLocationSection: true,
          visibleLocationFields: ['building', 'floor', 'room', 'notes'],
          executionFields: woConfig.executionFields,
          workOrderStatuses: woConfig.workOrderStatuses,
          hiddenFieldIds: woConfig.hiddenFieldIds,
          sections: [],
          publishedAt: serverTimestamp(),
          createdAt: savedWoForm?.createdAt ?? serverTimestamp(),
          createdBy: profile.uid,
        },
        { merge: true },
      );
      await recordAuditLog({
        actorUid: profile.uid,
        actorName: `${profile.firstName} ${profile.lastName}`,
        action: 'UPDATE',
        module: 'Workflow Management',
        feature: 'Work Order Configuration',
        targetRecordId: 'work_orders_default',
        targetDisplayName: 'Work Order Fields & Statuses',
        description: 'Updated Work Order execution fields and status categories',
      });
      await queryClient.invalidateQueries({ queryKey: ['work-order-form-config'] });
      setWoFeedback('Work Order field & status configuration saved.');
    } finally {
      setSavingWo(false);
    }
  };

  const handleAddWoStatus = () => {
    if (!newStatusLabel.trim()) return;
    const id = newStatusLabel.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_');
    if (woConfig.workOrderStatuses.some((s) => s.id === id)) return;
    setWoConfig((prev) => ({
      ...prev,
      workOrderStatuses: [
        ...prev.workOrderStatuses,
        { id, label: newStatusLabel.trim(), category: newStatusCategory, isActive: true },
      ],
    }));
    setNewStatusLabel('');
  };

  const { data: savedWrForm } = useQuery({
    queryKey: ['work-request-form-config'],
    queryFn: async () => {
      const snap = await getDoc(doc(db, 'dynamicFormVersions', 'work_requests_default'));
      return snap.exists() ? (snap.data() as DynamicFormVersion) : null;
    },
  });

  useEffect(() => {
    if (savedWrForm) {
      setWrConfig({
        showEstimatedCost: savedWrForm.showEstimatedCost ?? true,
        showLocationSection: savedWrForm.showLocationSection ?? true,
        visibleLocationFields: savedWrForm.visibleLocationFields ?? ['building', 'floor', 'room', 'notes'],
        hiddenFieldIds: savedWrForm.hiddenFieldIds ?? [],
      });
    }
  }, [savedWrForm]);

  const toggleLocField = (field: 'building' | 'floor' | 'room' | 'notes') => {
    setWrConfig((prev) => {
      const exists = prev.visibleLocationFields.includes(field);
      return {
        ...prev,
        visibleLocationFields: exists
          ? prev.visibleLocationFields.filter((f) => f !== field)
          : [...prev.visibleLocationFields, field],
      };
    });
  };

  const toggleDynamicFieldVisibility = (fieldId: string) => {
    setWrConfig((prev) => {
      const isHidden = prev.hiddenFieldIds.includes(fieldId);
      return {
        ...prev,
        hiddenFieldIds: isHidden
          ? prev.hiddenFieldIds.filter((id) => id !== fieldId)
          : [...prev.hiddenFieldIds, fieldId],
      };
    });
  };

  const handleSaveVisibility = async () => {
    if (!profile) return;
    setSavingVis(true);
    setVisFeedback(null);
    try {
      await setDoc(
        doc(db, 'dynamicFormVersions', 'work_requests_default'),
        {
          id: 'work_requests_default',
          targetModule: 'work_requests',
          versionNumber: (savedWrForm?.versionNumber ?? 0) + 1,
          status: 'Published',
          showEstimatedCost: wrConfig.showEstimatedCost,
          showLocationSection: wrConfig.showLocationSection,
          visibleLocationFields: wrConfig.visibleLocationFields,
          hiddenFieldIds: wrConfig.hiddenFieldIds,
          sections: [],
          publishedAt: serverTimestamp(),
          createdAt: savedWrForm?.createdAt ?? serverTimestamp(),
          createdBy: profile.uid,
        },
        { merge: true },
      );
      await recordAuditLog({
        actorUid: profile.uid,
        actorName: `${profile.firstName} ${profile.lastName}`,
        action: 'UPDATE',
        module: 'Workflow Management',
        feature: 'Dynamic Fields',
        targetRecordId: 'work_requests_default',
        targetDisplayName: 'Work Request Field Visibility',
        description: 'Updated Work Request form field visibility configuration',
      });
      await queryClient.invalidateQueries({ queryKey: ['work-request-form-config'] });
      setVisFeedback('Work Request field visibility saved and published.');
    } finally {
      setSavingVis(false);
    }
  };
  const [form, setForm] = useState({
    fieldKey: '',
    label: '',
    description: '',
    fieldType: 'short_text' as DynamicFieldType,
    required: false,
    isGlobal: true,
    reportable: true,
    filterable: true,
    sensitivity: 'INTERNAL' as SensitivityLevel,
    refSourceModule: 'assets' as 'departments' | 'users' | 'teams' | 'assets' | 'locations',
    calcOperation: 'ADD' as 'ADD' | 'SUBTRACT' | 'MULTIPLY' | 'DIVIDE' | 'SUM' | 'AVERAGE',
    calcSourceKeys: '',
  });

  const { data: fields = [] } = useQuery({
    queryKey: ['dynamic-fields'],
    queryFn: async () => {
      const snap = await getDocs(collection(db, 'dynamicFieldDefinitions'));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as DynamicFieldDefinition);
    },
  });

  const handleCreate = async () => {
    if (!form.fieldKey.trim() || !form.label.trim()) return;
    const ref = doc(collection(db, 'dynamicFieldDefinitions'));
    const payload: Record<string, unknown> = {
      id: ref.id,
      fieldKey: form.fieldKey.trim().replace(/\s+/g, '_'),
      label: form.label.trim(),
      description: form.description.trim(),
      fieldType: form.fieldType,
      required: form.required,
      isGlobal: form.isGlobal,
      currentVersion: 1,
      status: 'ACTIVE',
      reportingPolicy: {
        reportable: form.reportable,
        filterable: form.filterable,
        groupable: true,
        exportable: form.sensitivity !== 'RESTRICTED',
        sensitivity: form.sensitivity,
      },
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      createdBy: profile?.uid ?? 'system',
    };

    if (form.fieldType === 'reference') {
      payload.referenceConfig = {
        sourceModule: form.refSourceModule,
        displayField: 'name',
        searchableFields: ['name'],
        multiSelect: false,
        activeOnly: true,
      };
    }

    if (form.fieldType === 'calculated') {
      payload.calculatedConfig = {
        operation: form.calcOperation,
        sourceFieldKeys: form.calcSourceKeys.split(',').map((s) => s.trim()).filter(Boolean),
        outputType: 'decimal',
        decimalPrecision: 2,
        rounding: 'HALF_UP',
        recalculationPolicy: 'REAL_TIME',
      };
    }

    await setDoc(ref, payload);
    await queryClient.invalidateQueries({ queryKey: ['dynamic-fields'] });
    setOpen(false);
  };

  const updateLifecycle = async (id: string, status: FieldLifecycleStatus) => {
    await updateDoc(doc(db, 'dynamicFieldDefinitions', id), {
      status,
      updatedAt: serverTimestamp(),
    });
    await queryClient.invalidateQueries({ queryKey: ['dynamic-fields'] });
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <Box>
          <Typography variant="h5" fontWeight={700}>
            Dynamic Field Library &amp; Governance
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Library-only central field definitions, locked properties, reference fields, calculated formulas, and lifecycle control.
          </Typography>
        </Box>
        {isSuperAdmin && tab === 'library' && (
          <Button variant="contained" startIcon={<Add />} onClick={() => setOpen(true)}>
            Create Library Field
          </Button>
        )}
      </Box>

      <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" scrollButtons="auto" sx={{ borderBottom: 1, borderColor: 'divider' }}>
        <Tab label="Work Request Field Visibility" value="visibility" />
        <Tab label="Service Counter Fields" value="service_counter" />
        <Tab label="Work Order Config & Statuses" value="work_orders" />
        <Tab label="Asset Registry Fields" value="assets" />
        <Tab label="Central Field Library" value="library" />
      </Tabs>

      {tab === 'assets' && (
        <Card>
          <CardContent sx={{ p: 3, display: 'flex', flexDirection: 'column', gap: 2.5 }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1 }}>
              <Box>
                <Typography variant="h6" fontWeight={700}>
                  Asset Registry Field Configuration
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  Enable or disable fields shown when adding, editing, or viewing Assets in the Asset Registry.
                </Typography>
              </Box>
              {canManageForms && (
                <Button variant="contained" startIcon={<Save />} onClick={handleSaveAssetConfig} disabled={savingAssets}>
                  {savingAssets ? 'Saving...' : 'Save Asset Config'}
                </Button>
              )}
            </Box>

            {assetFeedback && <Alert severity="success">{assetFeedback}</Alert>}

            <Divider />

            <Typography variant="subtitle2" fontWeight={700}>
              Configurable Asset Fields (Add &amp; Edit)
            </Typography>
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1.5 }}>
              <FormControlLabel
                control={
                  <Switch
                    checked={assetFields.showCategory}
                    disabled={!canManageForms}
                    onChange={(e) => setAssetFields({ ...assetFields, showCategory: e.target.checked })}
                  />
                }
                label="Work / Service Category"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={assetFields.showStatus}
                    disabled={!canManageForms}
                    onChange={(e) => setAssetFields({ ...assetFields, showStatus: e.target.checked })}
                  />
                }
                label="Asset Status"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={assetFields.showLocation}
                    disabled={!canManageForms}
                    onChange={(e) => setAssetFields({ ...assetFields, showLocation: e.target.checked })}
                  />
                }
                label="Location"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={assetFields.showSerialNumber}
                    disabled={!canManageForms}
                    onChange={(e) => setAssetFields({ ...assetFields, showSerialNumber: e.target.checked })}
                  />
                }
                label="Serial Number"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={assetFields.showManufacturer}
                    disabled={!canManageForms}
                    onChange={(e) => setAssetFields({ ...assetFields, showManufacturer: e.target.checked })}
                  />
                }
                label="Manufacturer"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={assetFields.showModel}
                    disabled={!canManageForms}
                    onChange={(e) => setAssetFields({ ...assetFields, showModel: e.target.checked })}
                  />
                }
                label="Model"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={assetFields.showNotes}
                    disabled={!canManageForms}
                    onChange={(e) => setAssetFields({ ...assetFields, showNotes: e.target.checked })}
                  />
                }
                label="Notes"
              />
            </Box>

            <Divider />

            <Typography variant="subtitle2" fontWeight={700}>
              Asset Registry Table Columns
            </Typography>
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1.5 }}>
              <FormControlLabel
                control={
                  <Switch
                    checked={assetFields.showAssetTagColumn ?? true}
                    disabled={!canManageForms}
                    onChange={(e) => setAssetFields({ ...assetFields, showAssetTagColumn: e.target.checked })}
                  />
                }
                label="Column: Asset Tag"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={assetFields.showNameColumn ?? true}
                    disabled={!canManageForms}
                    onChange={(e) => setAssetFields({ ...assetFields, showNameColumn: e.target.checked })}
                  />
                }
                label="Column: Asset Name"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={assetFields.showCategoryColumn ?? true}
                    disabled={!canManageForms}
                    onChange={(e) => setAssetFields({ ...assetFields, showCategoryColumn: e.target.checked })}
                  />
                }
                label="Column: Work Category"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={assetFields.showLocationColumn ?? true}
                    disabled={!canManageForms}
                    onChange={(e) => setAssetFields({ ...assetFields, showLocationColumn: e.target.checked })}
                  />
                }
                label="Column: Location"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={assetFields.showSerialNumberColumn ?? true}
                    disabled={!canManageForms}
                    onChange={(e) => setAssetFields({ ...assetFields, showSerialNumberColumn: e.target.checked })}
                  />
                }
                label="Column: Serial #"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={assetFields.showManufacturerColumn ?? false}
                    disabled={!canManageForms}
                    onChange={(e) => setAssetFields({ ...assetFields, showManufacturerColumn: e.target.checked })}
                  />
                }
                label="Column: Manufacturer"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={assetFields.showModelColumn ?? false}
                    disabled={!canManageForms}
                    onChange={(e) => setAssetFields({ ...assetFields, showModelColumn: e.target.checked })}
                  />
                }
                label="Column: Model"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={assetFields.showStatusColumn ?? true}
                    disabled={!canManageForms}
                    onChange={(e) => setAssetFields({ ...assetFields, showStatusColumn: e.target.checked })}
                  />
                }
                label="Column: Status"
              />
            </Box>
          </CardContent>
        </Card>
      )}

      {tab === 'service_counter' && (
        <Card>
          <CardContent sx={{ p: 3, display: 'flex', flexDirection: 'column', gap: 2.5 }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1 }}>
              <Box>
                <Typography variant="h6" fontWeight={700}>
                  Service Counter Field Configuration
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  Show or hide customer intake, fee, and payment fields on the Service Counter page.
                </Typography>
              </Box>
              {canManageForms && (
                <Button variant="contained" startIcon={<Save />} onClick={handleSaveScConfig} disabled={savingSc}>
                  {savingSc ? 'Saving...' : 'Save Service Counter Config'}
                </Button>
              )}
            </Box>

            {scFeedback && <Alert severity="success">{scFeedback}</Alert>}

            <Divider />

            <Typography variant="subtitle2" fontWeight={700}>
              Customer Information Fields
            </Typography>
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1.5 }}>
              <FormControlLabel
                control={
                  <Switch
                    checked={scFields.showCustomerType}
                    disabled={!canManageForms}
                    onChange={(e) => setScFields({ ...scFields, showCustomerType: e.target.checked })}
                  />
                }
                label="Customer Type (Individual / Company)"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={scFields.showCustomerName ?? true}
                    disabled={!canManageForms}
                    onChange={(e) => setScFields({ ...scFields, showCustomerName: e.target.checked })}
                  />
                }
                label="Customer Name"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={scFields.showCompanyName}
                    disabled={!canManageForms}
                    onChange={(e) => setScFields({ ...scFields, showCompanyName: e.target.checked })}
                  />
                }
                label="Company Name"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={scFields.showContactNumber}
                    disabled={!canManageForms}
                    onChange={(e) => setScFields({ ...scFields, showContactNumber: e.target.checked })}
                  />
                }
                label="Mobile / Contact Number"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={scFields.showEmailAddress}
                    disabled={!canManageForms}
                    onChange={(e) => setScFields({ ...scFields, showEmailAddress: e.target.checked })}
                  />
                }
                label="Email Address"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={scFields.showCustomerReference}
                    disabled={!canManageForms}
                    onChange={(e) => setScFields({ ...scFields, showCustomerReference: e.target.checked })}
                  />
                }
                label="Customer Reference Number"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={scFields.showPickupDate ?? true}
                    disabled={!canManageForms}
                    onChange={(e) => setScFields({ ...scFields, showPickupDate: e.target.checked })}
                  />
                }
                label="Pick-up Date"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={scFields.showRequestDescription ?? true}
                    disabled={!canManageForms}
                    onChange={(e) => setScFields({ ...scFields, showRequestDescription: e.target.checked })}
                  />
                }
                label="Overall Description"
              />
            </Box>

            <Divider />

            <Typography variant="subtitle2" fontWeight={700}>
              2. Service Request Details Fields
            </Typography>
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1.5 }}>
              <FormControlLabel
                control={
                  <Switch
                    checked={scFields.showServiceCategory}
                    disabled={!canManageForms}
                    onChange={(e) => setScFields({ ...scFields, showServiceCategory: e.target.checked })}
                  />
                }
                label="Service Category"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={scFields.showServiceAsset ?? true}
                    disabled={!canManageForms}
                    onChange={(e) => setScFields({ ...scFields, showServiceAsset: e.target.checked })}
                  />
                }
                label="Product / Asset"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={scFields.showServiceSummary}
                    disabled={!canManageForms}
                    onChange={(e) => setScFields({ ...scFields, showServiceSummary: e.target.checked })}
                  />
                }
                label="Service Summary / Title"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={scFields.showItemPriority ?? true}
                    disabled={!canManageForms}
                    onChange={(e) => setScFields({ ...scFields, showItemPriority: e.target.checked })}
                  />
                }
                label="Priority"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={scFields.showItemFileLink ?? true}
                    disabled={!canManageForms}
                    onChange={(e) => setScFields({ ...scFields, showItemFileLink: e.target.checked })}
                  />
                }
                label="File Link (Google Drive / Local Path)"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={scFields.showServiceDetails}
                    disabled={!canManageForms}
                    onChange={(e) => setScFields({ ...scFields, showServiceDetails: e.target.checked })}
                  />
                }
                label="Service Details / Description"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={scFields.allowMultipleServiceItems}
                    disabled={!canManageForms}
                    onChange={(e) => setScFields({ ...scFields, allowMultipleServiceItems: e.target.checked })}
                  />
                }
                label="Allow Multiple Service Items (+ Add Item)"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={scFields.showItemQuantity ?? true}
                    disabled={!canManageForms}
                    onChange={(e) => setScFields({ ...scFields, showItemQuantity: e.target.checked })}
                  />
                }
                label="Item Quantity Field"
              />
            </Box>

            <Divider />

            <Typography variant="subtitle2" fontWeight={700}>
              3. Fee &amp; Payment Options
            </Typography>
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1.5 }}>
              <FormControlLabel
                control={
                  <Switch
                    checked={scFields.showItemFee}
                    disabled={!canManageForms}
                    onChange={(e) => setScFields({ ...scFields, showItemFee: e.target.checked })}
                  />
                }
                label="Item & Service Fee Fields"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={scFields.showDiscount}
                    disabled={!canManageForms}
                    onChange={(e) => setScFields({ ...scFields, showDiscount: e.target.checked })}
                  />
                }
                label="Discount Field"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={scFields.showTotalDue ?? true}
                    disabled={!canManageForms}
                    onChange={(e) => setScFields({ ...scFields, showTotalDue: e.target.checked })}
                  />
                }
                label="Total Due Field"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={scFields.showPaymentMethod ?? true}
                    disabled={!canManageForms}
                    onChange={(e) => setScFields({ ...scFields, showPaymentMethod: e.target.checked })}
                  />
                }
                label="Payment Method & Reference Fields"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={scFields.allowOnlinePayment}
                    disabled={!canManageForms}
                    onChange={(e) => setScFields({ ...scFields, allowOnlinePayment: e.target.checked })}
                  />
                }
                label="Allow Online Payment Option"
              />
            </Box>
          </CardContent>
        </Card>
      )}

      {tab === 'work_orders' && (
        <Card>
          <CardContent sx={{ p: 3, display: 'flex', flexDirection: 'column', gap: 2.5 }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1 }}>
              <Box>
                <Typography variant="h6" fontWeight={700}>
                  Work Order Execution &amp; Cost Tracking Fields
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  Show or hide Execution &amp; Cost Tracking fields and configure Work Order Statuses by Category.
                </Typography>
              </Box>
              {canManageForms && (
                <Button variant="contained" startIcon={<Save />} onClick={handleSaveWoConfig} disabled={savingWo}>
                  {savingWo ? 'Saving...' : 'Save Work Order Config'}
                </Button>
              )}
            </Box>

            {woFeedback && <Alert severity="success">{woFeedback}</Alert>}

            <Divider />

            <Typography variant="subtitle2" fontWeight={700}>
              Execution &amp; Cost Tracking Fields
            </Typography>
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1.5 }}>
              <FormControlLabel
                control={
                  <Switch
                    checked={woConfig.executionFields.showProgressSlider}
                    disabled={!canManageForms}
                    onChange={(e) =>
                      setWoConfig({
                        ...woConfig,
                        executionFields: { ...woConfig.executionFields, showProgressSlider: e.target.checked },
                      })
                    }
                  />
                }
                label="Completion Progress (%) Slider"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={woConfig.executionFields.showLaborCost}
                    disabled={!canManageForms}
                    onChange={(e) =>
                      setWoConfig({
                        ...woConfig,
                        executionFields: { ...woConfig.executionFields, showLaborCost: e.target.checked },
                      })
                    }
                  />
                }
                label="Labor Cost ($)"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={woConfig.executionFields.showMaterialsCost}
                    disabled={!canManageForms}
                    onChange={(e) =>
                      setWoConfig({
                        ...woConfig,
                        executionFields: { ...woConfig.executionFields, showMaterialsCost: e.target.checked },
                      })
                    }
                  />
                }
                label="Materials Cost ($)"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={woConfig.executionFields.showExpensesCost}
                    disabled={!canManageForms}
                    onChange={(e) =>
                      setWoConfig({
                        ...woConfig,
                        executionFields: { ...woConfig.executionFields, showExpensesCost: e.target.checked },
                      })
                    }
                  />
                }
                label="Expenses Cost ($)"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={woConfig.executionFields.showCompletionNotes}
                    disabled={!canManageForms}
                    onChange={(e) =>
                      setWoConfig({
                        ...woConfig,
                        executionFields: { ...woConfig.executionFields, showCompletionNotes: e.target.checked },
                      })
                    }
                  />
                }
                label="Completion / Execution Notes"
              />
            </Box>

            <Divider />

            <Typography variant="subtitle2" fontWeight={700}>
              Work Order Statuses &amp; Categories (Pending, In Progress, Completed, Closed)
            </Typography>
            {canManageForms && (
              <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap', alignItems: 'center' }}>
                <TextField
                  size="small"
                  label="New Status Label"
                  value={newStatusLabel}
                  onChange={(e) => setNewStatusLabel(e.target.value)}
                />
                <TextField
                  select
                  size="small"
                  label="Status Category"
                  value={newStatusCategory}
                  onChange={(e) => setNewStatusCategory(e.target.value as WorkOrderStatusCategory)}
                  sx={{ minWidth: 160 }}
                >
                  <MenuItem value="Pending">Pending</MenuItem>
                  <MenuItem value="In Progress">In Progress</MenuItem>
                  <MenuItem value="Completed">Completed</MenuItem>
                  <MenuItem value="Closed">Closed</MenuItem>
                </TextField>
                <Button variant="outlined" startIcon={<Add />} onClick={handleAddWoStatus}>
                  Add Status
                </Button>
              </Box>
            )}

            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1.25 }}>
              {woConfig.workOrderStatuses.map((st) => (
                <Box
                  key={st.id}
                  sx={{
                    px: 2,
                    py: 1,
                    borderRadius: 1.5,
                    border: '1px solid',
                    borderColor: 'divider',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    opacity: st.isActive ? 1 : 0.65,
                  }}
                >
                  <Box>
                    <Typography variant="body2" fontWeight={600}>
                      {st.label}
                    </Typography>
                    <Chip
                      size="small"
                      label={st.category}
                      color={
                        st.category === 'Completed'
                          ? 'success'
                          : st.category === 'In Progress'
                            ? 'info'
                            : st.category === 'Closed'
                              ? 'default'
                              : 'warning'
                      }
                      variant="outlined"
                      sx={{ mt: 0.25, height: 20, fontSize: '0.7rem' }}
                    />
                  </Box>
                  {canManageForms && (
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                      <Switch
                        size="small"
                        checked={st.isActive}
                        onChange={() =>
                          setWoConfig((prev) => ({
                            ...prev,
                            workOrderStatuses: prev.workOrderStatuses.map((x) =>
                              x.id === st.id ? { ...x, isActive: !x.isActive } : x,
                            ),
                          }))
                        }
                      />
                      <IconButton
                        size="small"
                        color="error"
                        onClick={() =>
                          setWoConfig((prev) => ({
                            ...prev,
                            workOrderStatuses: prev.workOrderStatuses.filter((x) => x.id !== st.id),
                          }))
                        }
                      >
                        <DeleteOutline fontSize="small" />
                      </IconButton>
                    </Box>
                  )}
                </Box>
              ))}
            </Box>
          </CardContent>
        </Card>
      )}

      {tab === 'visibility' && (
        <Card>
          <CardContent sx={{ p: 3, display: 'flex', flexDirection: 'column', gap: 2.5 }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1 }}>
              <Box>
                <Typography variant="h6" fontWeight={700}>
                  Show / Hide Work Request Fields
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  Control which optional and dynamic fields appear on Work Requests and Service Counter intake forms.
                </Typography>
              </Box>
              {canManageForms && (
                <Button variant="contained" startIcon={<Save />} onClick={handleSaveVisibility} disabled={savingVis}>
                  {savingVis ? 'Saving...' : 'Save Visibility'}
                </Button>
              )}
            </Box>

            {visFeedback && <Alert severity="success">{visFeedback}</Alert>}

            <Divider />

            <Typography variant="subtitle2" fontWeight={700}>
              Core Optional Fields &amp; Location
            </Typography>
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1.5 }}>
              <FormControlLabel
                control={
                  <Switch
                    checked={wrConfig.showEstimatedCost}
                    disabled={!canManageForms}
                    onChange={(e) => setWrConfig({ ...wrConfig, showEstimatedCost: e.target.checked })}
                  />
                }
                label="Estimated Cost ($)"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={wrConfig.showLocationSection}
                    disabled={!canManageForms}
                    onChange={(e) => setWrConfig({ ...wrConfig, showLocationSection: e.target.checked })}
                  />
                }
                label="Work Location Section"
              />
              {wrConfig.showLocationSection && (
                <>
                  <FormControlLabel
                    control={
                      <Switch
                        checked={wrConfig.visibleLocationFields.includes('building')}
                        disabled={!canManageForms}
                        onChange={() => toggleLocField('building')}
                      />
                    }
                    label="Location: Building"
                  />
                  <FormControlLabel
                    control={
                      <Switch
                        checked={wrConfig.visibleLocationFields.includes('floor')}
                        disabled={!canManageForms}
                        onChange={() => toggleLocField('floor')}
                      />
                    }
                    label="Location: Floor"
                  />
                  <FormControlLabel
                    control={
                      <Switch
                        checked={wrConfig.visibleLocationFields.includes('room')}
                        disabled={!canManageForms}
                        onChange={() => toggleLocField('room')}
                      />
                    }
                    label="Location: Room / Area"
                  />
                </>
              )}
            </Box>

            <Divider />

            <Typography variant="subtitle2" fontWeight={700}>
              Dynamic Library Fields ({fields.filter((f) => f.status === 'ACTIVE').length})
            </Typography>
            {fields.filter((f) => f.status === 'ACTIVE').length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                No active custom library fields yet. Switch to the &ldquo;Central Field Library&rdquo; tab to create fields.
              </Typography>
            ) : (
              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1.5 }}>
                {fields
                  .filter((f) => f.status === 'ACTIVE')
                  .map((f) => {
                    const visible = !wrConfig.hiddenFieldIds.includes(f.id);
                    return (
                      <Box
                        key={f.id}
                        sx={{
                          px: 2,
                          py: 1,
                          borderRadius: 1.5,
                          border: '1px solid',
                          borderColor: 'divider',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                        }}
                      >
                        <Box>
                          <Typography variant="body2" fontWeight={600}>
                            {f.label}
                          </Typography>
                          <Typography variant="caption" color="text.secondary">
                            {f.fieldKey} • {f.fieldType}
                          </Typography>
                        </Box>
                        <Switch
                          size="small"
                          checked={visible}
                          disabled={!canManageForms}
                          onChange={() => toggleDynamicFieldVisibility(f.id)}
                        />
                      </Box>
                    );
                  })}
              </Box>
            )}
          </CardContent>
        </Card>
      )}

      {tab === 'library' && (
        <>
          {!isSuperAdmin && (
            <Alert severity="info">
              Department administrators can reuse approved library fields in forms, while central field properties remain locked.
            </Alert>
          )}

          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, gap: 2 }}>
        {fields.map((f) => (
          <Card key={f.id}>
            <CardContent sx={{ p: 2.5, display: 'flex', flexDirection: 'column', gap: 1 }}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <Typography variant="subtitle1" fontWeight={700}>
                  {f.label} <Typography component="span" variant="caption" color="text.secondary">({f.fieldKey})</Typography>
                </Typography>
                <Chip
                  size="small"
                  label={f.status}
                  color={f.status === 'ACTIVE' ? 'success' : f.status === 'DEPRECATED' ? 'warning' : 'default'}
                />
              </Box>
              <Typography variant="caption" color="text.secondary">
                Type: {f.fieldType} • v{f.currentVersion} • Sensitivity: {f.reportingPolicy?.sensitivity}
              </Typography>
              {isSuperAdmin && (
                <Box sx={{ display: 'flex', gap: 1, mt: 1 }}>
                  {f.status === 'ACTIVE' && (
                    <Button size="small" color="warning" onClick={() => updateLifecycle(f.id, 'DEPRECATED')}>
                      Deprecate
                    </Button>
                  )}
                  {f.status !== 'ARCHIVED' && (
                    <Button size="small" color="error" startIcon={<Archive />} onClick={() => updateLifecycle(f.id, 'ARCHIVED')}>
                      Archive
                    </Button>
                  )}
                  {f.status !== 'ACTIVE' && (
                    <Button size="small" color="success" onClick={() => updateLifecycle(f.id, 'ACTIVE')}>
                      Reactivate
                    </Button>
                  )}
                </Box>
              )}
            </CardContent>
          </Card>
        ))}
          </Box>
        </>
      )}

      <Dialog open={open} onClose={() => setOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Create Central Library Field</DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: '12px !important' }}>
          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 2 }}>
            <TextField label="Stable Field Key" value={form.fieldKey} onChange={(e) => setForm({ ...form, fieldKey: e.target.value })} required />
            <TextField label="Display Label" value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} required />
          </Box>
          <TextField select label="Field Type" value={form.fieldType} onChange={(e) => setForm({ ...form, fieldType: e.target.value as DynamicFieldType })}>
            {FIELD_TYPES.map((t) => (
              <MenuItem key={t} value={t}>{t}</MenuItem>
            ))}
          </TextField>

          {form.fieldType === 'reference' && (
            <TextField select label="Reference Source Module" value={form.refSourceModule} onChange={(e) => setForm({ ...form, refSourceModule: e.target.value as typeof form.refSourceModule })}>
              <MenuItem value="departments">Departments</MenuItem>
              <MenuItem value="teams">Teams</MenuItem>
              <MenuItem value="users">Users</MenuItem>
              <MenuItem value="assets">Assets</MenuItem>
              <MenuItem value="locations">Locations</MenuItem>
            </TextField>
          )}

          {form.fieldType === 'calculated' && (
            <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 2 }}>
              <TextField select label="Operation" value={form.calcOperation} onChange={(e) => setForm({ ...form, calcOperation: e.target.value as typeof form.calcOperation })}>
                <MenuItem value="ADD">ADD</MenuItem>
                <MenuItem value="SUBTRACT">SUBTRACT</MenuItem>
                <MenuItem value="MULTIPLY">MULTIPLY</MenuItem>
                <MenuItem value="DIVIDE">DIVIDE</MenuItem>
                <MenuItem value="SUM">SUM</MenuItem>
                <MenuItem value="AVERAGE">AVERAGE</MenuItem>
              </TextField>
              <TextField
                label="Source Field Keys (comma-separated)"
                value={form.calcSourceKeys}
                onChange={(e) => setForm({ ...form, calcSourceKeys: e.target.value })}
              />
            </Box>
          )}

          <TextField select label="Reporting Sensitivity" value={form.sensitivity} onChange={(e) => setForm({ ...form, sensitivity: e.target.value as SensitivityLevel })}>
            <MenuItem value="PUBLIC">PUBLIC</MenuItem>
            <MenuItem value="INTERNAL">INTERNAL</MenuItem>
            <MenuItem value="CONFIDENTIAL">CONFIDENTIAL</MenuItem>
            <MenuItem value="RESTRICTED">RESTRICTED</MenuItem>
          </TextField>

          <Box sx={{ display: 'flex', gap: 2 }}>
            <FormControlLabel
              control={<Switch checked={form.required} onChange={(e) => setForm({ ...form, required: e.target.checked })} />}
              label="Required"
            />
            <FormControlLabel
              control={<Switch checked={form.isGlobal} onChange={(e) => setForm({ ...form, isGlobal: e.target.checked })} />}
              label="Global Field"
            />
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)}>Cancel</Button>
          <Button variant="contained" onClick={handleCreate}>Publish Field v1</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};
