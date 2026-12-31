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
  Tooltip,
  Typography,
} from '@mui/material';
import {
  Add,
  ArrowDownward,
  ArrowForward,
  ArrowUpward,
  DeleteOutline,
  Publish,
} from '@mui/icons-material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from '@/services/firebase/config';
import {
  getCategoryStatuses,
  publishWorkflowVersion,
  saveWorkflowDraft,
} from '@/services/operations/workflowEngineService';
import { useAuthStore } from '@/stores/authStore';
import { UserProfile } from '@/types/auth';
import {
  StageAssignmentType,
  WorkCategoryWorkflowVersion,
  WorkflowStep,
  WorkOrderCreationCondition,
} from '@/types/work';

interface Props {
  categoryId: string;
  categoryName: string;
  canManage: boolean;
}

const PERSONNEL_MODES: { value: StageAssignmentType; label: string }[] = [
  { value: 'DEPARTMENT_BASED', label: 'Random Personnel (Least Assigned Tasks)' },
  { value: 'ORIGINAL_CREATOR', label: 'Original Creator of Request' },
  { value: 'FIXED_USER', label: 'Fixed Assigned Personnel' },
];

const WO_CONDITIONS: { value: WorkOrderCreationCondition; label: string }[] = [
  { value: 'AFTER_APPROVAL', label: 'Create Work Order After Approval' },
  { value: 'AT_STEP', label: 'Create Work Order At This Step' },
  { value: 'ON_SUBMIT', label: 'Create Work Order On Submit' },
  { value: 'MANUAL', label: 'Manual Work Order Creation' },
];

