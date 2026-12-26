import React, { useMemo, useState } from 'react';
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  InputAdornment,
  List,
  ListItemButton,
  ListItemText,
  MenuItem,
  Select,
  Switch,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { Add, ClearAll, DoneAll, ExpandMore, Save, Search, Security } from '@mui/icons-material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { collection, doc, getDocs, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { db } from '@/services/firebase/config';
import { recordAuditLog } from '@/services/operations/auditService';
import { DataScope, Role } from '@/types/auth';
import {
  DATA_SCOPES,
  PERMISSION_CATALOG,
  buildFullAdminPermissions,
  buildPermissionKey,
} from '@/constants/permissions';
import { useAuthStore } from '@/stores/authStore';

export const RolesPermissionsPage: React.FC = () => {
  const queryClient = useQueryClient();
  const { profile, hasPermission } = useAuthStore();
  const canManage = hasPermission('role_management', 'roles', 'Manage');

  const [selectedRoleId, setSelectedRoleId] = useState<string>('super_admin');
  const [draftPermissions, setDraftPermissions] = useState<Record<string, DataScope>>({});
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [expandedModule, setExpandedModule] = useState<string | false>('work_requests');

  const [createOpen, setCreateOpen] = useState(false);
  const [newRoleName, setNewRoleName] = useState('');
  const [newRoleDesc, setNewRoleDesc] = useState('');

  const { data: roles = [] } = useQuery({
    queryKey: ['admin-roles'],
    queryFn: async () => {
      const snap = await getDocs(collection(db, 'roles'));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Role);
    },
  });

  const activeRole = roles.find((r) => r.id === selectedRoleId) ?? roles[0];
  const isProtectedSuperAdmin = Boolean(activeRole?.isSystemProtected || activeRole?.id === 'super_admin');
  const currentPerms = dirty
    ? draftPermissions
    : isProtectedSuperAdmin
      ? { ...buildFullAdminPermissions(), ...(activeRole?.permissions ?? {}) }
      : (activeRole?.permissions ?? {});

  const filteredCatalog = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    if (!term) return PERMISSION_CATALOG;
    return PERMISSION_CATALOG.filter(
      (mod) =>
        mod.label.toLowerCase().includes(term) ||
        mod.features.some((f) => f.label.toLowerCase().includes(term)),
    );
  }, [searchTerm]);

  const handleSelectRole = (role: Role) => {
    setSelectedRoleId(role.id);
    setDraftPermissions({ ...(role.permissions ?? {}) });
    setDirty(false);
    setFeedback(null);
  };

  const togglePerm = (key: string, checked: boolean) => {
    if (!activeRole || activeRole.isSystemProtected || !canManage) return;
    const next = { ...currentPerms };
    if (checked) next[key] = 'All Records';
    else delete next[key];
    setDraftPermissions(next);
    setDirty(true);
  };

  const changeScope = (key: string, scope: DataScope) => {
    if (!activeRole || activeRole.isSystemProtected || !canManage) return;
    setDraftPermissions({ ...currentPerms, [key]: scope });
    setDirty(true);
  };

  const handleSelectAll = () => {
    if (!activeRole || activeRole.isSystemProtected || !canManage) return;
    setDraftPermissions(buildFullAdminPermissions());
    setDirty(true);
  };

  const handleClearAll = () => {
    if (!activeRole || activeRole.isSystemProtected || !canManage) return;
    setDraftPermissions({});
    setDirty(true);
  };

  const handleToggleModule = (modModule: string, grantAll: boolean) => {
    if (!activeRole || activeRole.isSystemProtected || !canManage) return;
    const mod = PERMISSION_CATALOG.find((m) => m.module === modModule);
    if (!mod) return;
    const next = { ...currentPerms };
    for (const feat of mod.features) {
      for (const action of feat.actions) {
        const key = buildPermissionKey(mod.module, feat.feature, action);
        if (grantAll) next[key] = next[key] ?? 'All Records';
        else delete next[key];
      }
    }
    setDraftPermissions(next);
    setDirty(true);
  };

  const handleSaveMatrix = async () => {
    if (!activeRole || activeRole.isSystemProtected) return;
    setSaving(true);
    setFeedback(null);
    setSaveError(null);
    try {
      await updateDoc(doc(db, 'roles', activeRole.id), {
        permissions: currentPerms,
        updatedAt: serverTimestamp(),
      });
      if (profile) {
        await recordAuditLog({
          actorUid: profile.uid,
          actorName: `${profile.firstName} ${profile.lastName}`,
          action: 'UPDATE',
          module: 'Role Management',
          feature: 'Permissions',
          targetRecordId: activeRole.id,
          targetDisplayName: activeRole.name,
          description: `Updated permissions for role "${activeRole.name}" (${Object.keys(currentPerms).length} grants)`,
        });
      }
      await queryClient.invalidateQueries({ queryKey: ['admin-roles'] });
      setDirty(false);
      setFeedback('Permissions updated. Effective authorization has been refreshed.');
    } catch (err: unknown) {
      setSaveError(err instanceof Error ? err.message : 'Failed to save permissions.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleRoleActive = async (role: Role) => {
    if (role.isSystemProtected || !canManage) return;
    const nextActive = !role.isActive;
    await updateDoc(doc(db, 'roles', role.id), {
      isActive: nextActive,
      updatedAt: serverTimestamp(),
    });
    if (profile) {
      await recordAuditLog({
        actorUid: profile.uid,
        actorName: `${profile.firstName} ${profile.lastName}`,
        action: 'STATUS_CHANGE',
        module: 'Role Management',
        feature: 'Roles',
        targetRecordId: role.id,
        targetDisplayName: role.name,
        description: `${nextActive ? 'Enabled' : 'Disabled'} role "${role.name}"`,
        previousValues: { isActive: role.isActive },
        newValues: { isActive: nextActive },
      });
    }
    await queryClient.invalidateQueries({ queryKey: ['admin-roles'] });
    setFeedback(`Role "${role.name}" has been ${nextActive ? 'enabled' : 'disabled'}.`);
  };

  const handleCreateRole = async () => {
    if (!newRoleName.trim()) return;
    const id = newRoleName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_');
    await setDoc(doc(db, 'roles', id), {
      id,
      name: newRoleName.trim(),
      description: newRoleDesc.trim(),
      isSystemProtected: false,
      isActive: true,
      isArchived: false,
      permissions: { 'dashboard.overview.View': 'All Records' },
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      createdBy: profile?.uid ?? 'system',
    });
    await queryClient.invalidateQueries({ queryKey: ['admin-roles'] });
    setCreateOpen(false);
    setNewRoleName('');
    setNewRoleDesc('');
    setSelectedRoleId(id);
  };

  const countModuleGrants = (modModule: string): { granted: number; total: number } => {
    const mod = PERMISSION_CATALOG.find((m) => m.module === modModule);
    if (!mod) return { granted: 0, total: 0 };
    let granted = 0;
    let total = 0;
    for (const feat of mod.features) {
      for (const action of feat.actions) {
        total++;
        if (currentPerms[buildPermissionKey(mod.module, feat.feature, action)]) granted++;
      }
    }
    return { granted, total };
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1.5 }}>
        <Box>
          <Typography variant="h5" fontWeight={700}>
            Roles &amp; Permissions
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Select a role on the left and expand a module to configure actions and data scopes.
          </Typography>
        </Box>
        {canManage && (
          <Button variant="contained" startIcon={<Add />} onClick={() => setCreateOpen(true)}>
            New Role
          </Button>
        )}
      </Box>

      {feedback && <Alert severity="success">{feedback}</Alert>}
      {saveError && <Alert severity="error">{saveError}</Alert>}

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '260px 1fr' }, gap: 2.5 }}>
        <Card sx={{ height: 'fit-content' }}>
          <CardContent sx={{ p: 1.5 }}>
            <Typography variant="subtitle2" fontWeight={700} sx={{ px: 1.5, py: 1 }}>
              Organization Roles
            </Typography>
            <Divider sx={{ mb: 1 }} />
            <List dense>
              {roles.map((r) => (
                <ListItemButton
                  key={r.id}
                  selected={r.id === activeRole?.id}
                  onClick={() => handleSelectRole(r)}
                  sx={{ borderRadius: 1.5, mb: 0.5 }}
                >
                  <ListItemText
                    primary={r.name}
                    secondary={
                      r.isSystemProtected
                        ? 'System Protected'
                        : `${r.isActive ? 'Active' : 'Disabled'} • ${Object.keys(r.permissions ?? {}).length} grants`
                    }
                    primaryTypographyProps={{ fontWeight: 600, fontSize: '0.88rem' }}
                  />
                </ListItemButton>
              ))}
            </List>
          </CardContent>
        </Card>

        <Card>
          <CardContent sx={{ p: 3 }}>
            {activeRole ? (
              <>
                <Box
                  sx={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    mb: 2,
                    flexWrap: 'wrap',
                    gap: 1.5,
                  }}
                >
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
                    <Security color="primary" />
                    <Box>
                      <Typography variant="h6" fontWeight={700}>
                        {activeRole.name}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {activeRole.description}
                      </Typography>
                    </Box>
                  </Box>

                  <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
                    {activeRole.isSystemProtected ? (
                      <Chip label="System Protected" color="warning" size="small" />
                    ) : (
                      <>
                        <Chip
                          label={activeRole.isActive ? 'Active' : 'Disabled'}
                          color={activeRole.isActive ? 'success' : 'default'}
                          size="small"
                        />
                        {canManage && (
                          <>
                            <Tooltip title={activeRole.isActive ? 'Disable Role' : 'Enable Role'}>
                              <Switch
                                size="small"
                                checked={activeRole.isActive}
                                onChange={() => handleToggleRoleActive(activeRole)}
                              />
                            </Tooltip>
                            <Button size="small" variant="outlined" startIcon={<DoneAll />} onClick={handleSelectAll}>
                              All
                            </Button>
                            <Button size="small" variant="outlined" startIcon={<ClearAll />} onClick={handleClearAll}>
                              Clear
                            </Button>
                            <Button
                              variant="contained"
                              size="small"
                              startIcon={<Save />}
                              disabled={!dirty || saving}
                              onClick={handleSaveMatrix}
                            >
                              {saving ? 'Saving...' : 'Save'}
                            </Button>
                          </>
                        )}
                      </>
                    )}
                  </Box>
                </Box>

                <TextField
                  size="small"
                  fullWidth
                  placeholder="Filter modules or features..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  sx={{ mb: 2 }}
                  InputProps={{
                    startAdornment: (
                      <InputAdornment position="start">
                        <Search fontSize="small" />
                      </InputAdornment>
                    ),
                  }}
                />

                {filteredCatalog.map((mod) => {
                  const { granted, total } = countModuleGrants(mod.module);
                  const isExpanded = expandedModule === mod.module;
                  return (
                    <Accordion
                      key={mod.module}
                      expanded={isExpanded}
                      onChange={(_, exp) => setExpandedModule(exp ? mod.module : false)}
                      slotProps={{ transition: { unmountOnExit: true } }}
                      disableGutters
                      sx={{
                        border: '1px solid',
                        borderColor: 'divider',
                        borderRadius: '8px !important',
                        mb: 1,
                        '&:before': { display: 'none' },
                        boxShadow: 'none',
                      }}
                    >
                      <AccordionSummary expandIcon={<ExpandMore />}>
                        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', pr: 1 }}>
                          <Typography fontWeight={600} variant="body2">
                            {mod.label}
                          </Typography>
                          <Chip
                            size="small"
                            label={`${granted}/${total}`}
                            color={granted > 0 ? 'primary' : 'default'}
                            variant={granted > 0 ? 'filled' : 'outlined'}
                            sx={{ height: 22, fontSize: '0.72rem' }}
                          />
                        </Box>
                      </AccordionSummary>
                      <AccordionDetails sx={{ pt: 0 }}>
                        {!activeRole.isSystemProtected && canManage && (
                          <Box sx={{ display: 'flex', gap: 1, mb: 1.5 }}>
                            <Button size="small" onClick={() => handleToggleModule(mod.module, true)}>
                              Grant Module
                            </Button>
                            <Button size="small" color="inherit" onClick={() => handleToggleModule(mod.module, false)}>
                              Revoke Module
                            </Button>
                          </Box>
                        )}
                        {mod.features.map((feat) => (
                          <Box key={feat.feature} sx={{ mb: 1.5 }}>
                            <Typography variant="caption" fontWeight={700} color="text.secondary" sx={{ display: 'block', mb: 0.75 }}>
                              {feat.label}
                            </Typography>
                            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1 }}>
                              {feat.actions.map((action) => {
                                const key = buildPermissionKey(mod.module, feat.feature, action);
                                const scope = currentPerms[key];
                                const checked = Boolean(scope);
                                return (
                                  <Box
                                    key={key}
                                    sx={{
                                      display: 'flex',
                                      alignItems: 'center',
                                      justifyContent: 'space-between',
                                      px: 1.25,
                                      py: 0.25,
                                      borderRadius: 1,
                                      border: '1px solid',
                                      borderColor: 'divider',
                                    }}
                                  >
                                    <FormControlLabel
                                      control={
                                        <Checkbox
                                          size="small"
                                          checked={checked}
                                          disabled={activeRole.isSystemProtected || !canManage}
                                          onChange={(e) => togglePerm(key, e.target.checked)}
                                        />
                                      }
                                      label={<Typography variant="body2">{action}</Typography>}
                                    />
                                    {checked && (
                                      <Select
                                        size="small"
                                        variant="standard"
                                        disableUnderline
                                        value={scope}
                                        disabled={activeRole.isSystemProtected || !canManage}
                                        onChange={(e) => changeScope(key, e.target.value as DataScope)}
                                        sx={{ fontSize: '0.78rem', fontWeight: 500 }}
                                      >
                                        {DATA_SCOPES.map((s) => (
                                          <MenuItem key={s} value={s} sx={{ fontSize: '0.8rem' }}>
                                            {s}
                                          </MenuItem>
                                        ))}
                                      </Select>
                                    )}
                                  </Box>
                                );
                              })}
                            </Box>
                          </Box>
                        ))}
                      </AccordionDetails>
                    </Accordion>
                  );
                })}
              </>
            ) : (
              <Typography color="text.secondary">Select a role to configure permissions.</Typography>
            )}
          </CardContent>
        </Card>
      </Box>

      <Dialog open={createOpen} onClose={() => setCreateOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Create New Role</DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: '12px !important' }}>
          <TextField label="Role Name" value={newRoleName} onChange={(e) => setNewRoleName(e.target.value)} required />
          <TextField
            label="Description"
            value={newRoleDesc}
            onChange={(e) => setNewRoleDesc(e.target.value)}
            multiline
            rows={2}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCreateOpen(false)}>Cancel</Button>
          <Button variant="contained" onClick={handleCreateRole}>
            Create Role
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};
