import React, { useState } from 'react';
import {
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Divider,
  Grid2 as Grid,
  LinearProgress,
  MenuItem,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { Download, Print, TrendingDown, TrendingFlat, TrendingUp } from '@mui/icons-material';
import { useQuery } from '@tanstack/react-query';
import { getOperationalSummaryReport } from '@/services/operations/governanceService';
import { useAuthStore } from '@/stores/authStore';
import { useUiStore } from '@/stores/uiStore';
import { formatMoney } from '@/utils/currency';

type DatePreset = '7d' | '30d' | '90d' | 'ytd' | 'all' | 'custom';

function getPresetDates(preset: DatePreset): { startDate: string; endDate: string } {
  const today = new Date();
  const end = today.toISOString().slice(0, 10);
  if (preset === 'all') return { startDate: '', endDate: '' };
  if (preset === 'ytd') return { startDate: `${today.getFullYear()}-01-01`, endDate: end };
  const days = preset === '7d' ? 7 : preset === '90d' ? 90 : 30;
  const start = new Date(today.getTime() - days * 86_400_000).toISOString().slice(0, 10);
  return { startDate: start, endDate: end };
}

function formatResolutionHours(hours: number | null): string {
  if (hours === null) return 'N/A';
  if (hours < 24) return `${hours.toFixed(1)} hrs`;
  const days = Math.floor(hours / 24);
  const remHours = Number((hours % 24).toFixed(1));
  return `${days}d ${remHours}h`;
}

export const ReportsPage: React.FC = () => {
  const { profile, getDataScope } = useAuthStore();
  const { businessProfile } = useUiStore();
  const currency = businessProfile.currency || 'USD';
  const scope = getDataScope('reports', 'operational', 'View');

  const [preset, setPreset] = useState<DatePreset>('30d');
  const [startDate, setStartDate] = useState(() => getPresetDates('30d').startDate);
  const [endDate, setEndDate] = useState(() => getPresetDates('30d').endDate);

  const handlePresetChange = (nextPreset: DatePreset) => {
    setPreset(nextPreset);
    if (nextPreset !== 'custom') {
      const range = getPresetDates(nextPreset);
      setStartDate(range.startDate);
      setEndDate(range.endDate);
    }
  };

  const { data, isLoading } = useQuery({
    queryKey: ['operational-report', profile?.uid, scope, startDate, endDate],
    queryFn: async () =>
      getOperationalSummaryReport(scope, profile!, {
        startDate: startDate || undefined,
        endDate: endDate || undefined,
      }),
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

  const handleExportCsv = () => {
    if (!data) return;
    const header = 'Date,WorkRequests,WorkOrders,Revenue,ExecutionCost\n';
    const rows = data.dailyBuckets
      .map((b) => `${b.date},${b.requests},${b.workOrders},${b.revenue.toFixed(2)},${b.cost.toFixed(2)}`)
      .join('\n');
    const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vantera-daily-analytics-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Box id="vantera-operational-report" sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
      {/* Print-only A4 Report Header */}
      <Box
        className="print-only-header"
        sx={{
          display: 'none',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          borderBottom: '2px solid #0F172A',
          pb: 1.5,
          mb: 1,
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
          {businessProfile.businessLogo && (
            <img
              src={businessProfile.businessLogo}
              alt={businessProfile.businessName || 'VANTERA'}
              style={{ maxHeight: 40, maxWidth: 110, objectFit: 'contain' }}
            />
          )}
          <Box>
            <Typography variant="h6" fontWeight={800} sx={{ color: '#0F172A', lineHeight: 1.15 }}>
              {businessProfile.businessName || 'VANTERA'}
            </Typography>
            <Typography variant="subtitle2" fontWeight={700} sx={{ color: '#334155' }}>
              Operational Reports &amp; Analytics
            </Typography>
          </Box>
        </Box>
        <Box sx={{ textAlign: 'right' }}>
          <Typography variant="caption" display="block" sx={{ color: '#0F172A', fontWeight: 700 }}>
            Period: {startDate || endDate ? `${startDate || 'Start'} to ${endDate || 'Present'}` : 'All Time'}
          </Typography>
          <Typography variant="caption" display="block" sx={{ color: '#475569' }}>
            Scope: {data?.scopeApplied ?? scope ?? 'All Records'}
          </Typography>
          <Typography variant="caption" display="block" sx={{ color: '#475569' }}>
            Generated: {new Date().toLocaleString()}
            {profile ? ` • By ${profile.firstName} ${profile.lastName}` : ''}
          </Typography>
        </Box>
      </Box>

      <Box className="no-print" sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 2 }}>
        <Box>
          <Typography variant="h5" fontWeight={700}>
            Operational Reports &amp; Analytics
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Date-filtered performance analytics, category breakdowns, and 30-day operational forecasting.
          </Typography>
        </Box>
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
          <Button variant="outlined" startIcon={<Print />} onClick={() => window.print()} disabled={!data}>
            Print A4
          </Button>
          <Button variant="outlined" startIcon={<Download />} onClick={handleExportCsv} disabled={!data}>
            Export CSV
          </Button>
          <Button variant="contained" startIcon={<Download />} onClick={handleExportJson} disabled={!data}>
            Export JSON
          </Button>
        </Box>
      </Box>

      {/* Date Filter Bar */}
      <Card className="no-print">
        <CardContent sx={{ p: 2, display: 'flex', gap: 2, flexWrap: 'wrap', alignItems: 'center' }}>
          <TextField
            select
            size="small"
            label="Date Range"
            value={preset}
            onChange={(e) => handlePresetChange(e.target.value as DatePreset)}
            sx={{ minWidth: 170, width: { xs: '100%', sm: 'auto' } }}
          >
            <MenuItem value="7d">Last 7 Days</MenuItem>
            <MenuItem value="30d">Last 30 Days</MenuItem>
            <MenuItem value="90d">Last 90 Days</MenuItem>
            <MenuItem value="ytd">Year to Date</MenuItem>
            <MenuItem value="all">All Time</MenuItem>
            <MenuItem value="custom">Custom Range</MenuItem>
          </TextField>
          <TextField
            size="small"
            label="From Date"
            type="date"
            InputLabelProps={{ shrink: true }}
            value={startDate}
            onChange={(e) => {
              setPreset('custom');
              setStartDate(e.target.value);
            }}
            sx={{ width: { xs: 'calc(50% - 8px)', sm: 'auto' } }}
          />
          <TextField
            size="small"
            label="To Date"
            type="date"
            InputLabelProps={{ shrink: true }}
            value={endDate}
            onChange={(e) => {
              setPreset('custom');
              setEndDate(e.target.value);
            }}
            sx={{ width: { xs: 'calc(50% - 8px)', sm: 'auto' } }}
          />
          <Chip label={`Scope: ${data?.scopeApplied ?? scope ?? 'All Records'}`} size="small" variant="outlined" />
        </CardContent>
      </Card>

      {isLoading && <LinearProgress />}

      {data && (
        <>
          {/* Primary Operational KPIs */}
          <Grid container spacing={2} className="print-kpi-grid">
            <Grid size={{ xs: 6, sm: 4, md: 3 }}>
              <Card sx={{ height: '100%' }}>
                <CardContent sx={{ p: 2.25 }}>
                  <Typography variant="caption" color="text.secondary" fontWeight={600}>
                    Total Work Requests
                  </Typography>
                  <Typography variant="h4" fontWeight={700} sx={{ mt: 0.5 }}>
                    {data.workRequests.total}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    Requests received in period
                  </Typography>
                </CardContent>
              </Card>
            </Grid>
            <Grid size={{ xs: 6, sm: 4, md: 3 }}>
              <Card sx={{ height: '100%' }}>
                <CardContent sx={{ p: 2.25 }}>
                  <Typography variant="caption" color="text.secondary" fontWeight={600}>
                    Total Work Orders
                  </Typography>
                  <Typography variant="h4" fontWeight={700} sx={{ mt: 0.5 }}>
                    {data.workOrders.total}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    Work orders generated
                  </Typography>
                </CardContent>
              </Card>
            </Grid>
            <Grid size={{ xs: 6, sm: 4, md: 3 }}>
              <Card sx={{ height: '100%' }}>
                <CardContent sx={{ p: 2.25 }}>
                  <Typography variant="caption" color="text.secondary" fontWeight={600}>
                    Open Work Orders
                  </Typography>
                  <Typography variant="h4" fontWeight={700} color="info.main" sx={{ mt: 0.5 }}>
                    {data.workOrders.openCount}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    Pending or in progress
                  </Typography>
                </CardContent>
              </Card>
            </Grid>
            <Grid size={{ xs: 6, sm: 4, md: 3 }}>
              <Card sx={{ height: '100%' }}>
                <CardContent sx={{ p: 2.25 }}>
                  <Typography variant="caption" color="text.secondary" fontWeight={600}>
                    Completed Work Orders
                  </Typography>
                  <Typography variant="h4" fontWeight={700} color="success.main" sx={{ mt: 0.5 }}>
                    {data.workOrders.completedCount}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    Successfully completed work
                  </Typography>
                </CardContent>
              </Card>
            </Grid>
            <Grid size={{ xs: 6, sm: 4, md: 3 }}>
              <Card sx={{ height: '100%' }}>
                <CardContent sx={{ p: 2.25 }}>
                  <Typography variant="caption" color="text.secondary" fontWeight={600}>
                    Overdue Work Orders
                  </Typography>
                  <Typography
                    variant="h4"
                    fontWeight={700}
                    color={data.workOrders.overdueCount > 0 ? 'error.main' : 'text.primary'}
                    sx={{ mt: 0.5 }}
                  >
                    {data.workOrders.overdueCount}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    Open WOs past target date
                  </Typography>
                </CardContent>
              </Card>
            </Grid>
            <Grid size={{ xs: 6, sm: 4, md: 3 }}>
              <Card sx={{ height: '100%' }}>
                <CardContent sx={{ p: 2.25 }}>
                  <Typography variant="caption" color="text.secondary" fontWeight={600}>
                    Work Completion Rate
                  </Typography>
                  <Typography variant="h4" fontWeight={700} sx={{ mt: 0.5 }}>
                    {data.workOrders.completionRate}%
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {data.workOrders.completedCount} of {data.workOrders.total} completed
                  </Typography>
                </CardContent>
              </Card>
            </Grid>
            <Grid size={{ xs: 6, sm: 4, md: 3 }}>
              <Card sx={{ height: '100%' }}>
                <CardContent sx={{ p: 2.25 }}>
                  <Typography variant="caption" color="text.secondary" fontWeight={600}>
                    Average Resolution Time
                  </Typography>
                  <Typography variant="h4" fontWeight={700} sx={{ mt: 0.5 }}>
                    {formatResolutionHours(data.workOrders.avgResolutionHours)}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    Creation to completion
                  </Typography>
                </CardContent>
              </Card>
            </Grid>
            <Grid size={{ xs: 6, sm: 4, md: 3 }}>
              <Card sx={{ height: '100%' }}>
                <CardContent sx={{ p: 2.25 }}>
                  <Typography variant="caption" color="text.secondary" fontWeight={600}>
                    SLA Compliance Rate
                  </Typography>
                  <Typography
                    variant="h4"
                    fontWeight={700}
                    color={
                      data.workOrders.slaComplianceRate === null
                        ? 'text.primary'
                        : data.workOrders.slaComplianceRate >= 90
                          ? 'success.main'
                          : data.workOrders.slaComplianceRate >= 75
                            ? 'warning.main'
                            : 'error.main'
                    }
                    sx={{ mt: 0.5 }}
                  >
                    {data.workOrders.slaComplianceRate !== null ? `${data.workOrders.slaComplianceRate}%` : 'N/A'}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {data.workOrders.slaTrackedCount > 0
                      ? `${data.workOrders.slaMetCount}/${data.workOrders.slaTrackedCount} within target`
                      : 'No target dates set'}
                  </Typography>
                </CardContent>
              </Card>
            </Grid>
            <Grid size={{ xs: 6, sm: 6, md: 6 }}>
              <Card sx={{ height: '100%' }}>
                <CardContent sx={{ p: 2.25 }}>
                  <Typography variant="caption" color="text.secondary" fontWeight={600}>
                    Total Operational Cost
                  </Typography>
                  <Typography variant="h4" fontWeight={700} color="primary" sx={{ mt: 0.5 }}>
                    {formatMoney(data.workOrders.totalCost, currency)}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    Total recorded work-related expenses (labor, materials, expenses)
                  </Typography>
                </CardContent>
              </Card>
            </Grid>
            <Grid size={{ xs: 6, sm: 6, md: 6 }}>
              <Card sx={{ height: '100%' }}>
                <CardContent sx={{ p: 2.25 }}>
                  <Typography variant="caption" color="text.secondary" fontWeight={600}>
                    Collected Revenue
                  </Typography>
                  <Typography variant="h4" fontWeight={700} color="success.main" sx={{ mt: 0.5 }}>
                    {formatMoney(data.payments.totalPaid, currency)}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    Paid transactions in selected period ({data.payments.totalTransactions} total tx)
                  </Typography>
                </CardContent>
              </Card>
            </Grid>
          </Grid>

          {/* 30-Day Operational Forecast */}
          <Card sx={{ borderLeft: '4px solid', borderLeftColor: 'primary.main' }}>
            <CardContent sx={{ p: 3 }}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1, mb: 2 }}>
                <Box>
                  <Typography variant="h6" fontWeight={700}>
                    Next 30-Day Operational Forecast
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    Trend-adjusted projection based on {data.forecast.sampleDays} active day(s) in the selected period
                  </Typography>
                </Box>
                <Chip
                  size="small"
                  icon={
                    data.forecast.trendDirection === 'up' ? (
                      <TrendingUp />
                    ) : data.forecast.trendDirection === 'down' ? (
                      <TrendingDown />
                    ) : (
                      <TrendingFlat />
                    )
                  }
                  label={`Trend: ${data.forecast.trendDirection.toUpperCase()}`}
                  color={
                    data.forecast.trendDirection === 'up'
                      ? 'success'
                      : data.forecast.trendDirection === 'down'
                        ? 'warning'
                        : 'default'
                  }
                />
              </Box>
              <Divider sx={{ mb: 2 }} />
              <Grid container spacing={2}>
                <Grid size={{ xs: 6, md: 3 }}>
                  <Typography variant="caption" color="text.secondary">Projected Work Requests</Typography>
                  <Typography variant="h5" fontWeight={700}>{data.forecast.projectedRequests}</Typography>
                  <Typography variant="caption" color="text.secondary">
                    Avg {data.forecast.dailyAvgRequests}/day
                  </Typography>
                </Grid>
                <Grid size={{ xs: 6, md: 3 }}>
                  <Typography variant="caption" color="text.secondary">Projected Work Orders</Typography>
                  <Typography variant="h5" fontWeight={700}>{data.forecast.projectedWorkOrders}</Typography>
                </Grid>
                <Grid size={{ xs: 6, md: 3 }}>
                  <Typography variant="caption" color="text.secondary">Projected Revenue</Typography>
                  <Typography variant="h5" fontWeight={700} color="success.main">
                    {formatMoney(data.forecast.projectedRevenue, currency)}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    Avg {formatMoney(data.forecast.dailyAvgRevenue, currency)}/day
                  </Typography>
                </Grid>
                <Grid size={{ xs: 6, md: 3 }}>
                  <Typography variant="caption" color="text.secondary">Projected Execution Cost</Typography>
                  <Typography variant="h5" fontWeight={700}>
                    {formatMoney(data.forecast.projectedExecutionCost, currency)}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    Avg {formatMoney(data.forecast.dailyAvgCost, currency)}/day
                  </Typography>
                </Grid>
              </Grid>
            </CardContent>
          </Card>

          {/* Department Performance Comparison */}
          <Card>
            <CardContent sx={{ p: 3 }}>
              <Typography variant="h6" fontWeight={700} gutterBottom>
                Department Performance
              </Typography>
              <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1.5 }}>
                Cross-department comparison of request volume, work order completion, SLA compliance, and operational cost
              </Typography>
              <TableContainer>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell>Department</TableCell>
                      <TableCell align="right">Requests</TableCell>
                      <TableCell align="right">Total WOs</TableCell>
                      <TableCell align="right">Open</TableCell>
                      <TableCell align="right">Completed</TableCell>
                      <TableCell align="right">Overdue</TableCell>
                      <TableCell align="right">Completion Rate</TableCell>
                      <TableCell align="right">Avg Resolution</TableCell>
                      <TableCell align="right">SLA Compliance</TableCell>
                      <TableCell align="right">Operational Cost</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {data.byDepartment.map((dept) => (
                      <TableRow key={dept.departmentId}>
                        <TableCell sx={{ fontWeight: 600 }}>{dept.departmentName}</TableCell>
                        <TableCell align="right">{dept.workRequests}</TableCell>
                        <TableCell align="right">{dept.totalWorkOrders}</TableCell>
                        <TableCell align="right">{dept.openWorkOrders}</TableCell>
                        <TableCell align="right">{dept.completedWorkOrders}</TableCell>
                        <TableCell
                          align="right"
                          sx={{ color: dept.overdueWorkOrders > 0 ? 'error.main' : 'inherit', fontWeight: dept.overdueWorkOrders > 0 ? 700 : 400 }}
                        >
                          {dept.overdueWorkOrders}
                        </TableCell>
                        <TableCell align="right">{dept.completionRate}%</TableCell>
                        <TableCell align="right">{formatResolutionHours(dept.avgResolutionHours)}</TableCell>
                        <TableCell align="right">
                          {dept.slaComplianceRate !== null ? `${dept.slaComplianceRate}%` : 'N/A'}
                        </TableCell>
                        <TableCell align="right">{formatMoney(dept.totalCost, currency)}</TableCell>
                      </TableRow>
                    ))}
                    {data.byDepartment.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={10} align="center">
                          No department activity in this date range.
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </TableContainer>
            </CardContent>
          </Card>

          <Grid container spacing={2.5}>
            <Grid size={{ xs: 12, md: 6 }}>
              <Card sx={{ height: '100%' }}>
                <CardContent sx={{ p: 3 }}>
                  <Typography variant="h6" fontWeight={700} gutterBottom>
                    Category Breakdown
                  </Typography>
                  <TableContainer>
                    <Table size="small">
                      <TableHead>
                        <TableRow>
                          <TableCell>Category</TableCell>
                          <TableCell align="right">Requests</TableCell>
                          <TableCell align="right">Work Orders</TableCell>
                          <TableCell align="right">Cost</TableCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {Object.entries(data.byCategory).map(([cat, stats]) => (
                          <TableRow key={cat}>
                            <TableCell>{cat}</TableCell>
                            <TableCell align="right">{stats.requests}</TableCell>
                            <TableCell align="right">{stats.workOrders}</TableCell>
                            <TableCell align="right">{formatMoney(stats.cost, currency)}</TableCell>
                          </TableRow>
                        ))}
                        {Object.keys(data.byCategory).length === 0 && (
                          <TableRow>
                            <TableCell colSpan={4} align="center">
                              No category activity in this date range.
                            </TableCell>
                          </TableRow>
                        )}
                      </TableBody>
                    </Table>
                  </TableContainer>
                </CardContent>
              </Card>
            </Grid>

            <Grid size={{ xs: 12, md: 6 }}>
              <Card sx={{ height: '100%' }}>
                <CardContent sx={{ p: 3, display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <Typography variant="h6" fontWeight={700}>
                    Payments &amp; Asset Status
                  </Typography>
                  <Box>
                    <Typography variant="caption" color="text.secondary" fontWeight={700}>
                      Payments by Method ({data.payments.totalTransactions} tx)
                    </Typography>
                    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, mt: 1 }}>
                      {Object.entries(data.payments.byMethod).map(([m, info]) => (
                        <Chip
                          key={m}
                          label={`${m}: ${info.count} (${formatMoney(info.amount, currency)})`}
                          variant="outlined"
                        />
                      ))}
                    </Box>
                  </Box>
                  <Divider />
                  <Box>
                    <Typography variant="caption" color="text.secondary" fontWeight={700}>
                      Asset Fleet ({data.assets.total})
                    </Typography>
                    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, mt: 1 }}>
                      {Object.entries(data.assets.byStatus).map(([k, v]) => (
                        <Chip key={k} label={`${k}: ${v}`} variant="outlined" />
                      ))}
                    </Box>
                  </Box>
                </CardContent>
              </Card>
            </Grid>
          </Grid>
        </>
      )}
      <style>{`
        @media print {
          @page {
            size: A4 portrait;
            margin: 12mm;
          }
          html, body {
            background: #ffffff !important;
            color: #0f172a !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
            margin: 0 !important;
            padding: 0 !important;
          }
          .MuiDrawer-root,
          .MuiAppBar-root,
          header,
          nav,
          .no-print {
            display: none !important;
          }
          main {
            padding: 0 !important;
            margin: 0 !important;
            max-width: 100% !important;
            width: 100% !important;
          }
          .print-only-header {
            display: flex !important;
          }
          #vantera-operational-report {
            gap: 10px !important;
            width: 100% !important;
          }
          #vantera-operational-report .MuiCard-root {
            background: #ffffff !important;
            color: #0f172a !important;
            border: 1px solid #cbd5e1 !important;
            box-shadow: none !important;
            break-inside: avoid;
            page-break-inside: avoid;
          }
          #vantera-operational-report .MuiCardContent-root {
            padding: 10px 12px !important;
          }
          #vantera-operational-report .print-kpi-grid {
            display: grid !important;
            grid-template-columns: repeat(4, minmax(0, 1fr)) !important;
            gap: 8px !important;
          }
          #vantera-operational-report .print-kpi-grid > .MuiGrid2-root {
            width: 100% !important;
            max-width: 100% !important;
            flex-basis: auto !important;
          }
          #vantera-operational-report .MuiTypography-h4 {
            font-size: 1.15rem !important;
          }
          #vantera-operational-report .MuiTypography-h5 {
            font-size: 1rem !important;
          }
          #vantera-operational-report .MuiTypography-h6 {
            font-size: 0.92rem !important;
          }
          #vantera-operational-report .MuiTableContainer-root {
            overflow: visible !important;
          }
          #vantera-operational-report table {
            width: 100% !important;
            table-layout: auto !important;
          }
          #vantera-operational-report th,
          #vantera-operational-report td {
            font-size: 9px !important;
            padding: 4px 5px !important;
            color: #0f172a !important;
            border-bottom: 1px solid #e2e8f0 !important;
            white-space: normal !important;
          }
          #vantera-operational-report th {
            font-weight: 700 !important;
            background: #f8fafc !important;
          }
          #vantera-operational-report .MuiChip-root {
            border-color: #94a3b8 !important;
            color: #0f172a !important;
            height: 20px !important;
            font-size: 9px !important;
          }
        }
      `}</style>
    </Box>
  );
};
