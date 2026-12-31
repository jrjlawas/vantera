import React, { useEffect, useState } from 'react';
import {
  Avatar,
  Box,
  Button,
  Card,
  Chip,
  Divider,
  Drawer,
  InputAdornment,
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
import { Download, Refresh, Search } from '@mui/icons-material';
import {
  collection,
  DocumentSnapshot,
  getDocs,
  limit,
  orderBy,
  query,
  startAfter,
  where,
} from 'firebase/firestore';
import { db } from '@/services/firebase/config';
import { AuditLogEntry } from '@/types/common';
import { useAuthStore } from '@/stores/authStore';

function getActionColor(action: string): 'success' | 'error' | 'warning' | 'info' | 'default' {
  const upper = action.toUpperCase();
  if (upper.includes('CREATE') || upper.includes('APPROVE')) return 'success';
  if (upper.includes('DELETE') || upper.includes('REJECT') || upper.includes('HOLD')) return 'error';
  if (upper.includes('UPDATE') || upper.includes('STATUS')) return 'info';
  if (upper.includes('RETENTION')) return 'warning';
  return 'default';
}

function formatAuditDate(ts: AuditLogEntry['timestamp']): { date: string; time: string } {
  if (typeof ts === 'object' && ts && 'toDate' in ts && ts.toDate) {
    const d = ts.toDate();
    return {
      date: d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }),
      time: d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }),
    };
  }
  return { date: 'Just now', time: '' };
}

function getInitials(name: string): string {
  return name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('');
}