export const SimpleWorkflowBuilder: React.FC<Props> = ({ categoryId, categoryName, canManage }) => {
  const queryClient = useQueryClient();
  const { profile } = useAuthStore();
  const [steps, setSteps] = useState<WorkflowStep[]>([]);
  const [activeVersionId, setActiveVersionId] = useState<string | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const { data: statuses = [] } = useQuery({
    queryKey: ['category-statuses', categoryId],
    queryFn: () => getCategoryStatuses(categoryId),
    enabled: Boolean(categoryId),
  });

  const { data: versions = [] } = useQuery({
    queryKey: ['category-workflow-versions', categoryId],
    queryFn: async () => {
      const snap = await getDocs(
        query(collection(db, 'workCategoryWorkflowVersions'), where('categoryId', '==', categoryId)),
      );
      return snap.docs
        .map((d) => ({ id: d.id, ...d.data() }) as WorkCategoryWorkflowVersion)
        .sort((a, b) => b.version - a.version);
    },
    enabled: Boolean(categoryId),
  });

  const { data: users = [] } = useQuery({
    queryKey: ['users'],
    queryFn: async () => {
      const snap = await getDocs(collection(db, 'users'));
      return snap.docs
        .map((d) => ({ uid: d.id, ...d.data() }) as UserProfile)
        .filter((u) => u.status === 'Active');
    },
  });

  const { data: departments = [] } = useQuery({
    queryKey: ['departments'],
    queryFn: async () => {
      const snap = await getDocs(collection(db, 'departments'));
      return snap.docs
        .map((d) => ({ id: d.id, ...d.data() }) as { id: string; name: string; status?: string })
        .filter((d) => d.status === 'Active');
    },
  });

  const { data: teams = [] } = useQuery({
    queryKey: ['teams'],
    queryFn: async () => {
      const snap = await getDocs(collection(db, 'teams'));
      return snap.docs
        .map((d) => ({ id: d.id, ...d.data() }) as { id: string; name: string; departmentId?: string; status?: string })
        .filter((t) => t.status === 'Active');
    },
  });

  useEffect(() => {
    const latest =
      versions.find((v) => v.state === 'Published') ??
      versions.find((v) => v.state === 'Draft') ??
      versions[0];
    if (latest) {
      setActiveVersionId(latest.id);
      setSteps(latest.steps ?? []);
    } else {
      setActiveVersionId(undefined);
      setSteps([]);
    }
  }, [versions, categoryId]);

  const addStep = () => {
    const st = statuses[Math.min(steps.length, Math.max(0, statuses.length - 1))];
    const newStep: WorkflowStep = {
      id: `step_${crypto.randomUUID().slice(0, 8)}`,
      stepName: st ? st.statusName : `Stage ${steps.length + 1}`,
      sequence: steps.length + 1,
      associatedStatusId: st?.id ?? '',
      associatedStatusName: st?.statusName ?? 'In Progress',
      associatedStatusCode: st?.statusCode ?? 'IN_PROGRESS',
      assignmentType: 'DEPARTMENT_BASED',
      woCreationCondition: steps.length === 0 ? 'AFTER_APPROVAL' : 'MANUAL',
      responsiblePersonnelUids: [],
      requiredAction: 'Complete stage',
      approvalRequired: false,
      requiresRemarks: false,
      requiresAttachment: false,
      nextStepIds: [],
    };
    setSteps((prev) => [...prev, newStep]);
  };

  const updateStep = (id: string, patch: Partial<WorkflowStep>) => {
    setSteps((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  };

  const moveStep = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= steps.length) return;
    const next = [...steps];
    const [moved] = next.splice(idx, 1);
    next.splice(target, 0, moved);
    setSteps(next.map((s, i) => ({ ...s, sequence: i + 1 })));
  };

  const removeStep = (id: string) => {
    setSteps((prev) => prev.filter((s) => s.id !== id).map((s, i) => ({ ...s, sequence: i + 1 })));
  };

  const handleSaveAndPublish = async () => {
    if (!profile || steps.length === 0) return;
    setSaving(true);
    setError(null);
    setFeedback(null);
    try {
      const normalized = steps.map((s, idx) => ({
        ...s,
        sequence: idx + 1,
        nextStepIds: idx + 1 < steps.length ? [steps[idx + 1].id] : [],
      }));
      const saved = await saveWorkflowDraft(
        {
          id: activeVersionId,
          categoryId,
          name: `${categoryName} Workflow`,
          steps: normalized,
          transitions: [],
        },
        profile,
      );
      await publishWorkflowVersion(saved.id, profile);
      setActiveVersionId(saved.id);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['category-workflow-versions', categoryId] }),
        queryClient.invalidateQueries({ queryKey: ['work-categories'] }),
      ]);
      setFeedback(`Published workflow v${saved.version} for ${categoryName}.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to publish workflow.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1 }}>
        <Box>
          <Typography variant="subtitle1" fontWeight={700}>
            One-Glance Visual Workflow — {categoryName}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            Set each stage&apos;s resulting Status, Assigned Personnel rule (Random Least-Loaded, Original Creator, or Fixed), and Work Order creation condition.
          </Typography>
        </Box>
        {canManage && (
          <Box sx={{ display: 'flex', gap: 1 }}>
            <Button size="small" variant="outlined" startIcon={<Add />} onClick={addStep}>
              Add Stage
            </Button>
            <Button
              size="small"
              variant="contained"
              startIcon={<Publish />}
              disabled={saving || steps.length === 0}
              onClick={handleSaveAndPublish}
            >
              {saving ? 'Publishing...' : 'Save & Publish'}
            </Button>
          </Box>
        )}
      </Box>

      {error && <Alert severity="error">{error}</Alert>}
      {feedback && <Alert severity="success">{feedback}</Alert>}

      {/* One-Glance Visual Flow Preview */}
      {steps.length > 0 && (
        <Box
          sx={{
            p: 1.5,
            borderRadius: 1.5,
            bgcolor: 'action.hover',
            display: 'flex',
            alignItems: 'center',
            gap: 1,
            overflowX: 'auto',
          }}
        >
          {steps.map((st, idx) => {
            const modeLabel =
              st.assignmentType === 'ORIGINAL_CREATOR'
                ? 'Original Creator'
                : st.assignmentType === 'FIXED_USER'
                  ? `${st.responsiblePersonnelUids.length} Fixed User(s)`
                  : 'Random (Least Tasks)';
            return (
              <React.Fragment key={st.id}>
                <Box
                  sx={{
                    minWidth: 175,
                    p: 1.25,
                    borderRadius: 1.5,
                    border: '1px solid',
                    borderColor: 'primary.main',
                    bgcolor: 'background.paper',
                    flexShrink: 0,
                  }}
                >
                  <Typography variant="caption" color="primary" fontWeight={700}>
                    STEP {idx + 1}: {st.stepName}
                  </Typography>
                  <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, mt: 0.5 }}>
                    <Chip size="small" label={st.associatedStatusName} color="primary" variant="outlined" />
                    <Chip size="small" label={modeLabel} color="info" variant="outlined" />
                    {st.woCreationCondition && st.woCreationCondition !== 'MANUAL' && (
                      <Chip
                        size="small"
                        label={
                          st.woCreationCondition === 'AT_STEP'
                            ? 'Creates WO Here'
                            : st.woCreationCondition === 'ON_SUBMIT'
                              ? 'WO On Submit'
                              : 'WO After Approval'
                        }
                        color="secondary"
                      />
                    )}
                    {st.approvalRequired && <Chip size="small" label="Approval Gate" color="warning" />}
                  </Box>
                </Box>
                {idx < steps.length - 1 && <ArrowForward fontSize="small" color="action" sx={{ flexShrink: 0 }} />}
              </React.Fragment>
            );
          })}
        </Box>
      )}

      {/* Simple Per-Stage Inline Configuration */}
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.25 }}>
        {steps.map((st, idx) => {
          const mode = PERSONNEL_MODES.some((m) => m.value === st.assignmentType)
            ? (st.assignmentType as StageAssignmentType)
            : 'DEPARTMENT_BASED';
          return (
            <Box
              key={st.id}
              sx={{
                p: 1.5,
                borderRadius: 1.5,
                border: '1px solid',
                borderColor: 'divider',
                display: 'flex',
                flexDirection: 'column',
                gap: 1.25,
              }}
            >
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1 }}>
                <Chip size="small" label={`Stage #${idx + 1}`} color="primary" />
                {canManage && (
                  <Box sx={{ display: 'flex', gap: 0.25 }}>
                    <Tooltip title="Move Up">
                      <span>
                        <IconButton size="small" disabled={idx === 0} onClick={() => moveStep(idx, -1)}>
                          <ArrowUpward fontSize="small" />
                        </IconButton>
                      </span>
                    </Tooltip>
                    <Tooltip title="Move Down">
                      <span>
                        <IconButton size="small" disabled={idx === steps.length - 1} onClick={() => moveStep(idx, 1)}>
                          <ArrowDownward fontSize="small" />
                        </IconButton>
                      </span>
                    </Tooltip>
                    <IconButton size="small" color="error" onClick={() => removeStep(st.id)}>
                      <DeleteOutline fontSize="small" />
                    </IconButton>
                  </Box>
                )}
              </Box>

              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr 1fr' }, gap: 1.25 }}>
                <TextField
                  size="small"
                  label="Stage Name"
                  value={st.stepName}
                  disabled={!canManage}
                  onChange={(e) => updateStep(st.id, { stepName: e.target.value })}
                />
                <Autocomplete
                  freeSolo
                  size="small"
                  disabled={!canManage}
                  options={statuses}
                  value={statuses.find((x) => x.id === st.associatedStatusId) ?? st.associatedStatusName ?? ''}
                  inputValue={st.associatedStatusName ?? ''}
                  getOptionLabel={(opt) => (typeof opt === 'string' ? opt : opt.statusName)}
                  isOptionEqualToValue={(opt, val) =>
                    typeof val === 'string' ? opt.statusName === val : opt.id === val.id
                  }
                  onChange={(_, val) => {
                    if (val && typeof val !== 'string') {
                      updateStep(st.id, {
                        associatedStatusId: val.id,
                        associatedStatusName: val.statusName,
                        associatedStatusCode: val.statusCode,
                      });
                    } else {
                      const rawName = typeof val === 'string' ? val : '';
                      const code = rawName
                        .trim()
                        .toUpperCase()
                        .replace(/[^A-Z0-9]+/g, '_')
                        .replace(/^_|_$/g, '');
                      updateStep(st.id, {
                        associatedStatusId: code ? `custom_${code.toLowerCase()}` : '',
                        associatedStatusName: rawName,
                        associatedStatusCode: code,
                      });
                    }
                  }}
                  onInputChange={(_, newInputValue, reason) => {
                    if (reason === 'input') {
                      const matched = statuses.find(
                        (x) => x.statusName.toLowerCase() === newInputValue.trim().toLowerCase(),
                      );
                      if (matched) {
                        updateStep(st.id, {
                          associatedStatusId: matched.id,
                          associatedStatusName: matched.statusName,
                          associatedStatusCode: matched.statusCode,
                        });
                      } else {
                        const code = newInputValue
                          .trim()
                          .toUpperCase()
                          .replace(/[^A-Z0-9]+/g, '_')
                          .replace(/^_|_$/g, '');
                        updateStep(st.id, {
                          associatedStatusId: code ? `custom_${code.toLowerCase()}` : '',
                          associatedStatusName: newInputValue,
                          associatedStatusCode: code,
                        });
                      }
                    }
                  }}
                  renderInput={(params) => (
                    <TextField {...params} label="Resulting Item Status" placeholder="Select or type status" />
                  )}
                />
                <TextField
                  select
                  size="small"
                  label="Work Order Creation Condition"
                  value={st.woCreationCondition ?? 'AFTER_APPROVAL'}
                  disabled={!canManage}
                  onChange={(e) =>
                    updateStep(st.id, { woCreationCondition: e.target.value as WorkOrderCreationCondition })
                  }
                >
                  {WO_CONDITIONS.map((wc) => (
                    <MenuItem key={wc.value} value={wc.value}>
                      {wc.label}
                    </MenuItem>
                  ))}
                </TextField>
              </Box>

              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1.25 }}>
                <TextField
                  select
                  size="small"
                  label="Assigned Personnel Rule"
                  value={mode}
                  disabled={!canManage}
                  onChange={(e) => updateStep(st.id, { assignmentType: e.target.value as StageAssignmentType })}
                >
                  {PERSONNEL_MODES.map((m) => (
                    <MenuItem key={m.value} value={m.value}>
                      {m.label}
                    </MenuItem>
                  ))}
                </TextField>

                {mode === 'DEPARTMENT_BASED' && (
                  <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1 }}>
                    <TextField
                      select
                      size="small"
                      label="Department"
                      value={st.assignedDepartmentId ?? ''}
                      disabled={!canManage}
                      onChange={(e) =>
                        updateStep(st.id, { assignedDepartmentId: e.target.value, responsibleTeamId: '' })
                      }
                    >
                      <MenuItem value="">Any Dept</MenuItem>
                      {departments.map((d) => (
                        <MenuItem key={d.id} value={d.id}>
                          {d.name}
                        </MenuItem>
                      ))}
                    </TextField>
                    <TextField
                      select
                      size="small"
                      label="Team"
                      value={st.responsibleTeamId ?? ''}
                      disabled={!canManage}
                      onChange={(e) => updateStep(st.id, { responsibleTeamId: e.target.value })}
                    >
                      <MenuItem value="">Any Team</MenuItem>
                      {teams
                        .filter((t) => !st.assignedDepartmentId || t.departmentId === st.assignedDepartmentId)
                        .map((t) => (
                          <MenuItem key={t.id} value={t.id}>
                            {t.name}
                          </MenuItem>
                        ))}
                    </TextField>
                  </Box>
                )}

                {mode === 'FIXED_USER' && (
                  <Autocomplete
                    multiple
                    size="small"
                    disabled={!canManage}
                    options={users}
                    value={users.filter((u) => st.responsiblePersonnelUids.includes(u.uid))}
                    onChange={(_, val) => updateStep(st.id, { responsiblePersonnelUids: val.map((v) => v.uid) })}
                    getOptionLabel={(u) => `${u.firstName} ${u.lastName}`}
                    isOptionEqualToValue={(a, b) => a.uid === b.uid}
                    renderInput={(params) => <TextField {...params} label="Fixed Assigned Personnel" />}
                  />
                )}

                {mode === 'ORIGINAL_CREATOR' && (
                  <Alert severity="info" sx={{ py: 0.25 }}>
                    Automatically assigns to the user who created the Work Request.
                  </Alert>
                )}
              </Box>

              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.5 }}>
                <FormControlLabel
                  control={
                    <Switch
                      size="small"
                      checked={st.approvalRequired}
                      disabled={!canManage}
                      onChange={(e) => updateStep(st.id, { approvalRequired: e.target.checked })}
                    />
                  }
                  label="Requires Approval"
                />
                <FormControlLabel
                  control={
                    <Switch
                      size="small"
                      checked={Boolean(st.isDesignReviewStage)}
                      disabled={!canManage}
                      onChange={(e) =>
                        updateStep(st.id, {
                          isDesignReviewStage: e.target.checked,
                          requiresDesignApproval: e.target.checked,
                        })
                      }
                    />
                  }
                  label="Design Review Stage"
                />
              </Box>
            </Box>
          );
        })}

        {steps.length === 0 && (
          <Alert severity="info">
            No workflow stages configured yet. Click &quot;Add Stage&quot; to build this category&apos;s workflow.
          </Alert>
        )}
      </Box>
    </Box>
  );
};
