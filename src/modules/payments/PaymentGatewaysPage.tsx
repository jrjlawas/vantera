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
  FormControlLabel,
  IconButton,
  MenuItem,
  Switch,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { Add, Edit, NetworkCheck } from '@mui/icons-material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { collection, doc, getDocs, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { db } from '@/services/firebase/config';
import { recordAuditLog } from '@/services/operations/auditService';
import { useAuthStore } from '@/stores/authStore';
import { PaymentGatewayConfig } from '@/types/work';

const EMPTY_FORM = {
  gatewayName: '',
  providerType: 'HTTP_API' as 'HTTP_API' | 'HOSTED_CHECKOUT',
  apiBaseUrl: 'https://api.example-gateway.com',
  endpoint: '/v1/payments',
  authenticationType: 'BEARER' as 'NONE' | 'API_KEY' | 'BEARER' | 'BASIC',
  merchantId: '',
  currency: 'USD',
  environment: 'Sandbox' as 'Sandbox' | 'Production',
  enabled: false,
  apiCredential: '',
  webhookSecret: '',
};

export const PaymentGatewaysPage: React.FC = () => {
  const queryClient = useQueryClient();
  const { profile, hasPermission } = useAuthStore();
  const canManage = hasPermission('payments', 'gateways', 'Manage');

  const [open, setOpen] = useState(false);
  const [editingGateway, setEditingGateway] = useState<PaymentGatewayConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);

  const { data: gateways = [] } = useQuery({
    queryKey: ['payment-gateways'],
    queryFn: async () => {
      const snap = await getDocs(collection(db, 'paymentGatewayConfigurations'));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as PaymentGatewayConfig);
    },
  });

  const openCreate = () => {
    setEditingGateway(null);
    setError(null);
    setForm(EMPTY_FORM);
    setOpen(true);
  };

  const openEdit = (gw: PaymentGatewayConfig) => {
    setEditingGateway(gw);
    setError(null);
    setForm({
      gatewayName: gw.gatewayName,
      providerType: gw.providerType,
      apiBaseUrl: gw.apiBaseUrl,
      endpoint: gw.endpoint,
      authenticationType: gw.authenticationType,
      merchantId: gw.merchantId,
      currency: gw.currency,
      environment: gw.environment,
      enabled: gw.enabled,
      apiCredential: '',
      webhookSecret: '',
    });
    setOpen(true);
  };

  const handleSave = async () => {
    if (!profile) return;
    setError(null);
    try {
      const targetRef = editingGateway
        ? doc(db, 'paymentGatewayConfigurations', editingGateway.id)
        : doc(collection(db, 'paymentGatewayConfigurations'));

      await setDoc(
        targetRef,
        {
          id: targetRef.id,
          gatewayName: form.gatewayName.trim(),
          providerType: form.providerType,
          apiBaseUrl: form.apiBaseUrl.trim(),
          endpoint: form.endpoint.trim(),
          authenticationType: form.authenticationType,
          merchantId: form.merchantId.trim(),
          currency: form.currency.trim().toUpperCase(),
          environment: form.environment,
          enabled: form.enabled,
          updatedAt: serverTimestamp(),
          updatedBy: profile.uid,
        },
        { merge: true },
      );

      await recordAuditLog({
        actorUid: profile.uid,
        actorName: `${profile.firstName} ${profile.lastName}`,
        action: editingGateway ? 'UPDATE' : 'CREATE',
        module: 'Payments',
        feature: 'Gateway Settings',
        targetRecordId: targetRef.id,
        targetDisplayName: form.gatewayName.trim(),
        description: `${editingGateway ? 'Updated' : 'Created'} payment gateway "${form.gatewayName.trim()}" (${form.environment}, enabled=${form.enabled})`,
      });

      await queryClient.invalidateQueries({ queryKey: ['payment-gateways'] });
      await queryClient.invalidateQueries({ queryKey: ['active-payment-gateways'] });
      setOpen(false);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save gateway.');
    }
  };

  const handleToggleEnabled = async (gw: PaymentGatewayConfig) => {
    if (!profile) return;
    const nextEnabled = !gw.enabled;
    await updateDoc(doc(db, 'paymentGatewayConfigurations', gw.id), {
      enabled: nextEnabled,
      updatedAt: serverTimestamp(),
      updatedBy: profile.uid,
    });
    await recordAuditLog({
      actorUid: profile.uid,
      actorName: `${profile.firstName} ${profile.lastName}`,
      action: 'STATUS_CHANGE',
      module: 'Payments',
      feature: 'Gateway Settings',
      targetRecordId: gw.id,
      targetDisplayName: gw.gatewayName,
      description: `${nextEnabled ? 'Enabled' : 'Disabled'} payment gateway "${gw.gatewayName}"`,
      previousValues: { enabled: gw.enabled },
      newValues: { enabled: nextEnabled },
    });
    await queryClient.invalidateQueries({ queryKey: ['payment-gateways'] });
    await queryClient.invalidateQueries({ queryKey: ['active-payment-gateways'] });
  };

  const handleTest = async (_gatewayId: string) => {
    setTestResult(
      'Gateway configuration saved. External server-to-server handshake requires a configured webhook/API endpoint.',
    );
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <Box>
          <Typography variant="h5" fontWeight={700}>
            Payment Gateway Settings
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Provider-independent online payment configuration. Online Payment in Service Counter activates when at least one gateway is enabled.
          </Typography>
        </Box>
        {canManage && (
          <Button variant="contained" startIcon={<Add />} onClick={openCreate}>
            Add Gateway
          </Button>
        )}
      </Box>

      {testResult && <Alert severity="info">{testResult}</Alert>}

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, gap: 2 }}>
        {gateways.map((gw) => (
          <Card key={gw.id} sx={{ opacity: gw.enabled ? 1 : 0.78 }}>
            <CardContent sx={{ p: 2.5, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1 }}>
                <Typography variant="subtitle1" fontWeight={700} noWrap>
                  {gw.gatewayName}
                </Typography>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, flexShrink: 0 }}>
                  <Chip
                    size="small"
                    label={gw.enabled ? 'Enabled' : 'Disabled'}
                    color={gw.enabled ? 'success' : 'default'}
                  />
                  {canManage && (
                    <>
                      <Tooltip title={gw.enabled ? 'Disable Gateway' : 'Enable Gateway'}>
                        <Switch size="small" checked={gw.enabled} onChange={() => handleToggleEnabled(gw)} />
                      </Tooltip>
                      <Tooltip title="Edit Gateway">
                        <IconButton size="small" onClick={() => openEdit(gw)}>
                          <Edit fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    </>
                  )}
                </Box>
              </Box>
              <Typography variant="body2" color="text.secondary">
                {gw.providerType} • {gw.environment} • {gw.currency}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                Endpoint: {gw.apiBaseUrl}
                {gw.endpoint}
              </Typography>
              <Box sx={{ display: 'flex', gap: 1 }}>
                <Button size="small" variant="outlined" startIcon={<NetworkCheck />} onClick={() => handleTest(gw.id)}>
                  Test Connection
                </Button>
              </Box>
            </CardContent>
          </Card>
        ))}
        {gateways.length === 0 && (
          <Alert severity="info">
            No payment gateway configured. Cash payments remain active in Service Counter; Online Payment is automatically disabled.
          </Alert>
        )}
      </Box>

      <Dialog open={open} onClose={() => setOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>
          {editingGateway ? `Edit Gateway: ${editingGateway.gatewayName}` : 'Configure Payment Gateway'}
        </DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: '12px !important' }}>
          {error && <Alert severity="error">{error}</Alert>}
          <TextField
            label="Gateway Name"
            value={form.gatewayName}
            onChange={(e) => setForm({ ...form, gatewayName: e.target.value })}
            required
          />
          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 2 }}>
            <TextField
              select
              label="Provider Type"
              value={form.providerType}
              onChange={(e) => setForm({ ...form, providerType: e.target.value as 'HTTP_API' | 'HOSTED_CHECKOUT' })}
            >
              <MenuItem value="HTTP_API">HTTP API</MenuItem>
              <MenuItem value="HOSTED_CHECKOUT">Hosted Checkout</MenuItem>
            </TextField>
            <TextField
              select
              label="Environment"
              value={form.environment}
              onChange={(e) => setForm({ ...form, environment: e.target.value as 'Sandbox' | 'Production' })}
            >
              <MenuItem value="Sandbox">Sandbox</MenuItem>
              <MenuItem value="Production">Production</MenuItem>
            </TextField>
          </Box>
          <TextField
            label="API Base URL (HTTPS)"
            value={form.apiBaseUrl}
            onChange={(e) => setForm({ ...form, apiBaseUrl: e.target.value })}
            required
          />
          <TextField
            label="Endpoint Path"
            value={form.endpoint}
            onChange={(e) => setForm({ ...form, endpoint: e.target.value })}
            required
          />
          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 2 }}>
            <TextField
              label="Merchant / Account ID"
              value={form.merchantId}
              onChange={(e) => setForm({ ...form, merchantId: e.target.value })}
              required
            />
            <TextField
              label="Currency (3-letter)"
              value={form.currency}
              onChange={(e) => setForm({ ...form, currency: e.target.value })}
            />
          </Box>
          <TextField
            label="API Credential / Secret Key"
            type="password"
            value={form.apiCredential}
            onChange={(e) => setForm({ ...form, apiCredential: e.target.value })}
          />
          <TextField
            label="Webhook Signing Secret"
            type="password"
            value={form.webhookSecret}
            onChange={(e) => setForm({ ...form, webhookSecret: e.target.value })}
          />
          <FormControlLabel
            control={<Switch checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />}
            label="Enable Gateway for Online Payments"
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)}>Cancel</Button>
          <Button variant="contained" onClick={handleSave} disabled={!form.gatewayName.trim() || !form.merchantId.trim()}>
            {editingGateway ? 'Save Changes' : 'Save Gateway'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};
