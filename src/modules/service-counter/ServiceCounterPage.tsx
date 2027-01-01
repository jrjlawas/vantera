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
  Grid2 as Grid,
  IconButton,
  MenuItem,
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { Add, Payments, Storefront, DeleteOutline, Tune } from '@mui/icons-material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { collection, doc, getDoc, getDocs, limit, orderBy, query, where } from 'firebase/firestore';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { db } from '@/services/firebase/config';
import {
  createServiceCounterTransaction,
  regenerateReceiptForRecord,
  settleServiceCounterPayment,
} from '@/services/operations/workService';
import { Asset, PaymentMethod, PriorityLevel, ServiceCounterTransaction, WorkRequest, WorkRequestCategory } from '@/types/work';
import { DynamicFieldDefinition, DynamicFormVersion } from '@/types/dynamicFields';
import { DynamicFormRenderer } from '@/components/forms/DynamicFormRenderer';
import { MaskedPhoneField } from '@/components/forms/MaskedPhoneField';
import { EmailField } from '@/components/forms/EmailField';
import { MoneyField } from '@/components/forms/MoneyField';
import { SearchableSelect } from '@/components/forms/SearchableSelect';
import { HalfA4ReceiptDialog, ReceiptViewData } from '@/components/dialogs/HalfA4ReceiptDialog';
import { useAuthStore } from '@/stores/authStore';
import { useUiStore } from '@/stores/uiStore';
import { formatMoney } from '@/utils/currency';
import { getTerminology } from '@/utils/terminology';

