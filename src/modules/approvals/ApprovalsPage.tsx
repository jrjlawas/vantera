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
  Step,
  StepLabel,
  Stepper,
  TextField,
  Typography,
} from '@mui/material';
import { Check, Close } from '@mui/icons-material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { collection, getDocs, limit, orderBy, query } from 'firebase/firestore';
import { useNavigate } from 'react-router-dom';
import { db } from '@/services/firebase/config';
import { submitApprovalDecision } from '@/services/operations/workService';
import { useAuthStore } from '@/stores/authStore';

interface ApprovalInstance {
  id: string;
  workRequestId: string;
  requestNumber?: string;
  requestTitle?: string;
  method: string;
  status: string;
  ruleVersion: number;
  actions?: { actorName: string; decision: string; comment?: string; timestamp?: string }[];
}

export const ApprovalsPage: React.FC = () => {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { profile } = useAuthStore();
  const [selected, setSelected] = useState<ApprovalInstance | null>(null);
  const [comment, setComment] = useState('');
  const [error, setError] = useState<string | null>(null);

  const { data: instances = [] } = useQuery({
    queryKey: ['approval-instances'],
    queryFn: async () => {
      const snap = await getDocs(query(collection(db, 'approvalInstances'), orderBy('createdAt', 'desc'), limit(50)));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as ApprovalInstance);
    },
  });

  const handleDecision = async (decision: 'Approve' | 'Reject') => {
    if (!selected || !profile) return;
    setError(null);
    try {
      await submitApprovalDecision({ instanceId: selected.id, decision, comment }, profile);
      await queryClient.invalidateQueries({ queryKey: ['approval-instances'] });
      await queryClient.invalidateQueries({ queryKey: ['work-requests'] });
      setSelected(null);
      setComment('');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Approval action failed.');
    }
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
      <Box>
        <Typography variant="h5" fontWeight={700}>
          Approval Management
        </Typography>
        <Typography variant="body2" color="text.secondary">
          Track step-by-step approval progress and review pending requests.
        </Typography>
      </Box>

      {error && <Alert severity="error">{error}</Alert>}

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, gap: 2 }}>
        {instances.map((inst) => {
          const isResolved = inst.status === 'Approved' || inst.status === 'Rejected';
          const activeStep = isResolved ? 3 : 2;
          return (
            <Card key={inst.id}>
              <CardContent sx={{ p: 2.5, display: 'flex', flexDirection: 'column', gap: 2 }}>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 1 }}>
                  <Box>
                    <Typography
                      variant="subtitle1"
                      fontWeight={700}
                      sx={{ cursor: 'pointer', '&:hover': { textDecoration: 'underline' } }}
                      onClick={() => navigate(`/work-requests/${inst.workRequestId}`)}
                    >
                      {inst.requestNumber || inst.workRequestId}
                    </Typography>
                    {inst.requestTitle && (
                      <Typography variant="body2" color="text.secondary" noWrap>
                        {inst.requestTitle}
                      </Typography>
                    )}
                    <Typography variant="caption" color="text.secondary">
                      Method: {inst.method} • Rule v{inst.ruleVersion}
                    </Typography>
                  </Box>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                    <Chip
                      size="small"
                      label={inst.status}
                      color={inst.status === 'Approved' ? 'success' : inst.status === 'Rejected' ? 'error' : 'warning'}
                    />
                    {inst.status === 'Pending' && (
                      <Button size="small" variant="contained" onClick={() => setSelected(inst)}>
                        Review
                      </Button>
                    )}
                  </Box>
                </Box>

                <Stepper activeStep={activeStep} alternativeLabel>
                  <Step completed>
                    <StepLabel>Submitted</StepLabel>
                  </Step>
                  <Step completed>
                    <StepLabel>Rule ({inst.method})</StepLabel>
                  </Step>
                  <Step completed={isResolved}>
                    <StepLabel error={inst.status === 'Rejected'}>
                      {isResolved ? inst.status : 'Awaiting Review'}
                    </StepLabel>
                  </Step>
                </Stepper>
              </CardContent>
            </Card>
          );
        })}
        {instances.length === 0 && (
          <Typography variant="body2" color="text.secondary">
            No approval instances found.
          </Typography>
        )}
      </Box>

      <Dialog open={Boolean(selected)} onClose={() => setSelected(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Approval Decision</DialogTitle>
        <DialogContent sx={{ pt: '12px !important' }}>
          <TextField
            label="Approval Comment"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            multiline
            rows={3}
            fullWidth
          />
        </DialogContent>
        <DialogActions>
          <Button color="error" startIcon={<Close />} onClick={() => handleDecision('Reject')}>
            Reject
          </Button>
          <Button variant="contained" color="success" startIcon={<Check />} onClick={() => handleDecision('Approve')}>
            Approve
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};
