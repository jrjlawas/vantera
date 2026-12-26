import React from 'react';
import {
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Grid2 as Grid,
  LinearProgress,
  Typography,
} from '@mui/material';
import {
  Assignment,
  Engineering,
  Storefront,
  Inventory2,
  Payments,
  Chat,
  Add,
} from '@mui/icons-material';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { getOperationalSummaryReport } from '@/services/operations/governanceService';
import { useAuthStore } from '@/stores/authStore';
import { useUiStore } from '@/stores/uiStore';
import { formatMoney } from '@/utils/currency';

export const DashboardPage: React.FC = () => {
  const navigate = useNavigate();
  const { profile, hasPermission, getDataScope } = useAuthStore();
  const { businessProfile } = useUiStore();
  const currency = businessProfile.currency || 'USD';

  const canViewReports = hasPermission('reports', 'operational', 'View');
  const scope = getDataScope('reports', 'operational', 'View');

  const { data, isLoading } = useQuery({
    queryKey: ['dashboard-summary', profile?.uid, scope],
    queryFn: async () => getOperationalSummaryReport(scope, profile!),
    enabled: canViewReports && Boolean(profile),
  });

  const kpis = [
    {
      label: 'Work Requests',
      value: data?.workRequests.total ?? 0,
      icon: <Assignment color="primary" />,
      path: '/work-requests',
      visible: hasPermission('work_requests', 'requests', 'View'),
    },
    {
      label: 'Work Orders',
      value: data?.workOrders.total ?? 0,
      icon: <Engineering color="primary" />,
      path: '/work-orders',
      visible: hasPermission('work_orders', 'orders', 'View'),
    },
    {
      label: 'Collected Payments',
      value: formatMoney(data?.payments.totalPaid ?? 0, currency),
      icon: <Payments color="primary" />,
      path: '/service-counter',
      visible: hasPermission('payments', 'transactions', 'View'),
    },
    {
      label: 'Managed Assets',
      value: data?.assets.total ?? 0,
      icon: <Inventory2 color="primary" />,
      path: '/assets',
      visible: hasPermission('asset_management', 'assets', 'View'),
    },
  ].filter((k) => k.visible);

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

      {isLoading && <LinearProgress />}

      <Grid container spacing={2.5}>
        {kpis.map((kpi) => (
          <Grid key={kpi.label} size={{ xs: 12, sm: 6, lg: 3 }}>
            <Card
              onClick={() => navigate(kpi.path)}
              sx={{
                cursor: 'pointer',
                transition: 'transform 0.15s ease',
                '&:hover': { transform: 'translateY(-2px)' },
              }}
            >
              <CardContent sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', p: 2.5 }}>
                <Box>
                  <Typography variant="caption" color="text.secondary" fontWeight={600}>
                    {kpi.label}
                  </Typography>
                  <Typography variant="h4" fontWeight={700} sx={{ mt: 0.5 }}>
                    {kpi.value}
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
                  {kpi.icon}
                </Box>
              </CardContent>
            </Card>
          </Grid>
        ))}
      </Grid>

      <Grid container spacing={2.5}>
        <Grid size={{ xs: 12, md: 6 }}>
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
        </Grid>

        <Grid size={{ xs: 12, md: 6 }}>
          <Card sx={{ height: '100%' }}>
            <CardContent sx={{ p: 3 }}>
              <Typography variant="h6" fontWeight={700} gutterBottom>
                Work Order Execution Summary
              </Typography>
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, mt: 2 }}>
                {data && Object.keys(data.workOrders.byStatus).length > 0 ? (
                  Object.entries(data.workOrders.byStatus).map(([status, count]) => (
                    <Chip key={status} label={`${status}: ${count}`} color="secondary" variant="outlined" />
                  ))
                ) : (
                  <Typography variant="body2" color="text.secondary">
                    No work orders recorded yet.
                  </Typography>
                )}
              </Box>
              {data && (
                <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
                  Total Tracked Execution Cost: <strong>{formatMoney(data.workOrders.totalCost, currency)}</strong>
                </Typography>
              )}
            </CardContent>
          </Card>
        </Grid>
      </Grid>
    </Box>
  );
};
