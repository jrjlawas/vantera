import React, { useEffect, useMemo, useState } from 'react';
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
  Tooltip,
  Typography,
} from '@mui/material';
import {
  Add,
  ArrowBack,
  ArrowForward,
  CheckCircle,
  DeleteOutline,
  DragIndicator,
  Publish,
  Save,
  Visibility,
} from '@mui/icons-material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from '@/services/firebase/config';
import {
  getCategoryStatuses,
  publishWorkflowVersion,
  saveCategoryStatus,
  saveWorkflowDraft,
} from '@/services/operations/workflowEngineService';
import { useAuthStore } from '@/stores/authStore';
import { Role, UserProfile } from '@/types/auth';
import {
  ApprovalStage,
  EscalationActionType,
  StageAssignmentType,
  StatusClassification,
  WorkCategoryWorkflowVersion,
  WorkflowConditionField,
  WorkflowConditionOperator,
  WorkflowConditionRule,
  WorkflowResponsibility,
  WorkflowStep,
  WorkflowTransition,
  WorkRequestCategory,
} from '@/types/work';

const ASSIGNMENT_TYPES: { value: StageAssignmentType; label: string }[] = [
  { value: 'FIXED_USER', label: 'A. Fixed User Assignment' },
  { value: 'ROLE_BASED', label: 'B. Role-Based Assignment' },
  { value: 'PREVIOUS_STAGE_ACTOR', label: 'C. Previous Stage Actor' },
  { value: 'ORIGINAL_CREATOR', label: 'D. Original Service Counter Creator' },
  { value: 'DEPARTMENT_BASED', label: 'E. Department-Based Assignment' },
  { value: 'WORK_ORDER_ASSIGNEE', label: 'F. Work Order Assignee' },
  { value: 'MANAGER_APPROVER', label: 'G. Manager / Approver Assignment' },
];

const RESPONSIBILITIES: WorkflowResponsibility[] = [
  'Service Counter Personnel',
  'Work Request Evaluator',
  'Work Request Approver',
  'Work Order Manager',
  'Designer',
  'Design Reviewer',
  'Design Approver',
  'Quality Assurance Personnel',
  'Releasing Personnel',
  'Workflow Administrator',
];

const CONDITION_FIELDS: { value: WorkflowConditionField; label: string }[] = [
  { value: 'priority', label: 'Work Priority' },
  { value: 'estimatedCost', label: 'Estimated Cost' },
  { value: 'actualCost', label: 'Actual Cost' },
  { value: 'requesterDepartmentId', label: 'Requester Department' },
  { value: 'assignedDepartmentId', label: 'Assigned Department' },
  { value: 'assetId', label: 'Product / Asset' },
  { value: 'workType', label: 'Request Type' },
  { value: 'approvalResult', label: 'Approval Result' },
  { value: 'customField', label: 'Custom Form Field' },
];

const OPERATORS: { value: WorkflowConditionOperator; label: string }[] = [
  { value: 'equals', label: 'Equals' },
  { value: 'not_equals', label: 'Not Equals' },
  { value: 'gt', label: 'Greater Than (>)' },
  { value: 'gte', label: 'Greater or Equal (>=)' },
  { value: 'lt', label: 'Less Than (<)' },
  { value: 'between', label: 'Between' },
  { value: 'contains', label: 'Contains' },
  { value: 'in', label: 'In List (comma-separated)' },
];

