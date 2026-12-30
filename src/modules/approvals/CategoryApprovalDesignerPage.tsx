import React, { useEffect, useState } from 'react';
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Divider,
  FormControlLabel,
  IconButton,
  MenuItem,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import { Add, ArrowBack, DeleteOutline, Publish, Save } from '@mui/icons-material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from '@/services/firebase/config';
import {
  publishApprovalVersion,
  saveApprovalDraft,
} from '@/services/operations/workflowEngineService';
import { useAuthStore } from '@/stores/authStore';
import { UserProfile } from '@/types/auth';
import {
  ApprovalCompletionRule,
  ApprovalMode,
  ApprovalOrderType,
  ApprovalStage,
  CategoryApprovalLevel,
  CategoryApprovalRule,
  WorkCategoryApprovalVersion,
  WorkflowConditionField,
  WorkflowConditionOperator,
  WorkflowConditionRule,
  WorkRequestCategory,
} from '@/types/work';

const STAGES: { value: ApprovalStage; label: string }[] = [
  { value: 'INITIAL_REQUEST', label: 'Initial Work Request Approval' },
  { value: 'WO_CREATION', label: 'Work Order Creation Approval' },
  { value: 'COST_BUDGET', label: 'Cost / Budget Approval' },
  { value: 'ADDITIONAL_WORK', label: 'Additional Work Approval' },
  { value: 'CHANGE_OF_SCOPE', label: 'Change of Scope Approval' },
  { value: 'COMPLETION', label: 'Completion / Acceptance Approval' },
  { value: 'CUSTOM', label: 'Custom Category Stage' },
];

export const CategoryApprovalDesignerPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { profile } = useAuthStore();

  const [selectedCategoryId, setSelectedCategoryId] = useState(searchParams.get('categoryId') || '');
  const [versionName, setVersionName] = useState('');
  const [activeVersionId, setActiveVersionId] = useState<string | undefined>(undefined);
  const [rules, setRules] = useState<CategoryApprovalRule[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const { data: categories = [] } = useQuery({
    queryKey: ['work-categories'],
    queryFn: async () => {
      const snap = await getDocs(collection(db, 'workRequestCategories'));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as WorkRequestCategory);
    },
  });

  const { data: users = [] } = useQuery({
    queryKey: ['users'],
    queryFn: async () => {
      const snap = await getDocs(collection(db, 'users'));
      return snap.docs.map((d) => ({ uid: d.id, ...d.data() }) as UserProfile);
    },
  });

  useEffect(() => {
    if (!selectedCategoryId && categories.length > 0) {
      setSelectedCategoryId(categories[0].id);
    }
  }, [categories, selectedCategoryId]);

  const { data: versions = [] } = useQuery({
    queryKey: ['category-approval-versions', selectedCategoryId],
    queryFn: async () => {
      const snap = await getDocs(
        query(collection(db, 'workCategoryApprovalVersions'), where('categoryId', '==', selectedCategoryId)),
      );
      return snap.docs
        .map((d) => ({ id: d.id, ...d.data() }) as WorkCategoryApprovalVersion)
        .sort((a, b) => b.version - a.version);
    },
    enabled: Boolean(selectedCategoryId),
  });

  useEffect(() => {
    if (!selectedCategoryId) return;
    const cat = categories.find((c) => c.id === selectedCategoryId);
    const latest =
      versions.find((v) => v.state === 'Draft') ??
      versions.find((v) => v.state === 'Published') ??
      versions[0];
    if (latest) {
      setActiveVersionId(latest.id);
      setVersionName(latest.name);
      setRules(latest.rules ?? []);
    } else {
      setActiveVersionId(undefined);
      setVersionName(cat ? `${cat.name} Approval Policy` : 'Approval Policy');
      setRules([]);
    }
  }, [selectedCategoryId, versions, categories]);

  const activeUsers = users.filter((u) => u.status === 'Active');

  const addRule = () => {
    const newRule: CategoryApprovalRule = {
      id: `apr_${crypto.randomUUID().slice(0, 8)}`,
      name: `Approval Rule ${rules.length + 1}`,
      code: `APR_${rules.length + 1}`,
      stage: 'INITIAL_REQUEST',
      mode: 'FIXED_WORKFLOW',
      priority: rules.length + 1,
      conditionGroup: { logic: 'AND', rules: [] },
      levels: [
        {
          level: 1,
          label: 'Level 1 Approval',
          approverUids: [],
          orderType: 'SEQUENTIAL',
          completionRule: 'ALL_MUST_APPROVE',
          slaHours: 24,
          requiresRemarks: false,
        },
      ],
      rejectionBehavior: 'REJECT_REQUEST',
      allowSelfApproval: false,
      allowDelegation: true,
      delegationMaxDays: 7,
      autoCreateWorkOrder: true,
      isActive: true,
    };
    setRules((prev) => [...prev, newRule]);
  };

  const updateRule = (ruleId: string, patch: Partial<CategoryApprovalRule>) => {
    setRules((prev) => prev.map((r) => (r.id === ruleId ? { ...r, ...patch } : r)));
  };

  const addLevel = (ruleId: string) => {
    setRules((prev) =>
      prev.map((r) => {
        if (r.id !== ruleId) return r;
        const nextLevel: CategoryApprovalLevel = {
          level: r.levels.length + 1,
          label: `Level ${r.levels.length + 1} Approval`,
          approverUids: [],
          orderType: 'SEQUENTIAL',
          completionRule: 'ALL_MUST_APPROVE',
          slaHours: 24,
          requiresRemarks: false,
        };
        return { ...r, levels: [...r.levels, nextLevel] };
      }),
    );
  };

  const updateLevel = (ruleId: string, levelIdx: number, patch: Partial<CategoryApprovalLevel>) => {
    setRules((prev) =>
      prev.map((r) => {
        if (r.id !== ruleId) return r;
        return {
          ...r,
          levels: r.levels.map((lv, idx) => (idx === levelIdx ? { ...lv, ...patch } : lv)),
        };
      }),
    );
  };

  const addCondition = (ruleId: string) => {
    setRules((prev) =>
      prev.map((r) => {
        if (r.id !== ruleId) return r;
        const cr: WorkflowConditionRule = {
          id: `acr_${crypto.randomUUID().slice(0, 6)}`,
          field: 'estimatedCost',
          operator: 'gte',
          value: 5000,
        };
        return {
          ...r,
          conditionGroup: {
            logic: r.conditionGroup?.logic ?? 'AND',
            rules: [...(r.conditionGroup?.rules ?? []), cr],
          },
        };
      }),
    );
  };

  const handleSaveDraft = async () => {
    if (!profile || !selectedCategoryId) return;
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      const saved = await saveApprovalDraft(
        {
          id: activeVersionId,
          categoryId: selectedCategoryId,
          name: versionName || 'Approval Policy',
          rules,
        },
        profile,
      );
      setActiveVersionId(saved.id);
      await queryClient.invalidateQueries({ queryKey: ['category-approval-versions', selectedCategoryId] });
      setSuccess(`Saved approval workflow draft v${saved.version}.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save draft.');
    } finally {
      setSaving(false);
    }
  };

  const handlePublish = async () => {
    if (!profile || !selectedCategoryId) return;
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      const saved = await saveApprovalDraft(
        {
          id: activeVersionId,
          categoryId: selectedCategoryId,
          name: versionName || 'Approval Policy',
          rules,
        },
        profile,
      );
      await publishApprovalVersion(saved.id, profile);
      setActiveVersionId(saved.id);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['category-approval-versions', selectedCategoryId] }),
        queryClient.invalidateQueries({ queryKey: ['work-categories'] }),
      ]);
      setSuccess(`Published category approval workflow v${saved.version}.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to publish approval workflow.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1.5 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
          <Button variant="outlined" size="small" startIcon={<ArrowBack />} onClick={() => navigate('/work-categories')}>
            Categories
          </Button>
          <Box>
            <Typography variant="h5" fontWeight={700}>
              Category Approval Workflow Designer
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Configure System Auto-Approval, Management Hierarchy, or Fixed Multi-Level Workflows with cost/priority conditions.
            </Typography>
          </Box>
        </Box>
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
          <Button variant="outlined" startIcon={<Save />} disabled={saving || !selectedCategoryId} onClick={handleSaveDraft}>
            Save Draft
          </Button>
          <Button variant="contained" startIcon={<Publish />} disabled={saving || rules.length === 0} onClick={handlePublish}>
            Publish Version
          </Button>
        </Box>
      </Box>

      {error && <Alert severity="error">{error}</Alert>}
      {success && <Alert severity="success">{success}</Alert>}

      <Card>
        <CardContent sx={{ p: 2, display: 'flex', gap: 2, flexWrap: 'wrap', alignItems: 'center' }}>
          <TextField
            select
            size="small"
            label="Work Category"
            value={selectedCategoryId}
            onChange={(e) => {
              setSelectedCategoryId(e.target.value);
              setSearchParams({ categoryId: e.target.value });
            }}
            sx={{ minWidth: 240 }}
          >
            {categories.map((c) => (
              <MenuItem key={c.id} value={c.id}>
                {c.name}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            size="small"
            label="Approval Version Name"
            value={versionName}
            onChange={(e) => setVersionName(e.target.value)}
            sx={{ flex: 1, minWidth: 220 }}
          />
          <Button variant="contained" startIcon={<Add />} onClick={addRule}>
            Add Approval Rule
          </Button>
        </CardContent>
      </Card>

      {rules.map((rule) => (
        <Card key={rule.id}>
          <CardContent sx={{ p: 2.5, display: 'flex', flexDirection: 'column', gap: 2 }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <Chip size="small" label={`Priority #${rule.priority}`} color="primary" />
                <Typography variant="subtitle1" fontWeight={700}>
                  {rule.name}
                </Typography>
              </Box>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <Switch
                  size="small"
                  checked={rule.isActive}
                  onChange={(e) => updateRule(rule.id, { isActive: e.target.checked })}
                />
                <IconButton
                  size="small"
                  color="error"
                  onClick={() => setRules((prev) => prev.filter((x) => x.id !== rule.id))}
                >
                  <DeleteOutline fontSize="small" />
                </IconButton>
              </Box>
            </Box>

            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(4, 1fr)' }, gap: 1.5 }}>
              <TextField
                size="small"
                label="Rule Name"
                value={rule.name}
                onChange={(e) => updateRule(rule.id, { name: e.target.value })}
              />
              <TextField
                select
                size="small"
                label="Approval Stage"
                value={rule.stage}
                onChange={(e) => updateRule(rule.id, { stage: e.target.value as ApprovalStage })}
              >
                {STAGES.map((st) => (
                  <MenuItem key={st.value} value={st.value}>
                    {st.label}
                  </MenuItem>
                ))}
              </TextField>
              <TextField
                select
                size="small"
                label="Approval Mode"
                value={rule.mode}
                onChange={(e) => updateRule(rule.id, { mode: e.target.value as ApprovalMode })}
              >
                <MenuItem value="SYSTEM">Automatic / System Approval</MenuItem>
                <MenuItem value="HIERARCHY">Management Hierarchy Approval</MenuItem>
                <MenuItem value="FIXED_WORKFLOW">Fixed Multi-Level Workflow</MenuItem>
              </TextField>
              <TextField
                select
                size="small"
                label="Rejection Behavior"
                value={rule.rejectionBehavior}
                onChange={(e) =>
                  updateRule(rule.id, {
                    rejectionBehavior: e.target.value as CategoryApprovalRule['rejectionBehavior'],
                  })
                }
              >
                <MenuItem value="REJECT_REQUEST">Reject Request</MenuItem>
                <MenuItem value="RETURN_FOR_REVISION">Return for Revision</MenuItem>
                <MenuItem value="CUSTOM_STEP">Route to Custom Step</MenuItem>
              </TextField>
            </Box>

            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 2 }}>
              <FormControlLabel
                control={
                  <Switch
                    checked={rule.allowDelegation}
                    onChange={(e) => updateRule(rule.id, { allowDelegation: e.target.checked })}
                  />
                }
                label="Allow Delegation"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={rule.allowSelfApproval}
                    onChange={(e) => updateRule(rule.id, { allowSelfApproval: e.target.checked })}
                  />
                }
                label="Allow Self-Approval (Override)"
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={rule.autoCreateWorkOrder ?? true}
                    onChange={(e) => updateRule(rule.id, { autoCreateWorkOrder: e.target.checked })}
                  />
                }
                label="Auto-Create Work Order on Approval"
              />
            </Box>

            <Divider />

            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <Typography variant="subtitle2" fontWeight={700}>
                Conditions (Cost, Priority, Department, Custom Fields)
              </Typography>
              <Button size="small" startIcon={<Add />} onClick={() => addCondition(rule.id)}>
                Add Condition
              </Button>
            </Box>

            {(rule.conditionGroup?.rules ?? []).map((cr) => (
              <Box key={cr.id} sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
                <TextField
                  select
                  size="small"
                  label="Field"
                  value={cr.field}
                  onChange={(e) =>
                    updateRule(rule.id, {
                      conditionGroup: {
                        logic: rule.conditionGroup?.logic ?? 'AND',
                        rules: (rule.conditionGroup?.rules ?? []).map((x) =>
                          x.id === cr.id ? { ...x, field: e.target.value as WorkflowConditionField } : x,
                        ),
                      },
                    })
                  }
                  sx={{ minWidth: 160 }}
                >
                  <MenuItem value="estimatedCost">Estimated Cost</MenuItem>
                  <MenuItem value="actualCost">Actual Cost</MenuItem>
                  <MenuItem value="priority">Request Priority</MenuItem>
                  <MenuItem value="requesterDepartmentId">Requester Department</MenuItem>
                  <MenuItem value="assetId">Product / Asset</MenuItem>
                  <MenuItem value="workType">Work Type</MenuItem>
                  <MenuItem value="customField">Custom Field</MenuItem>
                </TextField>
                <TextField
                  select
                  size="small"
                  label="Operator"
                  value={cr.operator}
                  onChange={(e) =>
                    updateRule(rule.id, {
                      conditionGroup: {
                        logic: rule.conditionGroup?.logic ?? 'AND',
                        rules: (rule.conditionGroup?.rules ?? []).map((x) =>
                          x.id === cr.id ? { ...x, operator: e.target.value as WorkflowConditionOperator } : x,
                        ),
                      },
                    })
                  }
                  sx={{ minWidth: 140 }}
                >
                  <MenuItem value="equals">Equals</MenuItem>
                  <MenuItem value="gt">Greater Than</MenuItem>
                  <MenuItem value="gte">Greater or Equal</MenuItem>
                  <MenuItem value="lt">Less Than</MenuItem>
                  <MenuItem value="between">Between</MenuItem>
                </TextField>
                <TextField
                  size="small"
                  label="Value"
                  value={String(cr.value ?? '')}
                  onChange={(e) =>
                    updateRule(rule.id, {
                      conditionGroup: {
                        logic: rule.conditionGroup?.logic ?? 'AND',
                        rules: (rule.conditionGroup?.rules ?? []).map((x) =>
                          x.id === cr.id ? { ...x, value: e.target.value } : x,
                        ),
                      },
                    })
                  }
                  sx={{ minWidth: 130 }}
                />
                {cr.operator === 'between' && (
                  <TextField
                    size="small"
                    type="number"
                    label="Max Value"
                    value={cr.secondaryValue ?? ''}
                    onChange={(e) =>
                      updateRule(rule.id, {
                        conditionGroup: {
                          logic: rule.conditionGroup?.logic ?? 'AND',
                          rules: (rule.conditionGroup?.rules ?? []).map((x) =>
                            x.id === cr.id ? { ...x, secondaryValue: Number(e.target.value) } : x,
                          ),
                        },
                      })
                    }
                    sx={{ width: 130 }}
                  />
                )}
                <IconButton
                  size="small"
                  onClick={() =>
                    updateRule(rule.id, {
                      conditionGroup: {
                        logic: rule.conditionGroup?.logic ?? 'AND',
                        rules: (rule.conditionGroup?.rules ?? []).filter((x) => x.id !== cr.id),
                      },
                    })
                  }
                >
                  <DeleteOutline fontSize="small" />
                </IconButton>
              </Box>
            ))}

            {rule.mode !== 'SYSTEM' && (
              <>
                <Divider />
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Typography variant="subtitle2" fontWeight={700}>
                    Approval Levels ({rule.levels.length})
                  </Typography>
                  <Button size="small" startIcon={<Add />} onClick={() => addLevel(rule.id)}>
                    Add Approval Level
                  </Button>
                </Box>
                {rule.levels.map((lv, idx) => (
                  <Box
                    key={idx}
                    sx={{ p: 1.5, borderRadius: 1.5, border: '1px solid', borderColor: 'divider', display: 'flex', flexDirection: 'column', gap: 1.25 }}
                  >
                    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1.5fr 1fr 1fr 100px' }, gap: 1.25 }}>
                      <TextField
                        size="small"
                        label="Level Label"
                        value={lv.label}
                        onChange={(e) => updateLevel(rule.id, idx, { label: e.target.value })}
                      />
                      <TextField
                        select
                        size="small"
                        label="Execution Order"
                        value={lv.orderType}
                        onChange={(e) => updateLevel(rule.id, idx, { orderType: e.target.value as ApprovalOrderType })}
                      >
                        <MenuItem value="SEQUENTIAL">Sequential</MenuItem>
                        <MenuItem value="PARALLEL">Parallel</MenuItem>
                      </TextField>
                      <TextField
                        select
                        size="small"
                        label="Completion Rule"
                        value={lv.completionRule}
                        onChange={(e) =>
                          updateLevel(rule.id, idx, { completionRule: e.target.value as ApprovalCompletionRule })
                        }
                      >
                        <MenuItem value="ALL_MUST_APPROVE">All Must Approve</MenuItem>
                        <MenuItem value="ANY_ONE">Any-One Approval</MenuItem>
                      </TextField>
                      <TextField
                        size="small"
                        type="number"
                        label="SLA (h)"
                        value={lv.slaHours ?? 24}
                        onChange={(e) => updateLevel(rule.id, idx, { slaHours: Math.max(1, Number(e.target.value) || 1) })}
                      />
                    </Box>
                    <Autocomplete
                      multiple
                      size="small"
                      options={activeUsers}
                      value={activeUsers.filter((u) => lv.approverUids.includes(u.uid))}
                      onChange={(_, val) => updateLevel(rule.id, idx, { approverUids: val.map((v) => v.uid) })}
                      getOptionLabel={(u) => `${u.firstName} ${u.lastName} (@${u.username})`}
                      isOptionEqualToValue={(a, b) => a.uid === b.uid}
                      renderInput={(params) => <TextField {...params} label="Level Approvers" />}
                    />
                  </Box>
                ))}
              </>
            )}
          </CardContent>
        </Card>
      ))}
    </Box>
  );
};
