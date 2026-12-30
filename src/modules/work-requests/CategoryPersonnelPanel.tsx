import React, { useState } from 'react';
import {
  Autocomplete,
  Box,
  Button,
  Chip,
  Divider,
  IconButton,
  MenuItem,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import { Add, DeleteOutline } from '@mui/icons-material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { collection, deleteDoc, doc, getDocs, query, serverTimestamp, setDoc, updateDoc, where } from 'firebase/firestore';
import { db } from '@/services/firebase/config';
import { recordAuditLog } from '@/services/operations/auditService';
import { useAuthStore } from '@/stores/authStore';
import { UserProfile } from '@/types/auth';
import { DynamicAssignmentStrategy, WorkflowAssignmentRule } from '@/types/work';

const STRATEGIES: { value: DynamicAssignmentStrategy; label: string }[] = [
  { value: 'REQUESTER_DEPARTMENT_TEAM', label: "Requester Department's Designated Team" },
  { value: 'SPECIALIZATION', label: 'Employee Specialization' },
  { value: 'LOWEST_WORKLOAD', label: 'Workload / Availability' },
  { value: 'CATEGORY_COORDINATOR', label: 'Designated Category Coordinator' },
  { value: 'DEPARTMENT_OWNERSHIP', label: 'Department / Team Ownership' },
];

interface Props {
  categoryId: string;
  categoryName: string;
  users: UserProfile[];
  departments: { id: string; name: string }[];
  teams: { id: string; name: string }[];
  canManage: boolean;
}

export const CategoryPersonnelPanel: React.FC<Props> = ({
  categoryId,
  categoryName,
  users,
  departments,
  teams,
  canManage,
}) => {
  const queryClient = useQueryClient();
  const { profile } = useAuthStore();
  const [ruleName, setRuleName] = useState('');
  const [strategy, setStrategy] = useState<DynamicAssignmentStrategy>('DEPARTMENT_OWNERSHIP');
  const [targetDeptId, setTargetDeptId] = useState('');
  const [targetTeamId, setTargetTeamId] = useState('');
  const [targetUsers, setTargetUsers] = useState<UserProfile[]>([]);
  const [saving, setSaving] = useState(false);

  const { data: rules = [] } = useQuery({
    queryKey: ['workflow-assignment-rules', categoryId],
    queryFn: async () => {
      const snap = await getDocs(
        query(collection(db, 'workflowAssignmentRules'), where('categoryId', '==', categoryId)),
      );
      return snap.docs
        .map((d) => ({ id: d.id, ...d.data() }) as WorkflowAssignmentRule)
        .sort((a, b) => a.priority - b.priority);
    },
    enabled: Boolean(categoryId),
  });

  const handleAddRule = async () => {
    if (!profile || !ruleName.trim()) return;
    setSaving(true);
    try {
      const ref = doc(collection(db, 'workflowAssignmentRules'));
      await setDoc(ref, {
        id: ref.id,
        categoryId,
        name: ruleName.trim(),
        strategy,
        priority: rules.length + 1,
        targetDepartmentId: targetDeptId,
        targetTeamId: targetTeamId,
        targetPersonnelUids: targetUsers.map((u) => u.uid),
        isActive: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await recordAuditLog({
        actorUid: profile.uid,
        actorName: `${profile.firstName} ${profile.lastName}`,
        action: 'CREATE_ASSIGNMENT_RULE',
        module: 'Workflow Management',
        feature: 'Personnel Assignment Rules',
        targetRecordId: ref.id,
        targetDisplayName: ruleName.trim(),
        description: `Created dynamic assignment rule "${ruleName.trim()}" (${strategy}) for ${categoryName}`,
      });
      setRuleName('');
      setTargetUsers([]);
      await queryClient.invalidateQueries({ queryKey: ['workflow-assignment-rules', categoryId] });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleRule = async (r: WorkflowAssignmentRule) => {
    await updateDoc(doc(db, 'workflowAssignmentRules', r.id), {
      isActive: !r.isActive,
      updatedAt: serverTimestamp(),
    });
    await queryClient.invalidateQueries({ queryKey: ['workflow-assignment-rules', categoryId] });
  };

  const handleDeleteRule = async (r: WorkflowAssignmentRule) => {
    await deleteDoc(doc(db, 'workflowAssignmentRules', r.id));
    await queryClient.invalidateQueries({ queryKey: ['workflow-assignment-rules', categoryId] });
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <Box>
        <Typography variant="subtitle1" fontWeight={700}>
          Dynamic Personnel Assignment Rules — {categoryName}
        </Typography>
        <Typography variant="caption" color="text.secondary">
          Configure automatic assignment strategies evaluated when work enters this category or a workflow step.
        </Typography>
      </Box>

      {canManage && (
        <Box sx={{ p: 2, borderRadius: 1.5, border: '1px solid', borderColor: 'divider', display: 'flex', flexDirection: 'column', gap: 1.5 }}>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1.5 }}>
            <TextField
              size="small"
              label="Rule Name"
              value={ruleName}
              onChange={(e) => setRuleName(e.target.value)}
              placeholder="e.g. Route to IT L1 Team"
            />
            <TextField
              select
              size="small"
              label="Assignment Strategy"
              value={strategy}
              onChange={(e) => setStrategy(e.target.value as DynamicAssignmentStrategy)}
            >
              {STRATEGIES.map((s) => (
                <MenuItem key={s.value} value={s.value}>
                  {s.label}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              select
              size="small"
              label="Target Department (Optional)"
              value={targetDeptId}
              onChange={(e) => setTargetDeptId(e.target.value)}
            >
              <MenuItem value="">None</MenuItem>
              {departments.map((d) => (
                <MenuItem key={d.id} value={d.id}>
                  {d.name}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              select
              size="small"
              label="Target Team (Optional)"
              value={targetTeamId}
              onChange={(e) => setTargetTeamId(e.target.value)}
            >
              <MenuItem value="">None</MenuItem>
              {teams.map((t) => (
                <MenuItem key={t.id} value={t.id}>
                  {t.name}
                </MenuItem>
              ))}
            </TextField>
          </Box>
          <Autocomplete
            multiple
            size="small"
            options={users.filter((u) => u.status === 'Active')}
            value={targetUsers}
            onChange={(_, val) => setTargetUsers(val)}
            getOptionLabel={(u) => `${u.firstName} ${u.lastName} (@${u.username})`}
            isOptionEqualToValue={(a, b) => a.uid === b.uid}
            renderInput={(params) => <TextField {...params} label="Target Personnel" />}
          />
          <Box sx={{ display: 'flex', justifyContent: 'flex-end' }}>
            <Button
              size="small"
              variant="contained"
              startIcon={<Add />}
              disabled={saving || !ruleName.trim()}
              onClick={handleAddRule}
            >
              Add Assignment Rule
            </Button>
          </Box>
        </Box>
      )}

      <Divider />

      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
        {rules.map((r) => (
          <Box
            key={r.id}
            sx={{
              p: 1.5,
              borderRadius: 1.5,
              border: '1px solid',
              borderColor: 'divider',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 1,
            }}
          >
            <Box>
              <Typography variant="body2" fontWeight={700}>
                #{r.priority} {r.name}
              </Typography>
              <Box sx={{ display: 'flex', gap: 0.75, flexWrap: 'wrap', mt: 0.5 }}>
                <Chip size="small" label={STRATEGIES.find((s) => s.value === r.strategy)?.label ?? r.strategy} color="info" variant="outlined" />
                {r.targetTeamId && (
                  <Chip size="small" label={`Team: ${teams.find((t) => t.id === r.targetTeamId)?.name ?? r.targetTeamId}`} variant="outlined" />
                )}
                {r.targetPersonnelUids.length > 0 && (
                  <Chip size="small" label={`${r.targetPersonnelUids.length} Personnel`} variant="outlined" />
                )}
              </Box>
            </Box>
            {canManage && (
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                <Switch size="small" checked={r.isActive} onChange={() => handleToggleRule(r)} />
                <IconButton size="small" color="error" onClick={() => handleDeleteRule(r)}>
                  <DeleteOutline fontSize="small" />
                </IconButton>
              </Box>
            )}
          </Box>
        ))}
        {rules.length === 0 && (
          <Typography variant="body2" color="text.secondary">
            No dynamic assignment rules defined yet. Category default personnel/team will be used.
          </Typography>
        )}
      </Box>
    </Box>
  );
};
