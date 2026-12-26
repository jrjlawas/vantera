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
  Grid2 as Grid,
  MenuItem,
  TextField,
  Typography,
} from '@mui/material';
import { Add, Gavel, PlayArrow, Preview } from '@mui/icons-material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { collection, doc, getDocs, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { db } from '@/services/firebase/config';
import { runCommunicationRetention } from '@/services/operations/governanceService';
import { recordAuditLog } from '@/services/operations/auditService';
import {
  CommunicationLegalHold,
  CommunicationRetentionPolicy,
  ExpirationAction,
  PolicyScopeLevel,
  RetentionDataCategory,
  RetentionDurationUnit,
} from '@/types/communications';
import { useAuthStore } from '@/stores/authStore';

export const RetentionGovernancePage: React.FC = () => {
  const queryClient = useQueryClient();
  const { profile } = useAuthStore();
  const [policyOpen, setPolicyOpen] = useState(false);
  const [holdOpen, setHoldOpen] = useState(false);
  const [execResult, setExecResult] = useState<string | null>(null);

  const [policyForm, setPolicyForm] = useState({
    policyName: '',
    dataCategory: 'direct_messages' as RetentionDataCategory,
    scopeLevel: 'organization' as PolicyScopeLevel,
    retentionDuration: 90,
    durationUnit: 'days' as RetentionDurationUnit,
    expirationAction: 'archive' as ExpirationAction,
  });

  const [holdForm, setHoldForm] = useState({
    title: '',
    reason: '',
    category: 'Legal',
  });

  const { data: policies = [] } = useQuery({
    queryKey: ['retention-policies'],
    queryFn: async () => {
      const snap = await getDocs(collection(db, 'communicationRetentionPolicies'));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as CommunicationRetentionPolicy);
    },
  });

  const { data: holds = [] } = useQuery({
    queryKey: ['legal-holds'],
    queryFn: async () => {
      const snap = await getDocs(collection(db, 'communicationLegalHolds'));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as CommunicationLegalHold);
    },
  });

  const handleSavePolicy = async () => {
    if (!policyForm.policyName.trim()) return;
    const ref = doc(collection(db, 'communicationRetentionPolicies'));
    await setDoc(ref, {
      id: ref.id,
      ...policyForm,
      retentionBasis: 'createdAt',
      enabled: true,
      effectiveDate: new Date().toISOString().slice(0, 10),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      createdBy: profile?.uid ?? 'system',
    });
    await queryClient.invalidateQueries({ queryKey: ['retention-policies'] });
    setPolicyOpen(false);
  };

  const handleRunRetention = async (dryRun: boolean) => {
    if (!profile) return;
    const res = await runCommunicationRetention(dryRun, profile);
    setExecResult(
      `${dryRun ? 'Dry-Run Preview' : 'Execution'} Completed: ${res.eligibleCount} eligible, ${res.skippedLegalHoldCount} skipped by Legal Hold, ${res.processedCount} processed.`,
    );
  };

  const handleCreateHold = async () => {
    if (!profile || !holdForm.title.trim()) return;
    const ref = doc(collection(db, 'communicationLegalHolds'));
    await setDoc(ref, {
      id: ref.id,
      ...holdForm,
      targetConversationIds: [],
      targetUserUids: [],
      status: 'Active',
      createdBy: profile.uid,
      createdAt: serverTimestamp(),
    });
    await recordAuditLog({
      actorUid: profile.uid,
      actorName: `${profile.firstName} ${profile.lastName}`,
      action: 'CREATE_LEGAL_HOLD',
      module: 'Communications',
      feature: 'Retention & Legal Holds',
      targetRecordId: ref.id,
      targetDisplayName: holdForm.title,
      description: `Placed legal hold: ${holdForm.title}`,
    });
    await queryClient.invalidateQueries({ queryKey: ['legal-holds'] });
    setHoldOpen(false);
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1.5 }}>
        <Box>
          <Typography variant="h5" fontWeight={700}>
            Communication Retention &amp; Legal Holds
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Deterministic policy precedence (Org → Dept → Channel), dry-run previews, and legal hold protection.
          </Typography>
        </Box>
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
          <Button variant="outlined" startIcon={<Preview />} onClick={() => handleRunRetention(true)}>
            Dry-Run Preview
          </Button>
          <Button variant="outlined" color="warning" startIcon={<PlayArrow />} onClick={() => handleRunRetention(false)}>
            Execute Cleanup
          </Button>
          <Button variant="outlined" color="error" startIcon={<Gavel />} onClick={() => setHoldOpen(true)}>
            Place Legal Hold
          </Button>
          <Button variant="contained" startIcon={<Add />} onClick={() => setPolicyOpen(true)}>
            New Policy
          </Button>
        </Box>
      </Box>

      {execResult && <Alert severity="info">{execResult}</Alert>}

      <Grid container spacing={2.5}>
        <Grid size={{ xs: 12, md: 7 }}>
          <Card>
            <CardContent sx={{ p: 3 }}>
              <Typography variant="h6" fontWeight={700} gutterBottom>
                Active Retention Policies ({policies.length})
              </Typography>
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, mt: 2 }}>
                {policies.map((p) => (
                  <Box key={p.id} sx={{ p: 2, borderRadius: 2, border: '1px solid', borderColor: 'divider' }}>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Typography variant="subtitle2" fontWeight={700}>{p.policyName}</Typography>
                      <Chip size="small" label={p.scopeLevel.toUpperCase()} color="primary" variant="outlined" />
                    </Box>
                    <Typography variant="caption" color="text.secondary">
                      Category: {p.dataCategory} • Retain {p.retentionDuration} {p.durationUnit} • Action: {p.expirationAction}
                    </Typography>
                  </Box>
                ))}
              </Box>
            </CardContent>
          </Card>
        </Grid>

        <Grid size={{ xs: 12, md: 5 }}>
          <Card>
            <CardContent sx={{ p: 3 }}>
              <Typography variant="h6" fontWeight={700} gutterBottom>
                Legal Holds ({holds.length})
              </Typography>
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, mt: 2 }}>
                {holds.map((h) => (
                  <Box key={h.id} sx={{ p: 2, borderRadius: 2, border: '1px solid', borderColor: 'divider' }}>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Typography variant="subtitle2" fontWeight={700}>{h.title}</Typography>
                      <Chip size="small" label={h.status} color={h.status === 'Active' ? 'error' : 'default'} />
                    </Box>
                    <Typography variant="caption" color="text.secondary" display="block">
                      {h.category} — {h.reason}
                    </Typography>
                    {h.status === 'Active' && (
                      <Button
                        size="small"
                        sx={{ mt: 1 }}
                        onClick={async () => {
                          if (!profile) return;
                          await updateDoc(doc(db, 'communicationLegalHolds', h.id), {
                            status: 'Released',
                            releasedBy: profile.uid,
                            releasedAt: serverTimestamp(),
                          });
                          await queryClient.invalidateQueries({ queryKey: ['legal-holds'] });
                        }}
                      >
                        Release Hold
                      </Button>
                    )}
                  </Box>
                ))}
              </Box>
            </CardContent>
          </Card>
        </Grid>
      </Grid>

      <Dialog open={policyOpen} onClose={() => setPolicyOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>New Retention Policy</DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: '12px !important' }}>
          <TextField label="Policy Name" value={policyForm.policyName} onChange={(e) => setPolicyForm({ ...policyForm, policyName: e.target.value })} required />
          <TextField select label="Data Category" value={policyForm.dataCategory} onChange={(e) => setPolicyForm({ ...policyForm, dataCategory: e.target.value as RetentionDataCategory })}>
            <MenuItem value="direct_messages">Direct Messages</MenuItem>
            <MenuItem value="group_messages">Group Conversation Messages</MenuItem>
            <MenuItem value="channel_messages">Department/Team Channel Messages</MenuItem>
            <MenuItem value="announcement_messages">Announcement Messages</MenuItem>
            <MenuItem value="message_attachments">Message Attachments</MenuItem>
            <MenuItem value="thread_replies">Thread Replies</MenuItem>
          </TextField>
          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 1.5 }}>
            <TextField select label="Scope" value={policyForm.scopeLevel} onChange={(e) => setPolicyForm({ ...policyForm, scopeLevel: e.target.value as PolicyScopeLevel })}>
              <MenuItem value="organization">Organization</MenuItem>
              <MenuItem value="department">Department</MenuItem>
              <MenuItem value="channel">Channel</MenuItem>
            </TextField>
            <TextField label="Duration" type="number" value={policyForm.retentionDuration} onChange={(e) => setPolicyForm({ ...policyForm, retentionDuration: Number(e.target.value) })} />
            <TextField select label="Unit" value={policyForm.durationUnit} onChange={(e) => setPolicyForm({ ...policyForm, durationUnit: e.target.value as RetentionDurationUnit })}>
              <MenuItem value="hours">Hours</MenuItem>
              <MenuItem value="days">Days</MenuItem>
              <MenuItem value="months">Months</MenuItem>
              <MenuItem value="years">Years</MenuItem>
            </TextField>
          </Box>
          <TextField select label="Expiration Action" value={policyForm.expirationAction} onChange={(e) => setPolicyForm({ ...policyForm, expirationAction: e.target.value as ExpirationAction })}>
            <MenuItem value="archive">Archive</MenuItem>
            <MenuItem value="anonymization">Anonymization</MenuItem>
            <MenuItem value="permanent_deletion">Permanent Deletion</MenuItem>
          </TextField>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPolicyOpen(false)}>Cancel</Button>
          <Button variant="contained" onClick={handleSavePolicy}>Save Policy</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={holdOpen} onClose={() => setHoldOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Place Legal Hold</DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: '12px !important' }}>
          <TextField label="Hold Title" value={holdForm.title} onChange={(e) => setHoldForm({ ...holdForm, title: e.target.value })} required />
          <TextField select label="Category" value={holdForm.category} onChange={(e) => setHoldForm({ ...holdForm, category: e.target.value })}>
            <MenuItem value="Investigation">Investigation</MenuItem>
            <MenuItem value="Workplace Dispute">Workplace Dispute</MenuItem>
            <MenuItem value="Audit">Audit</MenuItem>
            <MenuItem value="Legal">Legal Preservation</MenuItem>
          </TextField>
          <TextField label="Reason" value={holdForm.reason} onChange={(e) => setHoldForm({ ...holdForm, reason: e.target.value })} multiline rows={2} required />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setHoldOpen(false)}>Cancel</Button>
          <Button variant="contained" color="error" onClick={handleCreateHold}>Place Hold</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};
