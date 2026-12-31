import React, { useEffect, useState } from 'react';
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Chip,
  FormControlLabel,
  IconButton,
  MenuItem,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import { ArrowDownward, ArrowUpward, Save } from '@mui/icons-material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { collection, doc, getDocs, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { db } from '@/services/firebase/config';
import { recordAuditLog } from '@/services/operations/auditService';
import { useAuthStore } from '@/stores/authStore';
import { UserProfile } from '@/types/auth';

interface ApprovalRuleDoc {
  id: string;
  name: string;
  method: 'SYSTEM' | 'SEQUENTIAL';
  categoryIds: string[];
  categoryNames: string[];
  approverUids: string[];
  autoCreateWorkOrder: boolean;
  isActive: boolean;
  version: number;
}

interface Props {
  categoryId: string;
  categoryName: string;
  canManage: boolean;
}

export const CategoryApprovalInlinePanel: React.FC<Props> = ({ categoryId, categoryName, canManage }) => {
  const queryClient = useQueryClient();
  const { profile } = useAuthStore();
  const [method, setMethod] = useState<'SYSTEM' | 'SEQUENTIAL'>('SYSTEM');
  const [approvers, setApprovers] = useState<UserProfile[]>([]);
  const [autoCreateWo, setAutoCreateWo] = useState(true);
  const [isActive, setIsActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const { data: users = [] } = useQuery({
    queryKey: ['users'],
    queryFn: async () => {
      const snap = await getDocs(collection(db, 'users'));
      return snap.docs
        .map((d) => ({ uid: d.id, ...d.data() }) as UserProfile)
        .filter((u) => u.status === 'Active');
    },
  });

  const { data: existingRule } = useQuery({
    queryKey: ['category-approval-rule', categoryId],
    queryFn: async () => {
      const snap = await getDocs(collection(db, 'approvalRules'));
      const all = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as ApprovalRuleDoc);
      return all.find((r) => (r.categoryIds ?? []).includes(categoryId)) ?? null;
    },
    enabled: Boolean(categoryId),
  });

  useEffect(() => {
    if (existingRule) {
      setMethod(existingRule.method === 'SYSTEM' ? 'SYSTEM' : 'SEQUENTIAL');
      setAutoCreateWo(existingRule.autoCreateWorkOrder ?? true);
      setIsActive(existingRule.isActive ?? true);
      const ordered = (existingRule.approverUids ?? [])
        .map((uid) => users.find((u) => u.uid === uid))
        .filter((u): u is UserProfile => Boolean(u));
      setApprovers(ordered);
    } else {
      setMethod('SYSTEM');
      setApprovers([]);
      setAutoCreateWo(true);
      setIsActive(true);
    }
  }, [existingRule, users]);

  const moveApprover = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= approvers.length) return;
    const next = [...approvers];
    const [moved] = next.splice(idx, 1);
    next.splice(target, 0, moved);
    setApprovers(next);
  };

  const handleSaveRule = async () => {
    if (!profile) return;
    if (method === 'SEQUENTIAL' && approvers.length === 0) return;
    setSaving(true);
    setFeedback(null);
    try {
      const payload = {
        name: `${categoryName} Approval Policy`,
        method,
        categoryIds: [categoryId],
        categoryNames: [categoryName],
        approverUids: method === 'SEQUENTIAL' ? approvers.map((u) => u.uid) : [],
        autoCreateWorkOrder: method === 'SYSTEM' ? true : autoCreateWo,
        isActive,
        version: existingRule ? (existingRule.version ?? 1) + 1 : 1,
        updatedAt: serverTimestamp(),
      };

      if (existingRule) {
        await updateDoc(doc(db, 'approvalRules', existingRule.id), payload);
      } else {
        const ref = doc(collection(db, 'approvalRules'));
        await setDoc(ref, { id: ref.id, ...payload, createdAt: serverTimestamp() });
      }

      await recordAuditLog({
        actorUid: profile.uid,
        actorName: `${profile.firstName} ${profile.lastName}`,
        action: existingRule ? 'UPDATE' : 'CREATE',
        module: 'Workflow Management',
        feature: 'Approval Rules',
        targetRecordId: categoryId,
        targetDisplayName: categoryName,
        description: `Saved ${method} approval policy for "${categoryName}"`,
      });

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['category-approval-rule', categoryId] }),
        queryClient.invalidateQueries({ queryKey: ['approval-rules'] }),
      ]);
      setFeedback(`Saved ${method === 'SYSTEM' ? 'System Auto-Approval' : 'Sequential User Approval'} policy.`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, p: 2, borderRadius: 1.5, border: '1px solid', borderColor: 'divider' }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1 }}>
        <Typography variant="subtitle2" fontWeight={700}>
          Category Approval Policy
        </Typography>
        <Chip
          size="small"
          label={existingRule ? `${existingRule.method} (v${existingRule.version})` : 'Not Configured'}
          color={existingRule ? 'primary' : 'default'}
        />
      </Box>

      {feedback && <Alert severity="success">{feedback}</Alert>}

      <TextField
        select
        size="small"
        label="Approval Mode"
        value={method}
        disabled={!canManage}
        onChange={(e) => setMethod(e.target.value as 'SYSTEM' | 'SEQUENTIAL')}
      >
        <MenuItem value="SYSTEM">
          System Auto-Approval (Auto-Approve &amp; Auto-Convert to Work Order)
        </MenuItem>
        <MenuItem value="SEQUENTIAL">
          Sequential User Approval (Step-by-Step User Approval)
        </MenuItem>
      </TextField>

      {method === 'SEQUENTIAL' && (
        <>
          <Autocomplete
            multiple
            size="small"
            disabled={!canManage}
            options={users}
            value={approvers}
            onChange={(_, val) => setApprovers(val)}
            getOptionLabel={(u) => `${u.firstName} ${u.lastName} (@${u.username})`}
            isOptionEqualToValue={(a, b) => a.uid === b.uid}
            renderInput={(params) => <TextField {...params} label="Sequential Approvers (In Order)" />}
          />
          {approvers.length > 0 && (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
              {approvers.map((u, idx) => (
                <Box
                  key={u.uid}
                  sx={{
                    px: 1.25,
                    py: 0.5,
                    borderRadius: 1,
                    bgcolor: 'action.hover',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }}
                >
                  <Typography variant="body2" fontWeight={600}>
                    Step {idx + 1}: {u.firstName} {u.lastName}
                  </Typography>
                  <Box>
                    <IconButton size="small" disabled={!canManage || idx === 0} onClick={() => moveApprover(idx, -1)}>
                      <ArrowUpward fontSize="small" />
                    </IconButton>
                    <IconButton
                      size="small"
                      disabled={!canManage || idx === approvers.length - 1}
                      onClick={() => moveApprover(idx, 1)}
                    >
                      <ArrowDownward fontSize="small" />
                    </IconButton>
                  </Box>
                </Box>
              ))}
            </Box>
          )}
          <FormControlLabel
            control={
              <Switch
                size="small"
                checked={autoCreateWo}
                disabled={!canManage}
                onChange={(e) => setAutoCreateWo(e.target.checked)}
              />
            }
            label="Automatically Create Work Order After Final Approval"
          />
        </>
      )}

      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <FormControlLabel
          control={
            <Switch
              size="small"
              checked={isActive}
              disabled={!canManage}
              onChange={(e) => setIsActive(e.target.checked)}
            />
          }
          label="Policy Active"
        />
        {canManage && (
          <Button
            size="small"
            variant="contained"
            startIcon={<Save />}
            disabled={saving || (method === 'SEQUENTIAL' && approvers.length === 0)}
            onClick={handleSaveRule}
          >
            {saving ? 'Saving...' : 'Save Approval Policy'}
          </Button>
        )}
      </Box>
    </Box>
  );
};
