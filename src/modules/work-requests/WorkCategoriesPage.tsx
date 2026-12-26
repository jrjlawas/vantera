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
  IconButton,
  MenuItem,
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
import { WorkRequestCategory } from '@/types/work';

export const WorkCategoriesPage: React.FC = () => {
  const queryClient = useQueryClient();
  const { profile, hasPermission } = useAuthStore();
  const canManage = hasPermission('work_requests', 'categories', 'Manage');

  const [open, setOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<WorkRequestCategory | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [policy, setPolicy] = useState<WorkRequestCategory['workOrderPolicy']>('Manual');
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
    setPolicy('Manual');
    setOpen(true);
  };

  const openEdit = (cat: WorkRequestCategory) => {
    setEditingCategory(cat);
    setName(cat.name);
    setDescription(cat.description ?? '');
    setPolicy(cat.workOrderPolicy);
    setOpen(true);
  };

  const handleSave = async () => {
    if (!name.trim()) return;
    setSaving(true);
    try {
      if (editingCategory) {
        await updateDoc(doc(db, 'workRequestCategories', editingCategory.id), {
          name: name.trim(),
          description: description.trim(),
          workOrderPolicy: policy,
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
            description: `Updated category "${name.trim()}" (policy: ${policy})`,
            previousValues: {
              name: editingCategory.name,
              description: editingCategory.description,
              workOrderPolicy: editingCategory.workOrderPolicy,
            },
            newValues: { name: name.trim(), description: description.trim(), workOrderPolicy: policy },
          });
        }
      } else {
        const ref = doc(collection(db, 'workRequestCategories'));
        await setDoc(ref, {
          id: ref.id,
          name: name.trim(),
          description: description.trim(),
          workOrderPolicy: policy,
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
            description: `Created category "${name.trim()}" (policy: ${policy})`,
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
            Work Categories &amp; Policies
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Configure service categories and Work Order creation policies.
          </Typography>
        </Box>
        {canManage && (
          <Button variant="contained" startIcon={<Add />} onClick={openCreate}>
            Add Category
          </Button>
        )}
      </Box>

      <Alert severity="info" variant="outlined">
        <Typography variant="subtitle2" fontWeight={700} gutterBottom>
          Work Order Creation Policy Guide
        </Typography>
        <Box component="ul" sx={{ m: 0, pl: 2.5, display: 'flex', flexDirection: 'column', gap: 0.5 }}>
          <li>
            <Typography variant="body2">
              <strong>Manual Conversion:</strong> Work Requests must be approved first, and an authorized user manually converts them into Work Order(s).
            </Typography>
          </li>
          <li>
            <Typography variant="body2">
              <strong>Automatic After Approval:</strong> Once a Work Request is approved, its linked Work Order(s) are automatically eligible/created without manual conversion.
            </Typography>
          </li>
          <li>
            <Typography variant="body2">
              <strong>Direct Creation Allowed:</strong> Authorized personnel can create Work Orders directly from the Work Orders page without an incoming Work Request.
            </Typography>
          </li>
        </Box>
      </Alert>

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
              <Chip size="small" label={`WO Policy: ${c.workOrderPolicy}`} variant="outlined" />
            </CardContent>
          </Card>
        ))}
      </Box>

      <Dialog open={open} onClose={() => setOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>{editingCategory ? `Edit Category: ${editingCategory.name}` : 'New Work Category'}</DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: '12px !important' }}>
          <TextField label="Category Name" value={name} onChange={(e) => setName(e.target.value)} required />
          <TextField
            label="Description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            multiline
            rows={2}
          />
          <TextField
            select
            label="Work Order Creation Policy"
            value={policy}
            onChange={(e) => setPolicy(e.target.value as WorkRequestCategory['workOrderPolicy'])}
            helperText={
              policy === 'Manual'
                ? 'Requires approval first, then manual conversion to a Work Order.'
                : policy === 'AutomaticAfterApproval'
                  ? 'Automatically creates Work Order(s) as soon as the Work Request is approved.'
                  : 'Allows creating Work Orders directly without a prior Work Request.'
            }
          >
            <MenuItem value="Manual">Manual Conversion</MenuItem>
            <MenuItem value="AutomaticAfterApproval">Automatic After Approval</MenuItem>
            <MenuItem value="DirectCreation">Direct Creation Allowed</MenuItem>
          </TextField>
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