export const AuditLogsPage: React.FC = () => {
  const { hasPermission } = useAuthStore();
  const canExport = hasPermission('audit_logs', 'logs', 'Export');

  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [pageSize, setPageSize] = useState<25 | 50 | 100>(25);
  const [moduleFilter, setModuleFilter] = useState('');
  const [searchFilter, setSearchFilter] = useState('');
  const [lastDoc, setLastDoc] = useState<DocumentSnapshot | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<AuditLogEntry | null>(null);

  const loadPage = async (resetCursor = true) => {
    setLoading(true);
    try {
      const constraints = [];
      if (moduleFilter) constraints.push(where('module', '==', moduleFilter));
      constraints.push(orderBy('timestamp', 'desc'));
      if (!resetCursor && lastDoc) constraints.push(startAfter(lastDoc));
      constraints.push(limit(pageSize + 1));

      const snap = await getDocs(query(collection(db, 'auditLogs'), ...constraints));
      const docs = snap.docs;
      const more = docs.length > pageSize;
      const pageDocs = more ? docs.slice(0, pageSize) : docs;

      const items = pageDocs.map((d) => ({ id: d.id, ...d.data() }) as AuditLogEntry);
      setLogs(resetCursor ? items : [...logs, ...items]);
      setLastDoc(pageDocs[pageDocs.length - 1] ?? null);
      setHasMore(more);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadPage(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageSize, moduleFilter]);

  const handleExport = async () => {
    const snap = await getDocs(query(collection(db, 'auditLogs'), orderBy('timestamp', 'desc'), limit(500)));
    const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const blob = new Blob([JSON.stringify(rows, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vantera-audit-logs-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 2 }}>
        <Box>
          <Typography variant="h5" fontWeight={700}>
            Audit Logs
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Security &amp; operational activity trail. Click any row to inspect details.
          </Typography>
        </Box>
        <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'center', flexWrap: 'wrap' }}>
          <TextField
            size="small"
            placeholder="Search actor, action, or summary..."
            value={searchFilter}
            onChange={(e) => setSearchFilter(e.target.value)}
            sx={{ minWidth: 220 }}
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
            label="Module"
            value={moduleFilter}
            onChange={(e) => setModuleFilter(e.target.value)}
            sx={{ minWidth: 165 }}
          >
            <MenuItem value="">All Modules</MenuItem>
            <MenuItem value="Authentication">Authentication</MenuItem>
            <MenuItem value="User Management">User Management</MenuItem>
            <MenuItem value="Work Requests">Work Requests</MenuItem>
            <MenuItem value="Work Orders">Work Orders</MenuItem>
            <MenuItem value="Workflow Management">Workflow Management</MenuItem>
            <MenuItem value="Service Counter">Service Counter</MenuItem>
            <MenuItem value="Payments">Payments</MenuItem>
            <MenuItem value="System Settings">System Settings</MenuItem>
          </TextField>

          <TextField
            select
            size="small"
            label="Rows"
            value={pageSize}
            onChange={(e) => setPageSize(Number(e.target.value) as 25 | 50 | 100)}
            sx={{ width: 95 }}
          >
            <MenuItem value={25}>25</MenuItem>
            <MenuItem value={50}>50</MenuItem>
            <MenuItem value={100}>100</MenuItem>
          </TextField>

          <Button variant="outlined" startIcon={<Refresh />} onClick={() => loadPage(true)} disabled={loading}>
            Refresh
          </Button>
          {canExport && (
            <Button variant="contained" startIcon={<Download />} onClick={handleExport}>
              Export
            </Button>
          )}
        </Box>
      </Box>

      <Card sx={{ overflow: 'hidden' }}>
        <TableContainer>
          <Table>
            <TableHead>
              <TableRow sx={{ bgcolor: 'action.hover' }}>
                <TableCell sx={{ fontWeight: 700, fontSize: '0.75rem', textTransform: 'uppercase', color: 'text.secondary', width: 140 }}>
                  When
                </TableCell>
                <TableCell sx={{ fontWeight: 700, fontSize: '0.75rem', textTransform: 'uppercase', color: 'text.secondary', width: 200 }}>
                  Actor
                </TableCell>
                <TableCell sx={{ fontWeight: 700, fontSize: '0.75rem', textTransform: 'uppercase', color: 'text.secondary', width: 150 }}>
                  Action
                </TableCell>
                <TableCell sx={{ fontWeight: 700, fontSize: '0.75rem', textTransform: 'uppercase', color: 'text.secondary', width: 170 }}>
                  Module
                </TableCell>
                <TableCell sx={{ fontWeight: 700, fontSize: '0.75rem', textTransform: 'uppercase', color: 'text.secondary' }}>
                  Summary
                </TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {logs
                .filter((row) => {
                  const q = searchFilter.trim().toLowerCase();
                  if (!q) return true;
                  return (
                    (row.actorName ?? '').toLowerCase().includes(q) ||
                    (row.action ?? '').toLowerCase().includes(q) ||
                    (row.description ?? '').toLowerCase().includes(q) ||
                    (row.targetDisplayName ?? '').toLowerCase().includes(q)
                  );
                })
                .map((row) => {
                const { date, time } = formatAuditDate(row.timestamp);
                return (
                  <TableRow
                    key={row.id}
                    hover
                    onClick={() => setSelected(row)}
                    sx={{
                      cursor: 'pointer',
                      '&:last-child td': { borderBottom: 0 },
                    }}
                  >
                    <TableCell sx={{ whiteSpace: 'nowrap', py: 1.5 }}>
                      <Typography variant="body2" fontWeight={500}>
                        {date}
                      </Typography>
                      {time && (
                        <Typography variant="caption" color="text.secondary">
                          {time}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell sx={{ py: 1.5 }}>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
                        <Avatar sx={{ width: 28, height: 28, fontSize: '0.72rem', bgcolor: 'primary.main' }}>
                          {getInitials(row.actorName || 'U')}
                        </Avatar>
                        <Typography variant="body2" fontWeight={600} noWrap>
                          {row.actorName}
                        </Typography>
                      </Box>
                    </TableCell>
                    <TableCell sx={{ py: 1.5 }}>
                      <Chip
                        size="small"
                        label={row.action}
                        color={getActionColor(row.action)}
                        variant="outlined"
                        sx={{ fontWeight: 600, fontSize: '0.72rem' }}
                      />
                    </TableCell>
                    <TableCell sx={{ py: 1.5 }}>
                      <Typography variant="body2" fontWeight={500}>
                        {row.module}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {row.feature}
                      </Typography>
                    </TableCell>
                    <TableCell sx={{ py: 1.5, maxWidth: 420 }}>
                      <Typography variant="body2" noWrap title={row.description}>
                        {row.description}
                      </Typography>
                      <Typography variant="caption" color="text.secondary" noWrap display="block">
                        Target: {row.targetDisplayName}
                      </Typography>
                    </TableCell>
                  </TableRow>
                );
              })}
              {logs.length === 0 && !loading && (
                <TableRow>
                  <TableCell colSpan={5} align="center" sx={{ py: 5 }}>
                    <Typography variant="body2" color="text.secondary">
                      No audit log records found.
                    </Typography>
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </TableContainer>

        {hasMore && (
          <Box sx={{ p: 2, textAlign: 'center', borderTop: '1px solid', borderColor: 'divider' }}>
            <Button onClick={() => loadPage(false)} disabled={loading}>
              Load Next {pageSize} Records
            </Button>
          </Box>
        )}
      </Card>

      <Drawer anchor="right" open={Boolean(selected)} onClose={() => setSelected(null)}>
        {selected && (
          <Box sx={{ width: { xs: '100vw', sm: 420 }, p: 3, display: 'flex', flexDirection: 'column', gap: 2 }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <Typography variant="h6" fontWeight={700}>
                Audit Event Detail
              </Typography>
              <Chip size="small" label={selected.action} color={getActionColor(selected.action)} />
            </Box>
            <Divider />
            <Typography variant="body2"><strong>Actor:</strong> {selected.actorName} ({selected.actorUid})</Typography>
            <Typography variant="body2"><strong>Module / Feature:</strong> {selected.module} / {selected.feature}</Typography>
            <Typography variant="body2"><strong>Target:</strong> {selected.targetDisplayName} ({selected.targetRecordId})</Typography>
            <Typography variant="body2"><strong>Source:</strong> {selected.source}</Typography>
            <Typography variant="body2"><strong>Description:</strong> {selected.description}</Typography>

            {selected.previousValues && (
              <Box>
                <Typography variant="subtitle2" fontWeight={700} gutterBottom>
                  Previous Values
                </Typography>
                <Box component="pre" sx={{ p: 1.5, bgcolor: 'action.hover', borderRadius: 1, overflow: 'auto', fontSize: '0.75rem' }}>
                  {JSON.stringify(selected.previousValues, null, 2)}
                </Box>
              </Box>
            )}
            {selected.newValues && (
              <Box>
                <Typography variant="subtitle2" fontWeight={700} gutterBottom>
                  New Values
                </Typography>
                <Box component="pre" sx={{ p: 1.5, bgcolor: 'action.hover', borderRadius: 1, overflow: 'auto', fontSize: '0.75rem' }}>
                  {JSON.stringify(selected.newValues, null, 2)}
                </Box>
              </Box>
            )}
          </Box>
        )}
      </Drawer>
    </Box>
  );
};
