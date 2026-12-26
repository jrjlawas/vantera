import React, { useState } from 'react';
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
import { Add, Payments, Storefront, DeleteOutline } from '@mui/icons-material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { collection, doc, getDoc, getDocs, limit, orderBy, query, where } from 'firebase/firestore';
import { db } from '@/services/firebase/config';
import {
  createServiceCounterTransaction,
  regenerateReceiptForRecord,
  settleServiceCounterPayment,
} from '@/services/operations/workService';
import { PaymentMethod, ServiceCounterTransaction, WorkRequestCategory } from '@/types/work';
import { DynamicFieldDefinition, DynamicFormVersion } from '@/types/dynamicFields';
import { DynamicFormRenderer } from '@/components/forms/DynamicFormRenderer';
import { HalfA4ReceiptDialog, ReceiptViewData } from '@/components/dialogs/HalfA4ReceiptDialog';
import { useAuthStore } from '@/stores/authStore';
import { useUiStore } from '@/stores/uiStore';
import { formatMoney, getCurrencySymbol } from '@/utils/currency';

export const ServiceCounterPage: React.FC = () => {
  const queryClient = useQueryClient();
  const { profile } = useAuthStore();
  const { businessProfile } = useUiStore();
  const currency = businessProfile.currency || 'USD';
  const sym = getCurrencySymbol(currency);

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

  const createInitialForm = (defaultCategoryId = '') => ({
    customerType: 'Individual' as 'Individual' | 'Company',
    customerName: '',
    companyName: '',
    contactNumber: '',
    emailAddress: '',
    customerReferenceNumber: '',
    serviceItems: [
      {
        id: crypto.randomUUID(),
        categoryId: defaultCategoryId,
        title: '',
        description: '',
        serviceFee: 0,
        dynamicData: {} as Record<string, unknown>,
      },
    ],
    serviceFee: 0,
    discount: 0,
    paymentMethod: 'Cash' as PaymentMethod,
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
  const computedItemsFee = form.serviceItems.reduce((sum, it) => sum + Number(it.serviceFee || 0), 0);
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
    setForm((prev) => ({
      ...prev,
      serviceItems: [
        ...prev.serviceItems,
        {
          id: crypto.randomUUID(),
          categoryId: categories[0]?.id || '',
          title: '',
          description: '',
          serviceFee: 0,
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
    setSettleTarget(tx);
    setSettleMethod('Cash');
    setSettleReceived(tx.totalAmount);
    setSettleReference('');
    setError(null);
  };

  const handleConfirmSettle = async () => {
    if (!settleTarget || !profile) return;
    setError(null);
    setSettling(true);
    try {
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

      // Generate updated Half-A4 Paid receipt
      const receipt = await regenerateReceiptForRecord(
        { type: 'workRequest', recordId: settled.workRequestId },
        profile,
      );
      setReceiptData({
        ...receipt,
        referenceNumber: settled.transactionNumber,
        paymentMethod: settled.paymentMethod,
        paymentStatus: 'Paid',
        changeAmount: settled.changeAmount,
      });
      setSettleTarget(null);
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
      const normalizedItems = form.serviceItems.map((it) => ({
        ...it,
        categoryId: it.categoryId || categories[0]?.id || '',
      }));
      const firstItem = normalizedItems[0];
      const res = await createServiceCounterTransaction(
        {
          customerType: form.customerType,
          customerName: form.customerName,
          companyName: form.companyName,
          contactNumber: form.contactNumber,
          emailAddress: form.emailAddress,
          categoryId: firstItem.categoryId,
          title: firstItem.title,
          description: firstItem.description,
          dynamicData: firstItem.dynamicData,
          serviceItems: normalizedItems,
          serviceFee: effectiveServiceFee,
          discount: form.discount,
          paymentMethod: form.paymentMethod,
          amountReceived: form.amountReceived,
          paymentReference: form.paymentReference,
          idempotencyKey,
        },
        profile,
      );

      const trackingUrl = `${window.location.origin}/track/${res.publicTrackingToken}`;
      setReceiptData({
        referenceNumber: res.transactionNumber,
        workRequestNumber: res.workRequestNumber,
        customerName: form.customerName,
        totalAmount: res.totalAmount,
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
      setForm(createInitialForm(categories[0]?.id || ''));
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
      <Box>
        <Typography variant="h5" fontWeight={700}>
          Service Counter
        </Typography>
        <Typography variant="body2" color="text.secondary">
          Walk-in customer intake, Cash &amp; Online payment processing, linked Work Request creation, and QR receipting.
        </Typography>
      </Box>

      {error && <Alert severity="error">{error}</Alert>}

      <Grid container spacing={3}>
        <Grid size={{ xs: 12, lg: 7 }}>
          <Card component="form" onSubmit={handleSubmit}>
            <CardContent sx={{ p: 3, display: 'flex', flexDirection: 'column', gap: 2.5 }}>
              <Typography variant="h6" fontWeight={700}>
                1. Walk-In Customer Information
              </Typography>
              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2 }}>
                <TextField
                  select
                  label="Customer Type"
                  value={form.customerType}
                  onChange={(e) => setForm({ ...form, customerType: e.target.value as 'Individual' | 'Company' })}
                >
                  <MenuItem value="Individual">Individual</MenuItem>
                  <MenuItem value="Company">Company</MenuItem>
                </TextField>
                <TextField
                  label="Customer Name"
                  required
                  value={form.customerName}
                  onChange={(e) => setForm({ ...form, customerName: e.target.value })}
                />
                {form.customerType === 'Company' && (
                  <TextField
                    label="Company Name"
                    required
                    value={form.companyName}
                    onChange={(e) => setForm({ ...form, companyName: e.target.value })}
                  />
                )}
                <TextField
                  label="Contact Number"
                  required
                  value={form.contactNumber}
                  onChange={(e) => setForm({ ...form, contactNumber: e.target.value })}
                />
                <TextField
                  label="Email Address (Optional)"
                  type="email"
                  value={form.emailAddress}
                  onChange={(e) => setForm({ ...form, emailAddress: e.target.value })}
                />
              </Box>

              <Divider />

              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <Typography variant="h6" fontWeight={700}>
                  2. Service Request Details (Shared Form Config)
                </Typography>
                <Button size="small" variant="outlined" startIcon={<Add />} onClick={addServiceItem}>
                  Add Service Item
                </Button>
              </Box>

              {form.serviceItems.map((item, idx) => (
                <Box
                  key={item.id}
                  sx={{ p: 2, borderRadius: 2, border: '1px solid', borderColor: 'divider', display: 'flex', flexDirection: 'column', gap: 2 }}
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

                  <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '2fr 1fr' }, gap: 2 }}>
                    <TextField
                      select
                      label="Service Category"
                      value={item.categoryId || categories[0]?.id || ''}
                      onChange={(e) => updateServiceItem(item.id, { categoryId: e.target.value })}
                      required
                    >
                      {categories
                        .filter((c) => c.isActive)
                        .map((c) => (
                          <MenuItem key={c.id} value={c.id}>
                            {c.name}
                          </MenuItem>
                        ))}
                    </TextField>
                    <TextField
                      label={`Item Fee (${sym.trim()})`}
                      type="number"
                      value={item.serviceFee}
                      onChange={(e) => updateServiceItem(item.id, { serviceFee: Number(e.target.value) })}
                    />
                  </Box>

                  <TextField
                    label="Service Summary / Title"
                    required
                    value={item.title}
                    onChange={(e) => updateServiceItem(item.id, { title: e.target.value })}
                  />
                  <TextField
                    label="Details"
                    required
                    multiline
                    rows={2}
                    value={item.description}
                    onChange={(e) => updateServiceItem(item.id, { description: e.target.value })}
                  />

                  <DynamicFormRenderer
                    formVersion={wrFormConfig}
                    fieldDefinitions={fieldDefs}
                    values={item.dynamicData}
                    onChange={(dynamicData) => updateServiceItem(item.id, { dynamicData })}
                  />
                </Box>
              ))}

              <Divider />

              <Typography variant="h6" fontWeight={700}>
                3. Fee &amp; Payment
              </Typography>
              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr 1fr' }, gap: 2 }}>
                <TextField
                  label={`Service Fee (${sym.trim()})`}
                  type="number"
                  value={effectiveServiceFee}
                  InputProps={{ readOnly: form.serviceItems.length > 1 || computedItemsFee > 0 }}
                  onChange={(e) => setForm({ ...form, serviceFee: Number(e.target.value) })}
                />
                <TextField
                  label={`Discount (${sym.trim()})`}
                  type="number"
                  value={form.discount}
                  onChange={(e) => setForm({ ...form, discount: Number(e.target.value) })}
                />
                <TextField
                  label={`Total Due (${sym.trim()})`}
                  value={totalAmount.toFixed(2)}
                  InputProps={{ readOnly: true }}
                />
              </Box>

              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2 }}>
                <TextField
                  select
                  label="Payment Method"
                  value={form.paymentMethod}
                  onChange={(e) => setForm({ ...form, paymentMethod: e.target.value as PaymentMethod })}
                >
                  <MenuItem value="Cash">Cash (Always Available)</MenuItem>
                  <MenuItem value="Online Payment" disabled={!onlinePaymentEnabled}>
                    Online Payment {!onlinePaymentEnabled ? '(No Active Gateway)' : ''}
                  </MenuItem>
                </TextField>

                {form.paymentMethod === 'Cash' ? (
                  <TextField
                    label={`Cash Received (${sym.trim()})`}
                    type="number"
                    value={form.amountReceived}
                    onChange={(e) => setForm({ ...form, amountReceived: Number(e.target.value) })}
                  />
                ) : (
                  <TextField
                    label="Gateway Reference"
                    value={form.paymentReference}
                    onChange={(e) => setForm({ ...form, paymentReference: e.target.value })}
                  />
                )}
              </Box>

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
                  label={`Unpaid / Pending (${recentTransactions.filter((t) => t.paymentStatus !== 'Paid').length})`}
                  value="unpaid"
                />
              </Tabs>
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, mt: 2 }}>
                {recentTransactions
                  .filter((tx) => (txFilter === 'unpaid' ? tx.paymentStatus !== 'Paid' : true))
                  .map((tx) => (
                    <Box
                      key={tx.id}
                      sx={{
                        p: 1.5,
                        borderRadius: 1.5,
                        border: '1px solid',
                        borderColor: 'divider',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 1,
                      }}
                    >
                      <Box sx={{ minWidth: 0 }}>
                        <Typography variant="subtitle2" fontWeight={700} noWrap>
                          {tx.transactionNumber} → {tx.linkedWorkRequestNumber}
                        </Typography>
                        <Typography variant="caption" color="text.secondary" noWrap display="block">
                          {tx.customerName} • {formatMoney(tx.totalAmount, currency)} ({tx.paymentMethod})
                        </Typography>
                      </Box>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexShrink: 0 }}>
                        <Chip
                          size="small"
                          label={tx.paymentStatus}
                          color={tx.paymentStatus === 'Paid' ? 'success' : 'warning'}
                        />
                        {tx.paymentStatus !== 'Paid' && tx.status === 'Active' && (
                          <Button
                            size="small"
                            variant="contained"
                            color="success"
                            startIcon={<Payments />}
                            onClick={() => openSettleDialog(tx)}
                          >
                            Pay Now
                          </Button>
                        )}
                      </Box>
                    </Box>
                  ))}
                {recentTransactions.filter((tx) => (txFilter === 'unpaid' ? tx.paymentStatus !== 'Paid' : true)).length === 0 && (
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
        <DialogTitle>Settle Unpaid Transaction</DialogTitle>
        {settleTarget && (
          <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: '12px !important' }}>
            <Box sx={{ p: 1.5, borderRadius: 1.5, bgcolor: 'action.hover' }}>
              <Typography variant="subtitle2" fontWeight={700}>
                {settleTarget.transactionNumber} ({settleTarget.linkedWorkRequestNumber})
              </Typography>
              <Typography variant="body2" color="text.secondary">
                Customer: {settleTarget.customerName}
              </Typography>
              <Typography variant="h6" fontWeight={800} color="primary" sx={{ mt: 0.5 }}>
                Amount Due: {formatMoney(settleTarget.totalAmount, currency)}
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
                <TextField
                  label={`Cash Received (${sym.trim()})`}
                  type="number"
                  value={settleReceived}
                  onChange={(e) => setSettleReceived(Number(e.target.value))}
                />
                {settleReceived >= settleTarget.totalAmount && (
                  <Typography variant="body2" color="success.main" fontWeight={600}>
                    Change Returned: {formatMoney(settleReceived - settleTarget.totalAmount, currency)}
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
        )}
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