export const WorkflowDesignerPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { profile } = useAuthStore();

  const [selectedCategoryId, setSelectedCategoryId] = useState(searchParams.get('categoryId') || '');
  const [workflowName, setWorkflowName] = useState('');
  const [activeVersionId, setActiveVersionId] = useState<string | undefined>(undefined);
  const [steps, setSteps] = useState<WorkflowStep[]>([]);
  const [transitions, setTransitions] = useState<WorkflowTransition[]>([]);
  const [selectedStepId, setSelectedStepId] = useState<string | null>(null);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [showPreview, setShowPreview] = useState(true);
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

  const { data: teams = [] } = useQuery({
    queryKey: ['teams'],
    queryFn: async () => {
      const snap = await getDocs(collection(db, 'teams'));
      return snap.docs
        .map((d) => ({ id: d.id, ...d.data() }) as { id: string; name: string; status?: string })
        .filter((t) => t.status === 'Active');
    },
  });

  const { data: roles = [] } = useQuery({
    queryKey: ['roles-designer'],
    queryFn: async () => {
      const snap = await getDocs(collection(db, 'roles'));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Role);
    },
  });

  const { data: departments = [] } = useQuery({
    queryKey: ['departments-designer'],
    queryFn: async () => {
      const snap = await getDocs(collection(db, 'departments'));
      return snap.docs
        .map((d) => ({ id: d.id, ...d.data() }) as { id: string; name: string; status?: string })
        .filter((d) => d.status === 'Active');
    },
  });

  useEffect(() => {
    if (!selectedCategoryId && categories.length > 0) {
      setSelectedCategoryId(categories[0].id);
    }
  }, [categories, selectedCategoryId]);

  const { data: statuses = [] } = useQuery({
    queryKey: ['category-statuses', selectedCategoryId],
    queryFn: () => getCategoryStatuses(selectedCategoryId),
    enabled: Boolean(selectedCategoryId),
  });

  const { data: versions = [] } = useQuery({
    queryKey: ['category-workflow-versions', selectedCategoryId],
    queryFn: async () => {
      const snap = await getDocs(
        query(collection(db, 'workCategoryWorkflowVersions'), where('categoryId', '==', selectedCategoryId)),
      );
      return snap.docs
        .map((d) => ({ id: d.id, ...d.data() }) as WorkCategoryWorkflowVersion)
        .sort((a, b) => b.version - a.version);
    },
    enabled: Boolean(selectedCategoryId),
  });

  useEffect(() => {
    if (!selectedCategoryId) return;
    const cat = categories.find((c) => c.id === selectedCategoryId);
    const latestDraftOrPub =
      versions.find((v) => v.state === 'Draft') ??
      versions.find((v) => v.state === 'Published') ??
      versions[0];
    if (latestDraftOrPub) {
      setActiveVersionId(latestDraftOrPub.id);
      setWorkflowName(latestDraftOrPub.name);
      setSteps(latestDraftOrPub.steps ?? []);
      setTransitions(latestDraftOrPub.transitions ?? []);
      setSelectedStepId(latestDraftOrPub.steps?.[0]?.id ?? null);
    } else {
      setActiveVersionId(undefined);
      setWorkflowName(cat ? `${cat.name} Operational Workflow` : 'Operational Workflow');
      setSteps([]);
      setTransitions([]);
      setSelectedStepId(null);
    }
  }, [selectedCategoryId, versions, categories]);

  const selectedStep = useMemo(
    () => steps.find((s) => s.id === selectedStepId) ?? null,
    [steps, selectedStepId],
  );

  const handleAddStep = () => {
    const defaultStatus = statuses[Math.min(steps.length, Math.max(0, statuses.length - 1))];
    const newStep: WorkflowStep = {
      id: `step_${crypto.randomUUID().slice(0, 8)}`,
      stepName: `Step ${steps.length + 1}`,
      sequence: steps.length + 1,
      associatedStatusId: defaultStatus?.id ?? '',
      associatedStatusName: defaultStatus?.statusName ?? 'In Progress',
      associatedStatusCode: defaultStatus?.statusCode ?? 'IN_PROGRESS',
      responsiblePersonnelUids: [],
      requiredAction: 'Review and process work item',
      approvalRequired: false,
      requiresRemarks: false,
      requiresAttachment: false,
      slaHours: 24,
      nextStepIds: [],
    };
    const nextSteps = [...steps, newStep];
    setSteps(nextSteps);
    setSelectedStepId(newStep.id);
  };

  const updateStep = (stepId: string, patch: Partial<WorkflowStep>) => {
    setSteps((prev) => prev.map((s) => (s.id === stepId ? { ...s, ...patch } : s)));
  };

  const removeStep = (stepId: string) => {
    setSteps((prev) =>
      prev
        .filter((s) => s.id !== stepId)
        .map((s, idx) => ({
          ...s,
          sequence: idx + 1,
          nextStepIds: s.nextStepIds.filter((nid) => nid !== stepId),
        })),
    );
    setTransitions((prev) => prev.filter((t) => t.fromStepId !== stepId && t.toStepId !== stepId));
    if (selectedStepId === stepId) setSelectedStepId(null);
  };

  const handleDropReorder = (targetIdx: number) => {
    if (dragIdx === null || dragIdx === targetIdx) return;
    const next = [...steps];
    const [moved] = next.splice(dragIdx, 1);
    next.splice(targetIdx, 0, moved);
    setSteps(next.map((s, idx) => ({ ...s, sequence: idx + 1 })));
    setDragIdx(null);
  };

  const addTransition = (fromStepId: string) => {
    const other = steps.find((s) => s.id !== fromStepId);
    if (!other) return;
    const newT: WorkflowTransition = {
      id: `tr_${crypto.randomUUID().slice(0, 8)}`,
      fromStepId,
      toStepId: other.id,
      label: `To ${other.stepName}`,
      priority: transitions.filter((t) => t.fromStepId === fromStepId).length + 1,
      conditionGroup: { logic: 'AND', rules: [] },
    };
    setTransitions((prev) => [...prev, newT]);
  };

  const updateTransition = (trId: string, patch: Partial<WorkflowTransition>) => {
    setTransitions((prev) => prev.map((t) => (t.id === trId ? { ...t, ...patch } : t)));
  };

  const addConditionRule = (trId: string) => {
    setTransitions((prev) =>
      prev.map((t) => {
        if (t.id !== trId) return t;
        const rule: WorkflowConditionRule = {
          id: `cr_${crypto.randomUUID().slice(0, 6)}`,
          field: 'priority',
          operator: 'equals',
          value: 'High',
        };
        return {
          ...t,
          conditionGroup: {
            logic: t.conditionGroup?.logic ?? 'AND',
            rules: [...(t.conditionGroup?.rules ?? []), rule],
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
      const saved = await saveWorkflowDraft(
        {
          id: activeVersionId,
          categoryId: selectedCategoryId,
          name: workflowName || 'Operational Workflow',
          steps,
          transitions,
        },
        profile,
      );
      setActiveVersionId(saved.id);
      await queryClient.invalidateQueries({ queryKey: ['category-workflow-versions', selectedCategoryId] });
      setSuccess(`Saved workflow draft v${saved.version}.`);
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
      const saved = await saveWorkflowDraft(
        {
          id: activeVersionId,
          categoryId: selectedCategoryId,
          name: workflowName || 'Operational Workflow',
          steps,
          transitions,
        },
        profile,
      );
      await publishWorkflowVersion(saved.id, profile);
      setActiveVersionId(saved.id);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['category-workflow-versions', selectedCategoryId] }),
        queryClient.invalidateQueries({ queryKey: ['work-categories'] }),
      ]);
      setSuccess(`Published workflow v${saved.version}! New transactions for this category will use v${saved.version}.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to publish workflow.');
    } finally {
      setSaving(false);
    }
  };

  const activeUsers = users.filter((u) => u.status === 'Active');

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1.5 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
          <Button variant="outlined" size="small" startIcon={<ArrowBack />} onClick={() => navigate('/work-categories')}>
            Categories
          </Button>
          <Box>
            <Typography variant="h5" fontWeight={700}>
              Visual Workflow Builder
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Design category-specific operational steps, conditional transitions, SLA rules, and versioned releases.
            </Typography>
          </Box>
        </Box>
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
          <Button
            variant="outlined"
            startIcon={<Visibility />}
            onClick={() => setShowPreview((p) => !p)}
          >
            {showPreview ? 'Hide Preview' : 'Preview Workflow'}
          </Button>
          <Button variant="outlined" startIcon={<Save />} disabled={saving || !selectedCategoryId} onClick={handleSaveDraft}>
            Save Draft
          </Button>
          <Button variant="contained" startIcon={<Publish />} disabled={saving || steps.length === 0} onClick={handlePublish}>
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
            label="Workflow Name"
            value={workflowName}
            onChange={(e) => setWorkflowName(e.target.value)}
            sx={{ flex: 1, minWidth: 220 }}
          />
          <TextField
            select
            size="small"
            label="Version History"
            value={activeVersionId ?? ''}
            onChange={(e) => {
              const ver = versions.find((v) => v.id === e.target.value);
              if (ver) {
                setActiveVersionId(ver.id);
                setWorkflowName(ver.name);
                setSteps(ver.steps ?? []);
                setTransitions(ver.transitions ?? []);
                setSelectedStepId(ver.steps?.[0]?.id ?? null);
              }
            }}
            sx={{ minWidth: 200 }}
          >
            {versions.map((v) => (
              <MenuItem key={v.id} value={v.id}>
                v{v.version} — {v.state}
              </MenuItem>
            ))}
          </TextField>
        </CardContent>
      </Card>

      {showPreview && steps.length > 0 && (
        <Card>
          <CardContent sx={{ p: 2.5 }}>
            <Typography variant="subtitle2" fontWeight={700} gutterBottom>
              Workflow Visual Preview ({steps.length} Steps)
            </Typography>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, overflowX: 'auto', pb: 1 }}>
              {steps.map((st, idx) => (
                <React.Fragment key={st.id}>
                  <Box
                    onClick={() => setSelectedStepId(st.id)}
                    sx={{
                      minWidth: 190,
                      p: 1.5,
                      borderRadius: 2,
                      border: '2px solid',
                      borderColor: selectedStepId === st.id ? 'primary.main' : 'divider',
                      bgcolor: selectedStepId === st.id ? 'action.selected' : 'background.paper',
                      cursor: 'pointer',
                      flexShrink: 0,
                    }}
                  >
                    <Typography variant="caption" color="text.secondary" fontWeight={700}>
                      STEP {idx + 1}
                    </Typography>
                    <Typography variant="body2" fontWeight={700} noWrap>
                      {st.stepName}
                    </Typography>
                    <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap', mt: 0.75 }}>
                      <Chip size="small" label={st.associatedStatusName || 'No Status'} color="primary" variant="outlined" />
                      {st.isDesignStage && <Chip size="small" label="Design Prep" color="info" />}
                      {st.isDesignReviewStage && <Chip size="small" label="Design Review" color="secondary" />}
                      {st.assignmentType === 'ORIGINAL_CREATOR' && (
                        <Chip size="small" label="Origin Creator" color="secondary" variant="outlined" />
                      )}
                      {st.approvalRequired && <Chip size="small" label="Approval" color="warning" />}
                      {st.slaHours && <Chip size="small" label={`${st.slaHours}h SLA`} variant="outlined" />}
                    </Box>
                  </Box>
                  {idx < steps.length - 1 && <ArrowForward color="action" sx={{ flexShrink: 0 }} />}
                </React.Fragment>
              ))}
            </Box>
          </CardContent>
        </Card>
      )}

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: '360px 1fr' }, gap: 2.5 }}>
        {/* Left: Step List (Drag & Drop) */}
        <Card>
          <CardContent sx={{ p: 2, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <Typography variant="subtitle1" fontWeight={700}>
                Workflow Steps
              </Typography>
              <Button size="small" variant="contained" startIcon={<Add />} onClick={handleAddStep}>
                Add Step
              </Button>
            </Box>
            {statuses.length === 0 && (
              <Alert severity="warning" sx={{ py: 0.5 }}>
                This category has no custom statuses yet. Add statuses in Work Categories → Statuses.
              </Alert>
            )}
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
              {steps.map((st, idx) => (
                <Box
                  key={st.id}
                  draggable
                  onDragStart={() => setDragIdx(idx)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => handleDropReorder(idx)}
                  onClick={() => setSelectedStepId(st.id)}
                  sx={{
                    p: 1.25,
                    borderRadius: 1.5,
                    border: '1px solid',
                    borderColor: selectedStepId === st.id ? 'primary.main' : 'divider',
                    bgcolor: selectedStepId === st.id ? 'action.selected' : 'transparent',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    cursor: 'pointer',
                  }}
                >
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0 }}>
                    <DragIndicator fontSize="small" color="action" sx={{ cursor: 'grab' }} />
                    <Box sx={{ minWidth: 0 }}>
                      <Typography variant="body2" fontWeight={700} noWrap>
                        {idx + 1}. {st.stepName}
                      </Typography>
                      <Typography variant="caption" color="text.secondary" noWrap display="block">
                        Status: {st.associatedStatusName}
                      </Typography>
                    </Box>
                  </Box>
                  <Tooltip title="Remove Step">
                    <IconButton
                      size="small"
                      color="error"
                      onClick={(e) => {
                        e.stopPropagation();
                        removeStep(st.id);
                      }}
                    >
                      <DeleteOutline fontSize="small" />
                    </IconButton>
                  </Tooltip>
                </Box>
              ))}
              {steps.length === 0 && (
                <Typography variant="body2" color="text.secondary">
                  Click &quot;Add Step&quot; to begin building this category&apos;s workflow.
                </Typography>
              )}
            </Box>
          </CardContent>
        </Card>

        {/* Right: Step & Conditional Transitions Editor */}
        <Card>
          <CardContent sx={{ p: 2.5, display: 'flex', flexDirection: 'column', gap: 2 }}>
            {!selectedStep ? (
              <Typography variant="body2" color="text.secondary">
                Select a workflow step on the left to configure its status, personnel, SLA, and conditional transitions.
              </Typography>
            ) : (
              <>
                <Typography variant="subtitle1" fontWeight={700}>
                  Configure Step: {selectedStep.stepName}
                </Typography>
                <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1.5 }}>
                  <TextField
                    size="small"
                    label="Step Name"
                    value={selectedStep.stepName}
                    onChange={(e) => updateStep(selectedStep.id, { stepName: e.target.value })}
                  />
                  <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
                    <Autocomplete
                      freeSolo
                      size="small"
                      options={statuses}
                      value={
                        statuses.find((x) => x.id === selectedStep.associatedStatusId) ??
                        selectedStep.associatedStatusName ??
                        ''
                      }
                      inputValue={selectedStep.associatedStatusName ?? ''}
                      getOptionLabel={(opt) =>
                        typeof opt === 'string' ? opt : `${opt.statusName} (${opt.classification})`
                      }
                      isOptionEqualToValue={(opt, val) =>
                        typeof val === 'string' ? opt.statusName === val : opt.id === val.id
                      }
                      onChange={(_, val) => {
                        if (val && typeof val !== 'string') {
                          updateStep(selectedStep.id, {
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
                          updateStep(selectedStep.id, {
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
                            updateStep(selectedStep.id, {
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
                            updateStep(selectedStep.id, {
                              associatedStatusId: code ? `custom_${code.toLowerCase()}` : '',
                              associatedStatusName: newInputValue,
                              associatedStatusCode: code,
                            });
                          }
                        }
                      }}
                      renderInput={(params) => (
                        <TextField
                          {...params}
                          label="Associated Category Status"
                          placeholder="Select or type custom status"
                        />
                      )}
                    />
                    {selectedCategoryId &&
                      profile &&
                      selectedStep.associatedStatusName.trim() &&
                      !statuses.some(
                        (x) =>
                          x.id === selectedStep.associatedStatusId ||
                          x.statusName.toLowerCase() === selectedStep.associatedStatusName.trim().toLowerCase(),
                      ) && (
                        <Button
                          size="small"
                          variant="text"
                          startIcon={<Add />}
                          sx={{ alignSelf: 'flex-start', py: 0 }}
                          onClick={async () => {
                            try {
                              const statusName = selectedStep.associatedStatusName.trim();
                              const statusCode =
                                selectedStep.associatedStatusCode ||
                                statusName
                                  .toUpperCase()
                                  .replace(/[^A-Z0-9]+/g, '_')
                                  .replace(/^_|_$/g, '');
                              const classification: StatusClassification = 'Custom';
                              const savedId = await saveCategoryStatus(
                                {
                                  categoryId: selectedCategoryId,
                                  statusName,
                                  statusCode,
                                  description: `Workflow status for ${statusName}`,
                                  color: '#1976d2',
                                  icon: 'label',
                                  sequenceNumber: statuses.length + 1,
                                  classification,
                                  isInitial: statuses.length === 0,
                                  isFinal: false,
                                  isSuccessfulCompletion: false,
                                  isCancelled: false,
                                  requiresRemarks: selectedStep.requiresRemarks,
                                  requiresAttachment: selectedStep.requiresAttachment,
                                  requiresChecklist: false,
                                  notifyAssigned: true,
                                  notifyRequester: true,
                                  isActive: true,
                                },
                                profile,
                              );
                              updateStep(selectedStep.id, {
                                associatedStatusId: savedId,
                                associatedStatusName: statusName,
                                associatedStatusCode: statusCode,
                              });
                              await queryClient.invalidateQueries({
                                queryKey: ['category-statuses', selectedCategoryId],
                              });
                              setSuccess(`Saved "${statusName}" to Category Statuses.`);
                            } catch (err: unknown) {
                              setError(err instanceof Error ? err.message : 'Failed to save category status.');
                            }
                          }}
                        >
                          Save &ldquo;{selectedStep.associatedStatusName.trim()}&rdquo; to Category Statuses
                        </Button>
                      )}
                  </Box>
                  <TextField
                    select
                    size="small"
                    label="Responsible Team"
                    value={selectedStep.responsibleTeamId ?? ''}
                    onChange={(e) => updateStep(selectedStep.id, { responsibleTeamId: e.target.value })}
                  >
                    <MenuItem value="">Inherit Category Default</MenuItem>
                    {teams.map((t) => (
                      <MenuItem key={t.id} value={t.id}>
                        {t.name}
                      </MenuItem>
                    ))}
                  </TextField>
                  <TextField
                    size="small"
                    type="number"
                    label="SLA Duration (Hours)"
                    value={selectedStep.slaHours ?? 24}
                    onChange={(e) => updateStep(selectedStep.id, { slaHours: Math.max(1, Number(e.target.value) || 1) })}
                  />
                </Box>

                <Autocomplete
                  multiple
                  size="small"
                  options={activeUsers}
                  value={activeUsers.filter((u) => selectedStep.responsiblePersonnelUids.includes(u.uid))}
                  onChange={(_, val) => updateStep(selectedStep.id, { responsiblePersonnelUids: val.map((v) => v.uid) })}
                  getOptionLabel={(u) => `${u.firstName} ${u.lastName} (@${u.username})`}
                  isOptionEqualToValue={(a, b) => a.uid === b.uid}
                  renderInput={(params) => <TextField {...params} label="Responsible Personnel (Fixed / Default)" />}
                />

                <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1.5 }}>
                  <TextField
                    select
                    size="small"
                    label="Stage Assignment Type"
                    value={selectedStep.assignmentType ?? 'FIXED_USER'}
                    onChange={(e) =>
                      updateStep(selectedStep.id, { assignmentType: e.target.value as StageAssignmentType })
                    }
                  >
                    {ASSIGNMENT_TYPES.map((at) => (
                      <MenuItem key={at.value} value={at.value}>
                        {at.label}
                      </MenuItem>
                    ))}
                  </TextField>
                  <TextField
                    select
                    size="small"
                    label="Workflow Responsibility"
                    value={selectedStep.responsibility ?? ''}
                    onChange={(e) =>
                      updateStep(selectedStep.id, {
                        responsibility: (e.target.value || undefined) as WorkflowResponsibility | undefined,
                      })
                    }
                  >
                    <MenuItem value="">None</MenuItem>
                    {RESPONSIBILITIES.map((resp) => (
                      <MenuItem key={resp} value={resp}>
                        {resp}
                      </MenuItem>
                    ))}
                  </TextField>

                  {selectedStep.assignmentType === 'ROLE_BASED' && (
                    <TextField
                      select
                      size="small"
                      label="Assigned Role"
                      value={selectedStep.assignedRoleId ?? ''}
                      onChange={(e) => updateStep(selectedStep.id, { assignedRoleId: e.target.value })}
                    >
                      {roles.map((r) => (
                        <MenuItem key={r.id} value={r.id}>
                          {r.name}
                        </MenuItem>
                      ))}
                    </TextField>
                  )}

                  {selectedStep.assignmentType === 'DEPARTMENT_BASED' && (
                    <TextField
                      select
                      size="small"
                      label="Assigned Department"
                      value={selectedStep.assignedDepartmentId ?? ''}
                      onChange={(e) => updateStep(selectedStep.id, { assignedDepartmentId: e.target.value })}
                    >
                      {departments.map((d) => (
                        <MenuItem key={d.id} value={d.id}>
                          {d.name}
                        </MenuItem>
                      ))}
                    </TextField>
                  )}

                  <TextField
                    select
                    size="small"
                    label="Fallback User (If Assignee Inactive)"
                    value={selectedStep.fallbackUserId ?? ''}
                    onChange={(e) => updateStep(selectedStep.id, { fallbackUserId: e.target.value })}
                  >
                    <MenuItem value="">None</MenuItem>
                    {activeUsers.map((u) => (
                      <MenuItem key={u.uid} value={u.uid}>
                        {u.firstName} {u.lastName}
                      </MenuItem>
                    ))}
                  </TextField>
                </Box>

                <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.5, p: 1.25, borderRadius: 1.5, bgcolor: 'action.hover' }}>
                  <FormControlLabel
                    control={
                      <Switch
                        size="small"
                        checked={Boolean(selectedStep.isDesignStage)}
                        onChange={(e) => updateStep(selectedStep.id, { isDesignStage: e.target.checked })}
                      />
                    }
                    label="Design Preparation Stage"
                  />
                  <FormControlLabel
                    control={
                      <Switch
                        size="small"
                        checked={Boolean(selectedStep.isDesignReviewStage)}
                        onChange={(e) =>
                          updateStep(selectedStep.id, {
                            isDesignReviewStage: e.target.checked,
                            requiresDesignApproval: e.target.checked ? true : selectedStep.requiresDesignApproval,
                          })
                        }
                      />
                    }
                    label="Design Review Stage (Auto-Assigns Reviewer)"
                  />
                  <FormControlLabel
                    control={
                      <Switch
                        size="small"
                        checked={Boolean(selectedStep.requiresDesignApproval)}
                        onChange={(e) => updateStep(selectedStep.id, { requiresDesignApproval: e.target.checked })}
                      />
                    }
                    label="Lock Next Stage Until Design Approved"
                  />
                  {selectedStep.isDesignReviewStage && (
                    <TextField
                      select
                      size="small"
                      label="Design Rejection Behavior"
                      value={selectedStep.rejectionBehavior ?? 'RETURN_EVALUATION'}
                      onChange={(e) =>
                        updateStep(selectedStep.id, {
                          rejectionBehavior: e.target.value as WorkflowStep['rejectionBehavior'],
                        })
                      }
                      sx={{ minWidth: 210 }}
                    >
                      <MenuItem value="RETURN_EVALUATION">Return for Evaluation</MenuItem>
                      <MenuItem value="CANCEL_WO">Cancel Work Order</MenuItem>
                      <MenuItem value="CUSTOM_STEP">Hold / Custom Step</MenuItem>
                    </TextField>
                  )}
                </Box>

                <TextField
                  size="small"
                  label="Required Action"
                  value={selectedStep.requiredAction}
                  onChange={(e) => updateStep(selectedStep.id, { requiredAction: e.target.value })}
                />

                <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.5 }}>
                  <FormControlLabel
                    control={
                      <Switch
                        checked={selectedStep.approvalRequired}
                        onChange={(e) => updateStep(selectedStep.id, { approvalRequired: e.target.checked })}
                      />
                    }
                    label="Approval Required"
                  />
                  {selectedStep.approvalRequired && (
                    <TextField
                      select
                      size="small"
                      label="Approval Stage"
                      value={selectedStep.approvalStage ?? 'INITIAL_REQUEST'}
                      onChange={(e) => updateStep(selectedStep.id, { approvalStage: e.target.value as ApprovalStage })}
                      sx={{ minWidth: 200 }}
                    >
                      <MenuItem value="INITIAL_REQUEST">Initial Work Request</MenuItem>
                      <MenuItem value="WO_CREATION">Work Order Creation</MenuItem>
                      <MenuItem value="COST_BUDGET">Cost / Budget Approval</MenuItem>
                      <MenuItem value="ADDITIONAL_WORK">Additional Work</MenuItem>
                      <MenuItem value="CHANGE_OF_SCOPE">Change of Scope</MenuItem>
                      <MenuItem value="COMPLETION">Completion / Acceptance</MenuItem>
                      <MenuItem value="CUSTOM">Custom Stage</MenuItem>
                    </TextField>
                  )}
                  <FormControlLabel
                    control={
                      <Switch
                        checked={selectedStep.requiresRemarks}
                        onChange={(e) => updateStep(selectedStep.id, { requiresRemarks: e.target.checked })}
                      />
                    }
                    label="Remarks Mandatory"
                  />
                  <FormControlLabel
                    control={
                      <Switch
                        checked={selectedStep.requiresAttachment}
                        onChange={(e) => updateStep(selectedStep.id, { requiresAttachment: e.target.checked })}
                      />
                    }
                    label="Attachment Mandatory"
                  />
                </Box>

                <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1.5 }}>
                  <TextField
                    select
                    size="small"
                    label="SLA Escalation Action"
                    value={selectedStep.escalationRule?.action ?? 'notify_manager'}
                    onChange={(e) =>
                      updateStep(selectedStep.id, {
                        escalationRule: {
                          enabled: true,
                          action: e.target.value as EscalationActionType,
                          targetUid: selectedStep.escalationRule?.targetUid,
                        },
                      })
                    }
                  >
                    <MenuItem value="notify_manager">Notify Manager</MenuItem>
                    <MenuItem value="reassign_coordinator">Reassign to Coordinator</MenuItem>
                    <MenuItem value="auto_escalate_priority">Auto-Escalate Priority</MenuItem>
                    <MenuItem value="notify_admin">Notify Platform Admin</MenuItem>
                  </TextField>
                  <TextField
                    select
                    size="small"
                    label="Escalation Target User"
                    value={selectedStep.escalationRule?.targetUid ?? ''}
                    onChange={(e) =>
                      updateStep(selectedStep.id, {
                        escalationRule: {
                          enabled: true,
                          action: selectedStep.escalationRule?.action ?? 'notify_manager',
                          targetUid: e.target.value,
                        },
                      })
                    }
                  >
                    <MenuItem value="">None</MenuItem>
                    {activeUsers.map((u) => (
                      <MenuItem key={u.uid} value={u.uid}>
                        {u.firstName} {u.lastName}
                      </MenuItem>
                    ))}
                  </TextField>
                </Box>

                <Divider />

                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Typography variant="subtitle2" fontWeight={700}>
                    Transitions &amp; Conditional Branching
                  </Typography>
                  <Button
                    size="small"
                    variant="outlined"
                    startIcon={<Add />}
                    disabled={steps.length < 2}
                    onClick={() => addTransition(selectedStep.id)}
                  >
                    Add Transition
                  </Button>
                </Box>

                {transitions
                  .filter((t) => t.fromStepId === selectedStep.id)
                  .map((tr) => (
                    <Box
                      key={tr.id}
                      sx={{ p: 1.5, borderRadius: 1.5, border: '1px solid', borderColor: 'divider', display: 'flex', flexDirection: 'column', gap: 1.25 }}
                    >
                      <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center' }}>
                        <TextField
                          size="small"
                          label="Transition Label"
                          value={tr.label}
                          onChange={(e) => updateTransition(tr.id, { label: e.target.value })}
                          sx={{ flex: 1, minWidth: 160 }}
                        />
                        <TextField
                          select
                          size="small"
                          label="Target Step"
                          value={tr.toStepId}
                          onChange={(e) => updateTransition(tr.id, { toStepId: e.target.value })}
                          sx={{ minWidth: 180 }}
                        >
                          {steps
                            .filter((s) => s.id !== selectedStep.id)
                            .map((s) => (
                              <MenuItem key={s.id} value={s.id}>
                                {s.stepName}
                              </MenuItem>
                            ))}
                        </TextField>
                        <TextField
                          select
                          size="small"
                          label="Condition Logic"
                          value={tr.conditionGroup?.logic ?? 'AND'}
                          onChange={(e) =>
                            updateTransition(tr.id, {
                              conditionGroup: {
                                logic: e.target.value as 'AND' | 'OR',
                                rules: tr.conditionGroup?.rules ?? [],
                              },
                            })
                          }
                          sx={{ width: 100 }}
                        >
                          <MenuItem value="AND">AND</MenuItem>
                          <MenuItem value="OR">OR</MenuItem>
                        </TextField>
                        <Button size="small" onClick={() => addConditionRule(tr.id)}>
                          + Condition
                        </Button>
                        <IconButton
                          size="small"
                          color="error"
                          onClick={() => setTransitions((prev) => prev.filter((x) => x.id !== tr.id))}
                        >
                          <DeleteOutline fontSize="small" />
                        </IconButton>
                      </Box>

                      {(tr.conditionGroup?.rules ?? []).map((cr) => (
                        <Box key={cr.id} sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', pl: 1 }}>
                          <TextField
                            select
                            size="small"
                            label="Field"
                            value={cr.field}
                            onChange={(e) =>
                              updateTransition(tr.id, {
                                conditionGroup: {
                                  logic: tr.conditionGroup?.logic ?? 'AND',
                                  rules: (tr.conditionGroup?.rules ?? []).map((x) =>
                                    x.id === cr.id ? { ...x, field: e.target.value as WorkflowConditionField } : x,
                                  ),
                                },
                              })
                            }
                            sx={{ minWidth: 160 }}
                          >
                            {CONDITION_FIELDS.map((f) => (
                              <MenuItem key={f.value} value={f.value}>
                                {f.label}
                              </MenuItem>
                            ))}
                          </TextField>
                          <TextField
                            select
                            size="small"
                            label="Operator"
                            value={cr.operator}
                            onChange={(e) =>
                              updateTransition(tr.id, {
                                conditionGroup: {
                                  logic: tr.conditionGroup?.logic ?? 'AND',
                                  rules: (tr.conditionGroup?.rules ?? []).map((x) =>
                                    x.id === cr.id ? { ...x, operator: e.target.value as WorkflowConditionOperator } : x,
                                  ),
                                },
                              })
                            }
                            sx={{ minWidth: 140 }}
                          >
                            {OPERATORS.map((op) => (
                              <MenuItem key={op.value} value={op.value}>
                                {op.label}
                              </MenuItem>
                            ))}
                          </TextField>
                          <TextField
                            size="small"
                            label="Value"
                            value={String(cr.value ?? '')}
                            onChange={(e) =>
                              updateTransition(tr.id, {
                                conditionGroup: {
                                  logic: tr.conditionGroup?.logic ?? 'AND',
                                  rules: (tr.conditionGroup?.rules ?? []).map((x) =>
                                    x.id === cr.id ? { ...x, value: e.target.value } : x,
                                  ),
                                },
                              })
                            }
                            sx={{ flex: 1, minWidth: 120 }}
                          />
                          <IconButton
                            size="small"
                            onClick={() =>
                              updateTransition(tr.id, {
                                conditionGroup: {
                                  logic: tr.conditionGroup?.logic ?? 'AND',
                                  rules: (tr.conditionGroup?.rules ?? []).filter((x) => x.id !== cr.id),
                                },
                              })
                            }
                          >
                            <DeleteOutline fontSize="small" />
                          </IconButton>
                        </Box>
                      ))}
                    </Box>
                  ))}

                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  <CheckCircle color="success" fontSize="small" />
                  <Typography variant="caption" color="text.secondary">
                    If no explicit transitions are added, this step automatically proceeds to the next step in sequence.
                  </Typography>
                </Box>
              </>
            )}
          </CardContent>
        </Card>
      </Box>
    </Box>
  );
};
