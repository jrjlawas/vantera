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
import { Download, Print } from '@mui/icons-material';
import { useQuery } from '@tanstack/react-query';
import { getOperationalSummaryReport } from '@/services/operations/governanceService';
import { useAuthStore } from '@/stores/authStore';
import { useUiStore } from '@/stores/uiStore';
import { formatMoney } from '@/utils/currency';

export const ReportsPage: React.FC = () => {
  const { profile, getDataScope } = useAuthStore();
  const { businessProfile } = useUiStore();
  const currency = businessProfile.currency || 'USD';
  const scope = getDataScope('reports', 'operational', 'View');

  const { data, isLoading } = useQuery({
    queryKey: ['operational-report', profile?.uid, scope],
    queryFn: async () => getOperationalSummaryReport(scope, profile!),
    enabled: Boolean(profile),
  });

  const handleExportJson = () => {
    if (!data) return;
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vantera-operational-report-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 2 }}>
        <Box>
          <Typography variant="h5" fontWeight={700}>
            Operational Reports &amp; Analytics
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Backend-aggregated reports honoring RBAC, data scopes, and field-level sensitivity policies.
          </Typography>
        </Box>
        <Box sx={{ display: 'flex', gap: 1 }}>
          <Button variant="outlined" startIcon={<Print />} onClick={() => window.print()}>
            Print Report
          </Button>
          <Button variant="contained" startIcon={<Download />} onClick={handleExportJson} disabled={!data}>
            Export JSON
          </Button>
        </Box>
      </Box>

      {isLoading && <LinearProgress />}

      {data && (
        <Grid container spacing={2.5}>
          <Grid size={{ xs: 12, md: 6 }}>
            <Card>
              <CardContent sx={{ p: 3 }}>
                <Typography variant="h6" fontWeight={700}>
                  Work Requests ({data.workRequests.total})
                </Typography>
                <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, mt: 2 }}>
                  {Object.entries(data.workRequests.byStatus).map(([k, v]) => (
                    <Chip key={k} label={`${k}: ${v}`} variant="outlined" />
                  ))}
                </Box>
              </CardContent>
            </Card>
          </Grid>

          <Grid size={{ xs: 12, md: 6 }}>
            <Card>
              <CardContent sx={{ p: 3 }}>
                <Typography variant="h6" fontWeight={700}>
                  Work Orders ({data.workOrders.total}) — {formatMoney(data.workOrders.totalCost, currency)}
                </Typography>
                <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, mt: 2 }}>
                  {Object.entries(data.workOrders.byStatus).map(([k, v]) => (
                    <Chip key={k} label={`${k}: ${v}`} color="secondary" variant="outlined" />
                  ))}
                </Box>
              </CardContent>
            </Card>
          </Grid>

          <Grid size={{ xs: 12, md: 6 }}>
            <Card>
              <CardContent sx={{ p: 3 }}>
                <Typography variant="h6" fontWeight={700}>
                  Payments &amp; Reconciliation
                </Typography>
                <Typography variant="h4" fontWeight={700} color="primary" sx={{ mt: 1 }}>
                  {formatMoney(data.payments.totalPaid, currency)}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  Across {data.payments.totalTransactions} recorded payment transactions
                </Typography>
              </CardContent>
            </Card>
          </Grid>

          <Grid size={{ xs: 12, md: 6 }}>
            <Card>
              <CardContent sx={{ p: 3 }}>
                <Typography variant="h6" fontWeight={700}>
                  Asset Fleet ({data.assets.total})
                </Typography>
                <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, mt: 2 }}>
                  {Object.entries(data.assets.byStatus).map(([k, v]) => (
                    <Chip key={k} label={`${k}: ${v}`} variant="outlined" />
                  ))}
                </Box>
              </CardContent>
            </Card>
          </Grid>
        </Grid>
      )}
    </Box>
  );
};