export const ServiceCounterPage: React.FC = () => {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { profile, hasPermission } = useAuthStore();
  const { businessProfile } = useUiStore();
  const { assetSingular, assetPlural, workCategorySingular } = getTerminology(businessProfile);
  const canConfigFields =
    hasPermission('workflow_management', 'configure_fields', 'Manage') ||
    hasPermission('workflow_management', 'configure_fields', 'Edit') ||
    hasPermission('workflow_management', 'dynamic_fields', 'Manage');
  const canSettlePayment =
    hasPermission('service_counter', 'settle_payment', 'Create') ||
    hasPermission('service_counter', 'settle_payment', 'Manage') ||
    hasPermission('service_counter', 'counter', 'Manage') ||
    hasPermission('service_counter', 'counter', 'Edit');
  const currency = businessProfile.currency || 'USD';

  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receiptData, setReceiptData] = useState<ReceiptViewData | null>(null);
  const [txFilter, setTxFilter] = useState<'all' | 'unpaid'>('all');
  const [settleTarget, setSettleTarget] = useState<ServiceCounterTransaction | null>(null);
  const [settleMethod, setSettleMethod] = useState<PaymentMethod>('Cash');
  const [settleReceived, setSettleReceived] = useState<number>(0);
  const [settleReference, setSettleReference] = useState('');
  const [settling, setSettling] = useState(false);
  const [copiedFromNumber, setCopiedFromNumber] = useState<string | null>(null);

  const createInitialForm = (defaultCat?: WorkRequestCategory) => ({
    customerType: 'Individual' as 'Individual' | 'Company',
    customerName: '',
    companyName: '',
    contactNumber: '',
    emailAddress: '',
    customerReferenceNumber: '',
    pickupDate: '',
    requestTitle: '',
    serviceItems: [
      {
        id: crypto.randomUUID(),
        assetId: '',
        assetNameSnapshot: '',
        categoryId: defaultCat?.id ?? '',
        title: '',
        description: '',
        quantity: 1,
        serviceFee: 0,
        priority: (defaultCat?.defaultPriority ?? defaultCat?.allowedPriorities?.[0] ?? '') as PriorityLevel,
        fileLink: '',
        dynamicData: {} as Record<string, unknown>,
      },
    ],
    serviceFee: 0,
    discount: 0,
    paymentMethod: 'Cash' as PaymentMethod,
    paymentStatus: 'Unpaid' as 'Unpaid' | 'Partially Paid' | 'Fully Paid',
    amountReceived: 0,
    paymentReference: '',
  });

  const [form, setForm] = useState(() => createInitialForm());

  const { data: categories = [] } = useQuery({
    queryKey: ['work-categories'],
    queryFn: async () => {
      const snap = await getDocs(collection(db, 'workRequestCategories'));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as WorkRequestCategory);
    },
  });

  useEffect(() => {
    if (categories.length === 0) return;
    const defaultCat = categories.find((c) => c.isActive) ?? categories[0];
    if (!defaultCat) return;
    setForm((prev) => {
      const needsInit = prev.serviceItems.some((it) => !it.categoryId || !it.priority);
      if (!needsInit) return prev;
      return {
        ...prev,
        serviceItems: prev.serviceItems.map((it) => {
          const itemCat = (it.categoryId ? categories.find((c) => c.id === it.categoryId) : undefined) ?? defaultCat;
          return {
            ...it,
            categoryId: it.categoryId || itemCat.id,
            priority: it.priority || itemCat.defaultPriority || itemCat.allowedPriorities?.[0] || 'Medium',
          };
        }),
      };
    });
  }, [categories]);

  const { data: assets = [] } = useQuery({
    queryKey: ['service-counter-assets'],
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

  const { data: scFormConfig } = useQuery({
    queryKey: ['service-counter-form-config'],
    queryFn: async () => {
      const snap = await getDoc(doc(db, 'dynamicFormVersions', 'service_counter_default'));
      return snap.exists() ? (snap.data() as DynamicFormVersion) : null;
    },
  });

  const scFields = {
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
    ...(scFormConfig?.serviceCounterFields ?? {}),
  };

  useEffect(() => {
    const copyFromId = searchParams.get('copyFrom');
    if (!copyFromId) return;
    let cancelled = false;
    (async () => {
      try {
        const wrSnap = await getDoc(doc(db, 'workRequests', copyFromId));
        if (!wrSnap.exists() || cancelled) return;
        const wr = { id: wrSnap.id, ...wrSnap.data() } as WorkRequest;
        let tx: ServiceCounterTransaction | null = null;
        if (wr.serviceCounterTransactionId) {
          const txSnap = await getDoc(doc(db, 'serviceCounterTransactions', wr.serviceCounterTransactionId));
          if (txSnap.exists()) tx = { id: txSnap.id, ...txSnap.data() } as ServiceCounterTransaction;
        }
        if (cancelled) return;
        const items =
          wr.serviceItems && wr.serviceItems.length > 0
            ? wr.serviceItems.map((it) => ({
                id: crypto.randomUUID(),
                assetId: it.assetId ?? '',
                assetNameSnapshot: it.assetNameSnapshot ?? '',
                categoryId: it.categoryId ?? wr.categoryId ?? '',
                title: it.title ?? '',
                description: it.description ?? '',
                quantity: Number(it.quantity ?? 1),
                serviceFee: Number(it.serviceFee ?? it.estimatedCost ?? 0),
                priority: (it.priority ?? wr.priority ?? 'Medium') as PriorityLevel,
                fileLink: it.fileLink ?? '',
                dynamicData: { ...(it.dynamicData ?? {}) },
              }))
            : [
                {
                  id: crypto.randomUUID(),
                  assetId: wr.assetId ?? '',
                  assetNameSnapshot: wr.assetNameSnapshot ?? '',
                  categoryId: wr.categoryId ?? '',
                  title: wr.title ?? '',
                  description: wr.description ?? '',
                  quantity: 1,
                  serviceFee: Number(tx?.serviceFee ?? wr.estimatedCost ?? 0),
                  priority: (wr.priority ?? 'Medium') as PriorityLevel,
                  fileLink: '',
                  dynamicData: { ...(wr.dynamicData ?? {}) },
                },
              ];

        setForm({
          customerType: tx?.customerType ?? 'Individual',
          customerName: tx?.customerName ?? wr.requesterName ?? '',
          companyName: tx?.companyName ?? '',
          contactNumber: tx?.contactNumber ?? '',
          emailAddress: tx?.emailAddress ?? wr.requesterEmail ?? '',
          customerReferenceNumber: tx?.customerReferenceNumber ?? '',
          pickupDate: tx?.pickupDate ?? wr.dueDate ?? '',
          requestTitle: wr.title ?? '',
          serviceItems: items,
          serviceFee: Number(tx?.serviceFee ?? 0),
          discount: Number(tx?.discount ?? 0),
          paymentMethod: 'Cash',
          paymentStatus: 'Unpaid',
          amountReceived: 0,
          paymentReference: '',
        });
        setCopiedFromNumber(wr.requestNumber);
        setIdempotencyKey(crypto.randomUUID());
        const next = new URLSearchParams(searchParams);
        next.delete('copyFrom');
        setSearchParams(next, { replace: true });
      } catch (err) {
        console.error('Failed to copy Work Request into Service Counter:', err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [searchParams, setSearchParams]);

  const { data: activeGateways = [] } = useQuery({
    queryKey: ['active-payment-gateways'],
    queryFn: async () => {
      const snap = await getDocs(query(collection(db, 'paymentGatewayConfigurations'), where('enabled', '==', true)));
      return snap.docs.map((d) => d.data());
    },
  });

  const { data: recentTransactions = [] } = useQuery({
    queryKey: ['service-counter-tx'],
    queryFn: async () => {
      const snap = await getDocs(
        query(collection(db, 'serviceCounterTransactions'), orderBy('createdAt', 'desc'), limit(20)),
      );
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as ServiceCounterTransaction);
    },
  });

  const onlinePaymentEnabled = activeGateways.length > 0;
  const computedItemsFee = form.serviceItems.reduce(
    (sum, it) =>
      sum +
      Number(it.serviceFee || 0) * (scFields.showItemQuantity ? Math.max(1, Number(it.quantity || 1)) : 1),
    0,
  );
  const effectiveServiceFee = form.serviceItems.length > 1 || computedItemsFee > 0 ? computedItemsFee : form.serviceFee;
  const totalAmount = Math.max(0, Number((effectiveServiceFee - form.discount).toFixed(2)));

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
          categoryId: defaultCat?.id || '',
          title: '',
          description: '',
          quantity: 1,
          serviceFee: 0,
          priority: (defaultCat?.defaultPriority ?? 'Medium') as PriorityLevel,
          fileLink: '',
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

  const openSettleDialog = (tx: ServiceCounterTransaction) => {
    const previouslyPaid = Number(
      tx.amountPaid ?? (tx.paymentStatus === 'Partially Paid' ? Number(tx.amountReceived ?? 0) : 0),
    );
    const remaining = Math.max(0, Number((tx.totalAmount - previouslyPaid).toFixed(2)));
    setSettleTarget(tx);
    setSettleMethod('Cash');
    setSettleReceived(remaining);
    setSettleReference('');
    setError(null);
  };

  const handleConfirmSettle = async () => {
    if (!settleTarget || !profile) return;
    setError(null);
    setSettling(true);
    try {
      await useUiStore.getState().withLoading(async () => {
        const settled = await settleServiceCounterPayment(
          {
            transactionId: settleTarget.id,
            paymentMethod: settleMethod,
            amountReceived: settleReceived,
            paymentReference: settleReference,
          },
          profile,
        );
        await queryClient.invalidateQueries({ queryKey: ['service-counter-tx'] });
        await queryClient.invalidateQueries({ queryKey: ['work-requests'] });

        // Generate updated Half-A4 receipt
        const receipt = await regenerateReceiptForRecord(
          { type: 'workRequest', recordId: settled.workRequestId },
          profile,
        );
        setReceiptData({
          ...receipt,
          referenceNumber: settled.transactionNumber,
          paymentMethod: settled.paymentMethod,
          paymentStatus: settled.paymentStatus,
          amountPaid: settled.amountPaid,
          balanceDue: settled.balanceDue,
          changeAmount: settled.changeAmount,
        });
        setSettleTarget(null);
      }, 'Settling payment and generating receipt...');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to settle payment.');
    } finally {
      setSettling(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setError(null);
    setSubmitting(true);
    try {
      const normalizedItems = form.serviceItems.map((it) => {
        const catId = it.categoryId || categories.find((c) => c.isActive)?.id || categories[0]?.id || '';
        const catAssets = getAssetsForCategory(catId);
        const assetId = it.assetId && catAssets.some((a) => a.id === it.assetId) ? it.assetId : catAssets[0]?.id || '';
        const assetObj = catAssets.find((a) => a.id === assetId);
        const catObj = categories.find((c) => c.id === catId);
        const catName = catObj?.name || 'General Service';
        const resolvedPriority =
          it.priority || catObj?.defaultPriority || catObj?.allowedPriorities?.[0] || 'Medium';
        return {
          ...it,
          assetId,
          assetNameSnapshot: assetObj ? `${assetObj.assetTag} — ${assetObj.name}` : it.assetNameSnapshot || '',
          categoryId: catId,
          priority: resolvedPriority,
          title: it.title.trim() || catName,
          description: it.description.trim() || 'Service Counter Intake',
        };
      });
      const firstItem = normalizedItems[0];
      const res = await useUiStore.getState().withLoading(
        () =>
          createServiceCounterTransaction(
            {
              customerType: form.customerType,
              customerName: form.customerName.trim() || form.companyName.trim() || 'Walk-in Customer',
              companyName: form.companyName,
              contactNumber: form.contactNumber,
              emailAddress: form.emailAddress,
              pickupDate: form.pickupDate || undefined,
              categoryId: firstItem.categoryId,
              priority: firstItem.priority,
              title: form.requestTitle.trim() || firstItem.title,
              description: firstItem.description,
              dynamicData: firstItem.dynamicData,
              serviceItems: normalizedItems,
              serviceFee: effectiveServiceFee,
              discount: form.discount,
              paymentMethod: form.paymentMethod,
              paymentStatus: form.paymentStatus,
              amountReceived: form.amountReceived,
              paymentReference: form.paymentReference,
              idempotencyKey,
            },
            profile,
          ),
        'Processing Service Counter transaction...',
      );

      const trackingUrl = `${window.location.origin}/track/${res.publicTrackingToken}`;
      setReceiptData({
        referenceNumber: res.transactionNumber,
        workRequestNumber: res.workRequestNumber,
        customerName: form.customerName,
        totalAmount: res.totalAmount,
        amountPaid: res.amountPaid,
        balanceDue: res.balanceDue,
        changeAmount: res.changeAmount,
        paymentMethod: form.paymentMethod,
        paymentStatus: res.paymentStatus,
        trackingUrl,
        serviceItems: normalizedItems.map((it) => ({
          title: it.title,
          categoryName: categories.find((c) => c.id === it.categoryId)?.name,
          status: 'Submitted',
          fee: it.serviceFee,
        })),
      });

      setIdempotencyKey(crypto.randomUUID());
      setForm(createInitialForm(categories.find((c) => c.isActive) ?? categories[0]));
      await queryClient.invalidateQueries({ queryKey: ['service-counter-tx'] });
      await queryClient.invalidateQueries({ queryKey: ['work-requests'] });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Transaction failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 2 }}>
        <Box>
          <Typography variant="h5" fontWeight={700}>
            Service Counter
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Walk-in customer intake, Cash &amp; Online payment processing, linked Work Request creation, and QR receipting.
          </Typography>
        </Box>
        {canConfigFields && (
          <Button
            variant="outlined"
            startIcon={<Tune />}
            onClick={() => navigate('/admin/dynamic-fields?tab=service_counter')}
          >
            Configure Fields
          </Button>
        )}
      </Box>

      {error && <Alert severity="error">{error}</Alert>}

      <Grid container spacing={3}>
        <Grid size={{ xs: 12, lg: 7 }}>
          <Card component="form" onSubmit={handleSubmit}>
            <CardContent sx={{ p: 2.5, display: 'flex', flexDirection: 'column', gap: 2 }}>
              {copiedFromNumber && (
                <Alert severity="info" onClose={() => setCopiedFromNumber(null)}>
                  Copied details from <strong>{copiedFromNumber}</strong>. Submitting will create a new Service Counter transaction and Work Request following the latest workflow and approval policy.
                </Alert>
              )}
              <Typography variant="subtitle1" fontWeight={700}>
                1. Walk-In Customer Information
              </Typography>
              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1.5 }}>
                {scFields.showCustomerType && (
                  <TextField
                    select
                    size="small"
                    label="Customer Type"
                    value={form.customerType}
                    onChange={(e) => setForm({ ...form, customerType: e.target.value as 'Individual' | 'Company' })}
                  >
                    <MenuItem value="Individual">Individual</MenuItem>
                    <MenuItem value="Company">Company</MenuItem>
                  </TextField>
                )}
                {scFields.showCustomerName && (
                  <TextField
                    size="small"
                    label="Customer Name"
                    required
                    value={form.customerName}
                    onChange={(e) => setForm({ ...form, customerName: e.target.value })}
                  />
                )}
                {scFields.showCompanyName && form.customerType === 'Company' && (
                  <TextField
                    size="small"
                    label="Company Name"
                    required
                    value={form.companyName}
                    onChange={(e) => setForm({ ...form, companyName: e.target.value })}
                  />
                )}
                {scFields.showContactNumber && (
                  <MaskedPhoneField
                    size="small"
                    label="Mobile / Contact Number"
                    required
                    value={form.contactNumber}
                    onChange={(val) => setForm({ ...form, contactNumber: val })}
                  />
                )}
                {scFields.showEmailAddress && (
                  <EmailField
                    size="small"
                    label="Email Address (Optional)"
                    value={form.emailAddress}
                    onChange={(val) => setForm({ ...form, emailAddress: val })}
                  />
                )}
                {scFields.showCustomerReference && (
                  <TextField
                    size="small"
                    label="Customer Reference Number"
                    value={form.customerReferenceNumber}
                    onChange={(e) => setForm({ ...form, customerReferenceNumber: e.target.value })}
                  />
                )}
                {scFields.showPickupDate && (
                  <TextField
                    size="small"
                    label="Pick-up Date"
                    type="date"
                    InputLabelProps={{ shrink: true }}
                    value={form.pickupDate}
                    onChange={(e) => setForm({ ...form, pickupDate: e.target.value })}
                  />
                )}
              </Box>

              {scFields.showRequestDescription && (
                <TextField
                  size="small"
                  label="Description"
                  placeholder="Overall service / request description"
                  value={form.requestTitle}
                  onChange={(e) => setForm({ ...form, requestTitle: e.target.value })}
                  multiline
                  rows={2}
                  fullWidth
                />
              )}

              <Divider />

              <Typography variant="subtitle1" fontWeight={700}>
                2. Service Request Details (Shared Form Config)
              </Typography>

              {form.serviceItems.map((item, idx) => (
                <Box
                  key={item.id}
                  sx={{ p: 1.5, borderRadius: 2, border: '1px solid', borderColor: 'divider', display: 'flex', flexDirection: 'column', gap: 1.5 }}
                >
                  <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <Typography variant="subtitle2" fontWeight={700} color="primary">
                      Service Item #{idx + 1}
                    </Typography>
                    {form.serviceItems.length > 1 && (
                      <IconButton size="small" color="error" onClick={() => removeServiceItem(item.id)}>
                        <DeleteOutline fontSize="small" />
                      </IconButton>
                    )}
                  </Box>

                  {(scFields.showServiceCategory || scFields.showServiceAsset || scFields.showItemQuantity || scFields.showItemFee) && (() => {
                    const effectiveCatId = item.categoryId || categories.find((c) => c.isActive)?.id || '';
                    const catAssets = getAssetsForCategory(effectiveCatId);
                    const effectiveAssetId =
                      item.assetId && catAssets.some((a) => a.id === item.assetId)
                        ? item.assetId
                        : catAssets[0]?.id || '';
                    return (
                      <Box
                        sx={{
                          display: 'grid',
                          gridTemplateColumns: {
                            xs: '1fr',
                            sm: scFields.showServiceCategory || scFields.showServiceAsset ? '1fr 1fr' : '1fr',
                          },
                          gap: 1.5,
                        }}
                      >
                        {scFields.showServiceCategory && (
                          <SearchableSelect
                            size="small"
                            label={workCategorySingular}
                            value={effectiveCatId}
                            options={categories
                              .filter((c) => c.isActive)
                              .map((c) => ({
                                id: c.id,
                                label: c.name,
                                secondary: c.description || undefined,
                              }))}
                            onChange={(nextCatId) => {
                              const nextCat = categories.find((c) => c.id === nextCatId);
                              const nextAssets = getAssetsForCategory(nextCatId);
                              const firstA = nextAssets[0];
                              updateServiceItem(item.id, {
                                categoryId: nextCatId,
                                assetId: firstA?.id ?? '',
                                assetNameSnapshot: firstA ? `${firstA.assetTag} — ${firstA.name}` : '',
                                priority: nextCat?.defaultPriority ?? 'Medium',
                              });
                            }}
                            required
                          />
                        )}
                        {scFields.showServiceAsset && (
                          <SearchableSelect
                            size="small"
                            label={assetSingular}
                            value={effectiveAssetId}
                            options={catAssets.map((a) => ({
                              id: a.id,
                              label: `${a.assetTag} — ${a.name}`,
                              secondary: [a.locationName, a.serialNumber].filter(Boolean).join(' • ') || undefined,
                            }))}
                            onChange={(nextAssetId) => {
                              const assetObj = catAssets.find((a) => a.id === nextAssetId);
                              updateServiceItem(item.id, {
                                categoryId: effectiveCatId,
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
                        )}
                        {scFields.showItemQuantity && (
                          <TextField
                            size="small"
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
                        )}
                        {scFields.showItemFee && (
                          <MoneyField
                            size="small"
                            label="Item Fee"
                            value={item.serviceFee}
                            onChange={(val) => updateServiceItem(item.id, { serviceFee: val })}
                          />
                        )}
                      </Box>
                    );
                  })()}

                  {scFields.showServiceSummary && (
                    <TextField
                      size="small"
                      label="Service Summary / Title"
                      required
                      value={item.title}
                      onChange={(e) => updateServiceItem(item.id, { title: e.target.value })}
                    />
                  )}
                  {(scFields.showItemPriority || scFields.showItemFileLink) && (
                    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: scFields.showItemPriority && scFields.showItemFileLink ? '1fr 2fr' : '1fr' }, gap: 1.5 }}>
                      {scFields.showItemPriority && (() => {
                        const activeCatId =
                          item.categoryId || categories.find((x) => x.isActive)?.id || categories[0]?.id;
                        const activeCat = categories.find((c) => c.id === activeCatId);
                        const priorityOptions =
                          activeCat?.allowedPriorities && activeCat.allowedPriorities.length > 0
                            ? activeCat.allowedPriorities
                            : (['Low', 'Medium', 'High', 'Critical'] as PriorityLevel[]);
                        const resolvedPriority = priorityOptions.includes(item.priority)
                          ? item.priority
                          : (activeCat?.defaultPriority && priorityOptions.includes(activeCat.defaultPriority)
                              ? activeCat.defaultPriority
                              : priorityOptions[0]);
                        return (
                          <TextField
                            select
                            size="small"
                            label="Priority"
                            value={resolvedPriority}
                            onChange={(e) => updateServiceItem(item.id, { priority: e.target.value as PriorityLevel })}
                          >
                            {priorityOptions.map((lvl) => (
                              <MenuItem key={lvl} value={lvl}>
                                {lvl}
                              </MenuItem>
                            ))}
                          </TextField>
                        );
                      })()}
                      {scFields.showItemFileLink && (
                        <TextField
                          size="small"
                          label="File Link (Google Drive / Local File Path)"
                          placeholder="https://drive.google.com/... or \\server\share\file.pdf or C:\..."
                          value={item.fileLink}
                          onChange={(e) => updateServiceItem(item.id, { fileLink: e.target.value })}
                        />
                      )}
                    </Box>
                  )}
                  {scFields.showServiceDetails && (
                    <TextField
                      size="small"
                      label="Details"
                      required
                      multiline
                      rows={2}
                      value={item.description}
                      onChange={(e) => updateServiceItem(item.id, { description: e.target.value })}
                    />
                  )}

                  <DynamicFormRenderer
                    formVersion={wrFormConfig}
                    fieldDefinitions={fieldDefs}
                    values={item.dynamicData}
                    onChange={(dynamicData) => updateServiceItem(item.id, { dynamicData })}
                  />
                </Box>
              ))}

              {scFields.allowMultipleServiceItems && (
                <Button variant="outlined" fullWidth startIcon={<Add />} onClick={addServiceItem}>
                  Add Service Item
                </Button>
              )}

              <Divider />

              <Typography variant="subtitle1" fontWeight={700}>
                3. Fee &amp; Payment
              </Typography>
              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr 1fr' }, gap: 1.5 }}>
                {scFields.showItemFee && (
                  <MoneyField
                    size="small"
                    label="Service Fee"
                    value={effectiveServiceFee}
                    InputProps={{ readOnly: form.serviceItems.length > 1 || computedItemsFee > 0 }}
                    onChange={(val) => setForm({ ...form, serviceFee: val })}
                  />
                )}
                {scFields.showDiscount && (
                  <MoneyField
                    size="small"
                    label="Discount"
                    value={form.discount}
                    onChange={(val) => setForm({ ...form, discount: val })}
                  />
                )}
                {scFields.showTotalDue && (
                  <TextField
                    size="small"
                    label="Total Due"
                    value={formatMoney(totalAmount, currency)}
                    InputProps={{ readOnly: true }}
                  />
                )}
              </Box>

              {scFields.showPaymentMethod && (
                <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1.5 }}>
                  <TextField
                    select
                    size="small"
                    label="Payment Status"
                    value={form.paymentStatus}
                    onChange={(e) => {
                      const nextStatus = e.target.value as 'Unpaid' | 'Partially Paid' | 'Fully Paid';
                      let nextReceived = form.amountReceived;
                      if (nextStatus === 'Unpaid') nextReceived = 0;
                      else if (nextStatus === 'Fully Paid') nextReceived = totalAmount;
                      else if (nextStatus === 'Partially Paid' && (nextReceived <= 0 || nextReceived >= totalAmount)) {
                        nextReceived = totalAmount > 0 ? Number((totalAmount / 2).toFixed(2)) : 0;
                      }
                      setForm({ ...form, paymentStatus: nextStatus, amountReceived: nextReceived });
                    }}
                  >
                    <MenuItem value="Unpaid">Unpaid</MenuItem>
                    <MenuItem value="Partially Paid">Partially Paid</MenuItem>
                    <MenuItem value="Fully Paid">Fully Paid</MenuItem>
                  </TextField>

                  <TextField
                    select
                    size="small"
                    label="Payment Method"
                    value={form.paymentMethod}
                    onChange={(e) => setForm({ ...form, paymentMethod: e.target.value as PaymentMethod })}
                  >
                    <MenuItem value="Cash">Cash (Always Available)</MenuItem>
                    {scFields.allowOnlinePayment && (
                      <MenuItem value="Online Payment" disabled={!onlinePaymentEnabled}>
                        Online Payment {!onlinePaymentEnabled ? '(No Active Gateway)' : ''}
                      </MenuItem>
                    )}
                  </TextField>

                  {form.paymentMethod === 'Cash' ? (
                    <MoneyField
                      size="small"
                      label={form.paymentStatus === 'Partially Paid' ? 'Partial Cash Received' : 'Cash Received'}
                      value={form.amountReceived}
                      onChange={(val) => {
                        const nextStatus: 'Unpaid' | 'Partially Paid' | 'Fully Paid' =
                          val <= 0 ? 'Unpaid' : val >= totalAmount ? 'Fully Paid' : 'Partially Paid';
                        setForm({ ...form, amountReceived: val, paymentStatus: nextStatus });
                      }}
                    />
                  ) : (
                    <TextField
                      size="small"
                      label="Gateway Reference"
                      value={form.paymentReference}
                      onChange={(e) => setForm({ ...form, paymentReference: e.target.value })}
                    />
                  )}
                  {form.paymentStatus === 'Partially Paid' && totalAmount > 0 && (
                    <Typography variant="caption" color="warning.main" fontWeight={700} sx={{ gridColumn: '1 / -1' }}>
                      Remaining Balance Due: {formatMoney(Math.max(0, totalAmount - form.amountReceived), currency)}
                    </Typography>
                  )}
                </Box>
              )}

              <Button
                type="submit"
                variant="contained"
                size="large"
                startIcon={<Storefront />}
                disabled={submitting}
              >
                {submitting ? 'Processing Transaction...' : 'Submit & Issue Receipt'}
              </Button>
            </CardContent>
          </Card>
        </Grid>

        <Grid size={{ xs: 12, lg: 5 }}>
          <Card>
            <CardContent sx={{ p: 3 }}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <Typography variant="h6" fontWeight={700}>
                  Recent Counter Transactions
                </Typography>
              </Box>
              <Tabs value={txFilter} onChange={(_, v) => setTxFilter(v)} sx={{ borderBottom: 1, borderColor: 'divider', mt: 1 }}>
                <Tab label="All" value="all" />
                <Tab
                  label={`Unpaid / Partial (${recentTransactions.filter((t) => t.paymentStatus !== 'Paid' && t.paymentStatus !== 'Fully Paid').length})`}
                  value="unpaid"
                />
              </Tabs>
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, mt: 2 }}>
                {recentTransactions
                  .filter((tx) =>
                    txFilter === 'unpaid' ? tx.paymentStatus !== 'Paid' && tx.paymentStatus !== 'Fully Paid' : true,
                  )
                  .map((tx) => {
                    const isSettled = tx.paymentStatus === 'Paid' || tx.paymentStatus === 'Fully Paid';
                    const paidSoFar = Number(
                      tx.amountPaid ?? (tx.paymentStatus === 'Partially Paid' ? Number(tx.amountReceived ?? 0) : 0),
                    );
                    const balDue = Math.max(0, Number((tx.totalAmount - paidSoFar).toFixed(2)));
                    return (
                    <Box
                      key={tx.id}
                      onClick={() => {
                        if (tx.linkedWorkRequestId) {
                          navigate(`/work-requests/${tx.linkedWorkRequestId}`);
                        }
                      }}
                      sx={{
                        p: 1.5,
                        borderRadius: 1.5,
                        border: '1px solid',
                        borderColor: 'divider',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 1,
                        cursor: tx.linkedWorkRequestId ? 'pointer' : 'default',
                        transition: 'background-color 0.15s ease, border-color 0.15s ease',
                        '&:hover': tx.linkedWorkRequestId
                          ? { bgcolor: 'action.hover', borderColor: 'primary.main' }
                          : undefined,
                      }}
                    >
                      <Box sx={{ minWidth: 0 }}>
                        <Typography variant="subtitle2" fontWeight={700} color="primary" noWrap>
                          {tx.transactionNumber} → {tx.linkedWorkRequestNumber}
                        </Typography>
                        <Typography variant="caption" color="text.secondary" noWrap display="block">
                          {tx.customerName} • {formatMoney(tx.totalAmount, currency)} ({tx.paymentMethod})
                          {tx.paymentStatus === 'Partially Paid' ? ` • Bal: ${formatMoney(balDue, currency)}` : ''}
                        </Typography>
                      </Box>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexShrink: 0 }}>
                        <Chip
                          size="small"
                          label={tx.paymentStatus}
                          color={
                            isSettled
                              ? 'success'
                              : tx.paymentStatus === 'Unpaid'
                                ? 'error'
                                : 'warning'
                          }
                        />
                        {canSettlePayment && !isSettled && tx.status === 'Active' && (
                          <Button
                            size="small"
                            variant="contained"
                            color="success"
                            startIcon={<Payments />}
                            onClick={(e) => {
                              e.stopPropagation();
                              openSettleDialog(tx);
                            }}
                          >
                            Pay Now
                          </Button>
                        )}
                      </Box>
                    </Box>
                    );
                  })}
                {recentTransactions.filter((tx) =>
                  txFilter === 'unpaid' ? tx.paymentStatus !== 'Paid' && tx.paymentStatus !== 'Fully Paid' : true,
                ).length === 0 && (
                  <Typography variant="body2" color="text.secondary">
                    {txFilter === 'unpaid'
                      ? 'No unpaid or pending counter transactions.'
                      : 'No counter transactions recorded yet.'}
                  </Typography>
                )}
              </Box>
            </CardContent>
          </Card>
        </Grid>
      </Grid>

      <Dialog open={Boolean(settleTarget)} onClose={() => setSettleTarget(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Settle Payment</DialogTitle>
        {settleTarget && (() => {
          const prevPaid = Number(
            settleTarget.amountPaid ??
              (settleTarget.paymentStatus === 'Partially Paid' ? Number(settleTarget.amountReceived ?? 0) : 0),
          );
          const remainingDue = Math.max(0, Number((settleTarget.totalAmount - prevPaid).toFixed(2)));
          return (
          <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: '12px !important' }}>
            <Box sx={{ p: 1.5, borderRadius: 1.5, bgcolor: 'action.hover' }}>
              <Typography variant="subtitle2" fontWeight={700}>
                {settleTarget.transactionNumber} ({settleTarget.linkedWorkRequestNumber})
              </Typography>
              <Typography variant="body2" color="text.secondary">
                Customer: {settleTarget.customerName}
              </Typography>
              {prevPaid > 0 && (
                <Typography variant="caption" color="text.secondary" display="block">
                  Total: {formatMoney(settleTarget.totalAmount, currency)} • Previously Paid: {formatMoney(prevPaid, currency)}
                </Typography>
              )}
              <Typography variant="h6" fontWeight={800} color="primary" sx={{ mt: 0.5 }}>
                Remaining Due: {formatMoney(remainingDue, currency)}
              </Typography>
            </Box>

            <TextField
              select
              label="Payment Method"
              value={settleMethod}
              onChange={(e) => setSettleMethod(e.target.value as PaymentMethod)}
            >
              <MenuItem value="Cash">Cash</MenuItem>
              <MenuItem value="Online Payment" disabled={!onlinePaymentEnabled}>
                Online Payment {!onlinePaymentEnabled ? '(No Active Gateway)' : ''}
              </MenuItem>
            </TextField>

            {settleMethod === 'Cash' ? (
              <>
                <MoneyField
                  label="Payment Amount"
                  value={settleReceived}
                  onChange={(val) => setSettleReceived(val)}
                />
                {settleReceived > 0 && settleReceived < remainingDue && (
                  <Typography variant="body2" color="warning.main" fontWeight={600}>
                    Status after payment: Partially Paid (Remaining: {formatMoney(remainingDue - settleReceived, currency)})
                  </Typography>
                )}
                {settleReceived >= remainingDue && (
                  <Typography variant="body2" color="success.main" fontWeight={600}>
                    Status after payment: Fully Paid • Change Returned: {formatMoney(settleReceived - remainingDue, currency)}
                  </Typography>
                )}
              </>
            ) : (
              <TextField
                label="Payment Gateway Reference"
                value={settleReference}
                onChange={(e) => setSettleReference(e.target.value)}
              />
            )}
          </DialogContent>
          );
        })()}
        <DialogActions>
          <Button onClick={() => setSettleTarget(null)} disabled={settling}>
            Cancel
          </Button>
          <Button
            variant="contained"
            color="success"
            startIcon={<Payments />}
            onClick={handleConfirmSettle}
            disabled={settling}
          >
            {settling ? 'Processing...' : 'Confirm & Mark Paid'}
          </Button>
        </DialogActions>
      </Dialog>

      <HalfA4ReceiptDialog receipt={receiptData} onClose={() => setReceiptData(null)} />
    </Box>
  );
};
