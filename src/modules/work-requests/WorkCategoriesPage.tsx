import React, { useState } from 'react';
import {
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  IconButton,
  Switch,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { Add, Edit } from '@mui/icons-material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { collection, doc, getDocs, setDoc, updateDoc } from 'firebase/firestore';
import { db } from '@/services/firebase/config';
import { recordAuditLog } from '@/services/operations/auditService';
import { useAuthStore } from '@/stores/authStore';
import { useUiStore } from '@/stores/uiStore';
import { getTerminology } from '@/utils/terminology';
import { WorkRequestCategory } from '@/types/work';

export const WorkCategoriesPage: React.FC = () => {
  const queryClient = useQueryClient();
  const { profile, hasPermission } = useAuthStore();
  const { businessProfile } = useUiStore();
  const { workCategorySingular, workCategoryPlural } = getTerminology(businessProfile);
  const canManage = hasPermission('work_requests', 'categories', 'Manage');

  const [open, setOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<WorkRequestCategory | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [allowDirectWorkRequest, setAllowDirectWorkRequest] = useState(true);
  const [allowDirectWorkOrder, setAllowDirectWorkOrder] = useState(true);
  const [saving, setSaving] = useState(false);

  const { data: categories = [] } = useQuery({
    queryKey: ['work-categories'],
    queryFn: async () => {
      const snap = await getDocs(collection(db, 'workRequestCategories'));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as WorkRequestCategory);
    },
  });

  const openCreate = () => {
    setEditingCategory(null);
    setName('');
    setDescription('');
    setAllowDirectWorkRequest(true);
    setAllowDirectWorkOrder(true);
    setOpen(true);
  };

  const openEdit = (cat: WorkRequestCategory) => {
    setEditingCategory(cat);
    setName(cat.name);
    setDescription(cat.description ?? '');
    setAllowDirectWorkRequest(cat.allowDirectWorkRequest ?? true);
    setAllowDirectWorkOrder(
      cat.allowDirectWorkOrder ??
        (cat.workOrderPolicy === 'DirectCreation' ||
          cat.workOrderPolicy === 'Manual' ||
          cat.workOrderPolicy === 'AutomaticAfterApproval'),
    );
    setOpen(true);
  };

  const handleSave = async () => {
    if (!name.trim()) return;
    setSaving(true);
    try {
      const resolvedPolicy: WorkRequestCategory['workOrderPolicy'] = allowDirectWorkOrder ? 'DirectCreation' : 'Manual';
      if (editingCategory) {
        await updateDoc(doc(db, 'workRequestCategories', editingCategory.id), {
          name: name.trim(),
          description: description.trim(),
          workOrderPolicy: resolvedPolicy,
          allowDirectWorkRequest,
          allowDirectWorkOrder,
        });
        if (profile) {
          await recordAuditLog({
            actorUid: profile.uid,
            actorName: `${profile.firstName} ${profile.lastName}`,
            action: 'UPDATE',
            module: 'Work Requests',
            feature: 'Categories',
            targetRecordId: editingCategory.id,
            targetDisplayName: name.trim(),
            description: `Updated category "${name.trim()}" (Direct WR: ${allowDirectWorkRequest}, Direct WO: ${allowDirectWorkOrder})`,
            previousValues: {
              name: editingCategory.name,
              description: editingCategory.description,
              allowDirectWorkRequest: editingCategory.allowDirectWorkRequest ?? true,
              allowDirectWorkOrder: editingCategory.allowDirectWorkOrder ?? true,
            },
            newValues: {
              name: name.trim(),
              description: description.trim(),
              allowDirectWorkRequest,
              allowDirectWorkOrder,
            },
          });
        }
      } else {
        const ref = doc(collection(db, 'workRequestCategories'));
        await setDoc(ref, {
          id: ref.id,
          name: name.trim(),
          description: description.trim(),
          workOrderPolicy: resolvedPolicy,
          allowDirectWorkRequest,
          allowDirectWorkOrder,
          assetIds: [],
          isActive: true,
          subcategories: [],
        });
        if (profile) {
          await recordAuditLog({
            actorUid: profile.uid,
            actorName: `${profile.firstName} ${profile.lastName}`,
            action: 'CREATE',
            module: 'Work Requests',
            feature: 'Categories',
            targetRecordId: ref.id,
            targetDisplayName: name.trim(),
            description: `Created category "${name.trim()}" (Direct WR: ${allowDirectWorkRequest}, Direct WO: ${allowDirectWorkOrder})`,
          });
        }
      }
      await queryClient.invalidateQueries({ queryKey: ['work-categories'] });
      setOpen(false);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (cat: WorkRequestCategory) => {
    const nextActive = !cat.isActive;
    await updateDoc(doc(db, 'workRequestCategories', cat.id), {
      isActive: nextActive,
    });
    if (profile) {
      await recordAuditLog({
        actorUid: profile.uid,
        actorName: `${profile.firstName} ${profile.lastName}`,
        action: 'STATUS_CHANGE',
        module: 'Work Requests',
        feature: 'Categories',
        targetRecordId: cat.id,
        targetDisplayName: cat.name,
        description: `${nextActive ? 'Enabled' : 'Disabled'} category "${cat.name}"`,
        previousValues: { isActive: cat.isActive },
        newValues: { isActive: nextActive },
      });
    }
    await queryClient.invalidateQueries({ queryKey: ['work-categories'] });
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <Box>
          <Typography variant="h5" fontWeight={700}>
            {workCategoryPlural} &amp; Policies
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Configure {workCategoryPlural.toLowerCase()} and Work Order creation policies.
          </Typography>
        </Box>
        {canManage && (
          <Button variant="contained" startIcon={<Add />} onClick={openCreate}>
            Add {workCategorySingular}
          </Button>
        )}
      </Box>

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'repeat(3, 1fr)' }, gap: 2 }}>
        {categories.map((c) => (
          <Card key={c.id} sx={{ opacity: c.isActive ? 1 : 0.7 }}>
            <CardContent sx={{ p: 2.5 }}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1, gap: 1 }}>
                <Typography variant="subtitle1" fontWeight={700} noWrap>
                  {c.name}
                </Typography>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, flexShrink: 0 }}>
                  <Chip
                    size="small"
                    label={c.isActive ? 'Active' : 'Disabled'}
                    color={c.isActive ? 'success' : 'default'}
                  />
                  {canManage && (
                    <>
                      <Tooltip title={c.isActive ? 'Disable Category' : 'Enable Category'}>
                        <Switch size="small" checked={c.isActive} onChange={() => handleToggleActive(c)} />
                      </Tooltip>
                      <Tooltip title="Edit Category">
                        <IconButton size="small" onClick={() => openEdit(c)}>
                          <Edit fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    </>
                  )}
                </Box>
              </Box>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                {c.description || 'No description'}
              </Typography>
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
                <Chip
                  size="small"
                  icon={
                    <Box
                      component="span"
                      sx={{
                        width: 8,
                        height: 8,
                        borderRadius: '50%',
                        bgcolor: (c.allowDirectWorkRequest ?? true) ? 'success.contrastText' : 'error.main',
                        ml: 0.75,
                      }}
                    />
                  }
                  label={`Direct Request: ${(c.allowDirectWorkRequest ?? true) ? 'Enabled' : 'Disabled'}`}
                  color={(c.allowDirectWorkRequest ?? true) ? 'success' : 'error'}
                  variant={(c.allowDirectWorkRequest ?? true) ? 'filled' : 'outlined'}
                />
                <Chip
                  size="small"
                  icon={
                    <Box
                      component="span"
                      sx={{
                        width: 8,
                        height: 8,
                        borderRadius: '50%',
                        bgcolor: (c.allowDirectWorkOrder ?? true) ? 'success.contrastText' : 'error.main',
                        ml: 0.75,
                      }}
                    />
                  }
                  label={`Direct Work Order: ${(c.allowDirectWorkOrder ?? true) ? 'Enabled' : 'Disabled'}`}
                  color={(c.allowDirectWorkOrder ?? true) ? 'success' : 'error'}
                  variant={(c.allowDirectWorkOrder ?? true) ? 'filled' : 'outlined'}
                />
              </Box>
            </CardContent>
          </Card>
        ))}
      </Box>

      <Dialog open={open} onClose={() => setOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>
          {editingCategory ? `Edit ${workCategorySingular}: ${editingCategory.name}` : `New ${workCategorySingular}`}
        </DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: '12px !important' }}>
          <TextField label={`${workCategorySingular} Name`} value={name} onChange={(e) => setName(e.target.value)} required />
          <TextField
            label="Description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            multiline
            rows={2}
          />
          <FormControlLabel
            control={
              <Switch
                checked={allowDirectWorkRequest}
                onChange={(e) => setAllowDirectWorkRequest(e.target.checked)}
              />
            }
            label="Enable Direct Work Request Creation"
          />
          <FormControlLabel
            control={
              <Switch
                checked={allowDirectWorkOrder}
                onChange={(e) => setAllowDirectWorkOrder(e.target.checked)}
              />
            }
            label="Enable Direct Work Order Creation"
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)} disabled={saving}>
            Cancel
          </Button>
          <Button variant="contained" onClick={handleSave} disabled={saving || !name.trim()}>
            {saving ? 'Saving...' : editingCategory ? 'Save Changes' : 'Create'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};
