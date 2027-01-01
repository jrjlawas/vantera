import React, { useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  MenuItem,
  TextField,
  Typography,
} from '@mui/material';
import { AdminPanelSettings, DeleteSweep, PersonRemove, Save, Upload } from '@mui/icons-material';
import { useQueryClient } from '@tanstack/react-query';
import { saveBusinessProfile } from '@/services/operations/adminService';
import { resetNonAdminRoles, resetNonAdminUsers, resetOperationalData } from '@/services/operations/workService';
import { LoadingOverlay } from '@/components/feedback/LoadingOverlay';
import { COUNTRY_PHONE_CONFIGS } from '@/utils/phoneMask';
import { useAuthStore } from '@/stores/authStore';
import { useUiStore } from '@/stores/uiStore';

export const BusinessInfoPage: React.FC = () => {
  const queryClient = useQueryClient();
  const { profile, role, hasPermission } = useAuthStore();
  const canCleanup =
    profile?.roleId === 'super_admin' ||
    Boolean(role?.isSystemProtected) ||
    hasPermission('system_settings', 'operational_reset', 'Manage');
  const { businessProfile } = useUiStore();
  const [name, setName] = useState(businessProfile.businessName);
  const [description, setDescription] = useState(businessProfile.businessDescription);
  const [logo, setLogo] = useState(businessProfile.businessLogo ?? '');
  const [tabLogo, setTabLogo] = useState(businessProfile.browserTabLogo ?? '');
  const initialCurr = businessProfile.currency || 'USD';
  const [currencyMode, setCurrencyMode] = useState<'USD' | 'PHP' | 'Others'>(
    initialCurr === 'USD' ? 'USD' : initialCurr === 'PHP' ? 'PHP' : 'Others',
  );
  const [customCurrency, setCustomCurrency] = useState(
    initialCurr !== 'USD' && initialCurr !== 'PHP' ? initialCurr : '',
  );
  const [country, setCountry] = useState(businessProfile.country || 'US');
  const initialAssetLabel = businessProfile.assetLabel?.trim() || 'Asset';
  const [assetLabelMode, setAssetLabelMode] = useState<'Asset' | 'Product' | 'Service' | 'Others'>(
    initialAssetLabel === 'Asset' || initialAssetLabel === 'Product' || initialAssetLabel === 'Service'
      ? initialAssetLabel
      : 'Others',
  );
  const [customAssetLabel, setCustomAssetLabel] = useState(
    initialAssetLabel !== 'Asset' && initialAssetLabel !== 'Product' && initialAssetLabel !== 'Service'
      ? initialAssetLabel
      : '',
  );
  const initialCatLabel = businessProfile.workCategoryLabel?.trim() || 'Work Category';
  const [catLabelMode, setCatLabelMode] = useState<'Work Category' | 'Product Category' | 'Service Category' | 'Others'>(
    initialCatLabel === 'Work Category' || initialCatLabel === 'Product Category' || initialCatLabel === 'Service Category'
      ? initialCatLabel
      : 'Others',
  );
  const [customCatLabel, setCustomCatLabel] = useState(
    initialCatLabel !== 'Work Category' && initialCatLabel !== 'Product Category' && initialCatLabel !== 'Service Category'
      ? initialCatLabel
      : '',
  );
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [cleanupOpen, setCleanupOpen] = useState(false);
  const [cleanupConfirmText, setCleanupConfirmText] = useState('');
  const [cleaningUp, setCleaningUp] = useState(false);
  const [userResetOpen, setUserResetOpen] = useState(false);
  const [userResetConfirmText, setUserResetConfirmText] = useState('');
  const [resettingUsers, setResettingUsers] = useState(false);
  const [roleResetOpen, setRoleResetOpen] = useState(false);
  const [roleResetConfirmText, setRoleResetConfirmText] = useState('');
  const [resettingRoles, setResettingRoles] = useState(false);

  useEffect(() => {
    setName(businessProfile.businessName);
    setDescription(businessProfile.businessDescription);
    setLogo(businessProfile.businessLogo ?? '');
    setTabLogo(businessProfile.browserTabLogo ?? '');
    const curr = businessProfile.currency || 'USD';
    setCurrencyMode(curr === 'USD' ? 'USD' : curr === 'PHP' ? 'PHP' : 'Others');
    setCustomCurrency(curr !== 'USD' && curr !== 'PHP' ? curr : '');
    setCountry(businessProfile.country || 'US');
    const aLabel = businessProfile.assetLabel?.trim() || 'Asset';
    setAssetLabelMode(aLabel === 'Asset' || aLabel === 'Product' || aLabel === 'Service' ? aLabel : 'Others');
    setCustomAssetLabel(aLabel !== 'Asset' && aLabel !== 'Product' && aLabel !== 'Service' ? aLabel : '');
    const cLabel = businessProfile.workCategoryLabel?.trim() || 'Work Category';
    setCatLabelMode(
      cLabel === 'Work Category' || cLabel === 'Product Category' || cLabel === 'Service Category' ? cLabel : 'Others',
    );
    setCustomCatLabel(
      cLabel !== 'Work Category' && cLabel !== 'Product Category' && cLabel !== 'Service Category' ? cLabel : '',
    );
  }, [businessProfile]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setError(null);
    const file = e.target.files?.[0];
    if (!file) return;

    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setError('Only PNG, JPEG, and WebP images are supported for the main logo.');
      return;
    }
    if (file.size > 480 * 1024) {
      setError('Logo file must be under 480 KB to stay safely within Firestore document limits.');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => setLogo(String(reader.result));
    reader.readAsDataURL(file);
  };

  const handleTabLogoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setError(null);
    const file = e.target.files?.[0];
    if (!file) return;

    if (!['image/png', 'image/jpeg', 'image/webp', 'image/x-icon', 'image/vnd.microsoft.icon'].includes(file.type)) {
      setError('Only PNG, JPEG, WebP, or ICO images are supported for the browser tab icon.');
      return;
    }
    if (file.size > 200 * 1024) {
      setError('Browser tab icon must be under 200 KB.');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => setTabLogo(String(reader.result));
    reader.readAsDataURL(file);
  };

  const handleSave = async () => {
    if (!profile) return;
    setError(null);
    setSuccess(null);
    setSaving(true);
    try {
      const resolvedCurrency = currencyMode === 'Others' ? customCurrency.trim().toUpperCase() || 'USD' : currencyMode;
      const resolvedAssetLabel = assetLabelMode === 'Others' ? customAssetLabel.trim() || 'Asset' : assetLabelMode;
      const resolvedCatLabel = catLabelMode === 'Others' ? customCatLabel.trim() || 'Work Category' : catLabelMode;
      await saveBusinessProfile(
        {
          businessName: name,
          businessDescription: description,
          businessLogo: logo || undefined,
          browserTabLogo: tabLogo || undefined,
          currency: resolvedCurrency,
          country,
          assetLabel: resolvedAssetLabel,
          workCategoryLabel: resolvedCatLabel,
        },
        profile,
      );
      setSuccess('Business Profile and browser tab icon updated across Login, Sidebar, Browser Tabs, Receipts, and Reports.');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save business profile.');
    } finally {
      setSaving(false);
    }
  };

  const handleCleanupData = async () => {
    if (!profile || cleanupConfirmText.trim().toUpperCase() !== 'RESET') return;
    setError(null);
    setSuccess(null);
    setCleaningUp(true);
    try {
      await useUiStore.getState().withLoading(async () => {
        const res = await resetOperationalData(profile, canCleanup);
        await queryClient.invalidateQueries();
        setCleanupOpen(false);
        setCleanupConfirmText('');
        setSuccess(
          `Operational data cleanup complete. Removed ${res.totalDeleted} record(s) across Work Requests, Work Orders, Approvals, Workflows, Notifications, Logs, and Transactions.`,
        );
      }, 'Cleaning up operational data...');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to clean up operational data.');
    } finally {
      setCleaningUp(false);
    }
  };

  const handleResetUsers = async () => {
    if (!profile || userResetConfirmText.trim().toUpperCase() !== 'RESET USERS') return;
    setError(null);
    setSuccess(null);
    setResettingUsers(true);
    try {
      await useUiStore.getState().withLoading(async () => {
        const res = await resetNonAdminUsers(profile, canCleanup);
        await queryClient.invalidateQueries({ queryKey: ['users'] });
        setUserResetOpen(false);
        setUserResetConfirmText('');
        setSuccess(
          `User reset complete. Deleted ${res.deletedUsersCount} user(s); Platform Super Administrator account(s) were preserved.`,
        );
      }, 'Resetting non-admin users...');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to reset users.');
    } finally {
      setResettingUsers(false);
    }
  };

  const handleResetRoles = async () => {
    if (!profile || roleResetConfirmText.trim().toUpperCase() !== 'RESET ROLES') return;
    setError(null);
    setSuccess(null);
    setResettingRoles(true);
    try {
      await useUiStore.getState().withLoading(async () => {
        const res = await resetNonAdminRoles(profile, canCleanup);
        await queryClient.invalidateQueries({ queryKey: ['admin-roles'] });
        await queryClient.invalidateQueries({ queryKey: ['roles-designer'] });
        setRoleResetOpen(false);
        setRoleResetConfirmText('');
        setSuccess(
          `Role reset complete. Deleted ${res.deletedRolesCount} organization role(s); Platform Super Administrator was preserved.`,
        );
      }, 'Resetting organization roles...');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to reset roles.');
    } finally {
      setResettingRoles(false);
    }
  };

  return (
    <Box sx={{ maxWidth: 720, display: 'flex', flexDirection: 'column', gap: 2.5 }}>
      <Box>
        <Typography variant="h5" fontWeight={700}>
          Business Information &amp; Branding
        </Typography>
        <Typography variant="body2" color="text.secondary">
          Logos are stored as validated Base64 data URLs in Firestore (systemSettings/businessProfile).
        </Typography>
      </Box>

      {error && <Alert severity="error">{error}</Alert>}
      {success && <Alert severity="success">{success}</Alert>}

      <Card>
        <CardContent sx={{ p: 3, display: 'flex', flexDirection: 'column', gap: 2.5 }}>
          <TextField
            label="Business Name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            fullWidth
          />
          <TextField
            label="Business Description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            multiline
            rows={3}
            fullWidth
          />

          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2 }}>
            <TextField
              select
              label="Country (Mobile Number Masking)"
              value={country}
              onChange={(e) => setCountry(e.target.value)}
            >
              {COUNTRY_PHONE_CONFIGS.map((c) => (
                <MenuItem key={c.code} value={c.code}>
                  {c.name} ({c.dialCode}) — {c.placeholder}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              select
              label="Currency / Money Type"
              value={currencyMode}
              onChange={(e) => setCurrencyMode(e.target.value as 'USD' | 'PHP' | 'Others')}
            >
              <MenuItem value="USD">USD ($) — US Dollar</MenuItem>
              <MenuItem value="PHP">PHP (₱) — Philippine Peso</MenuItem>
              <MenuItem value="Others">Others (Custom Currency Code)</MenuItem>
            </TextField>
            {currencyMode === 'Others' && (
              <TextField
                label="Custom Currency Code (e.g. EUR, GBP, SGD)"
                value={customCurrency}
                onChange={(e) => setCustomCurrency(e.target.value.toUpperCase())}
                inputProps={{ maxLength: 5 }}
                required
              />
            )}
          </Box>

          <Divider />

          <Box>
            <Typography variant="subtitle2" fontWeight={700} gutterBottom>
              Terminology Configuration
            </Typography>
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1.5 }}>
              Customize how &ldquo;Asset&rdquo; and &ldquo;Work Category&rdquo; are labeled across navigation, forms, and tables.
            </Typography>
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2 }}>
              <TextField
                select
                label='Label for "Asset"'
                value={assetLabelMode}
                onChange={(e) => setAssetLabelMode(e.target.value as 'Asset' | 'Product' | 'Service' | 'Others')}
              >
                <MenuItem value="Asset">Asset (Default)</MenuItem>
                <MenuItem value="Product">Product</MenuItem>
                <MenuItem value="Service">Service</MenuItem>
                <MenuItem value="Others">Others (Custom Name)</MenuItem>
              </TextField>

              <TextField
                select
                label='Label for "Work Category"'
                value={catLabelMode}
                onChange={(e) =>
                  setCatLabelMode(e.target.value as 'Work Category' | 'Product Category' | 'Service Category' | 'Others')
                }
              >
                <MenuItem value="Work Category">Work Category (Default)</MenuItem>
                <MenuItem value="Product Category">Product Category</MenuItem>
                <MenuItem value="Service Category">Service Category</MenuItem>
                <MenuItem value="Others">Others (Custom Name)</MenuItem>
              </TextField>

              {assetLabelMode === 'Others' && (
                <TextField
                  label='Custom Label for "Asset" (e.g. Equipment, Unit)'
                  value={customAssetLabel}
                  onChange={(e) => setCustomAssetLabel(e.target.value)}
                  required
                />
              )}

              {catLabelMode === 'Others' && (
                <TextField
                  label='Custom Label for "Work Category" (e.g. Item Category)'
                  value={customCatLabel}
                  onChange={(e) => setCustomCatLabel(e.target.value)}
                  required
                />
              )}
            </Box>
          </Box>

          <Box>
            <Typography variant="subtitle2" fontWeight={700} gutterBottom>
              Main Application &amp; Receipt Logo
            </Typography>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
              <Button variant="outlined" component="label" startIcon={<Upload />}>
                Upload Logo (PNG / JPEG / WebP)
                <input type="file" hidden accept="image/png,image/jpeg,image/webp" onChange={handleFileChange} />
              </Button>
              {logo && (
                <>
                  <Box
                    component="img"
                    src={logo}
                    alt="Logo Preview"
                    sx={{ height: 48, maxWidth: 180, objectFit: 'contain', border: '1px solid', borderColor: 'divider', p: 0.5, borderRadius: 1 }}
                  />
                  <Button color="error" size="small" onClick={() => setLogo('')}>
                    Remove Logo
                  </Button>
                </>
              )}
            </Box>
          </Box>

          <Divider />

          <Box>
            <Typography variant="subtitle2" fontWeight={700} gutterBottom>
              Browser Tab Icon (Favicon)
            </Typography>
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1.5 }}>
              Recommended: Square PNG or ICO (e.g., 32×32 or 64×64, under 200 KB).
            </Typography>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
              <Button variant="outlined" component="label" startIcon={<Upload />}>
                Upload Tab Icon
                <input
                  type="file"
                  hidden
                  accept="image/png,image/jpeg,image/webp,image/x-icon"
                  onChange={handleTabLogoChange}
                />
              </Button>
              {tabLogo && (
                <>
                  <Box
                    sx={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 1,
                      px: 1.5,
                      py: 0.75,
                      borderRadius: '8px 8px 0 0',
                      border: '1px solid',
                      borderColor: 'divider',
                      bgcolor: 'action.hover',
                    }}
                  >
                    <Box
                      component="img"
                      src={tabLogo}
                      alt="Browser Tab Icon"
                      sx={{ width: 18, height: 18, objectFit: 'contain' }}
                    />
                    <Typography variant="caption" fontWeight={600}>
                      {name || 'VANTERA'} — Enterprise Ops
                    </Typography>
                  </Box>
                  <Button color="error" size="small" onClick={() => setTabLogo('')}>
                    Remove
                  </Button>
                </>
              )}
            </Box>
          </Box>

          <Box sx={{ display: 'flex', justifyContent: 'flex-end' }}>
            <Button variant="contained" startIcon={<Save />} onClick={handleSave} disabled={saving}>
              {saving ? 'Saving...' : 'Save Business Profile'}
            </Button>
          </Box>
        </CardContent>
      </Card>

      {canCleanup && (
        <Card sx={{ border: '1px solid', borderColor: 'error.main' }}>
          <CardContent sx={{ p: 3, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
            <Typography variant="h6" fontWeight={700} color="error.main">
              Data Reset &amp; Cleanup
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Permanently remove all Work Requests, Work Orders, Approval Instances, Service Counter &amp; Payment
              Transactions, Public Tracking Tokens, and reset sequence numbering back to 000001. Users, Roles,
              Departments, Categories, Approval Rules, Form Configurations, and Branding are preserved.
            </Typography>
            <Box sx={{ display: 'flex', justifyContent: 'flex-end', flexWrap: 'wrap', gap: 1.5, mt: 1 }}>
              <Button
                variant="outlined"
                color="error"
                startIcon={<AdminPanelSettings />}
                onClick={() => {
                  setRoleResetConfirmText('');
                  setRoleResetOpen(true);
                }}
              >
                Reset Roles (Keep Super Admin)
              </Button>
              <Button
                variant="outlined"
                color="error"
                startIcon={<PersonRemove />}
                onClick={() => {
                  setUserResetConfirmText('');
                  setUserResetOpen(true);
                }}
              >
                Reset Users (Keep Super Admin)
              </Button>
              <Button
                variant="outlined"
                color="error"
                startIcon={<DeleteSweep />}
                onClick={() => {
                  setCleanupConfirmText('');
                  setCleanupOpen(true);
                }}
              >
                Reset / Cleanup Work &amp; Approval Data
              </Button>
            </Box>
          </CardContent>
        </Card>
      )}

      <Dialog open={cleanupOpen} onClose={() => !cleaningUp && setCleanupOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle color="error.main">Confirm Operational Data Reset</DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: '12px !important' }}>
          <Alert severity="warning">
            This will permanently delete all Work Requests, Work Orders, Approvals, Service Counter &amp; Payment
            Transactions, and reset numbering sequences. This action cannot be undone.
          </Alert>
          <TextField
            label='Type "RESET" to confirm'
            value={cleanupConfirmText}
            onChange={(e) => setCleanupConfirmText(e.target.value)}
            placeholder="RESET"
            autoFocus
            fullWidth
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCleanupOpen(false)} disabled={cleaningUp}>
            Cancel
          </Button>
          <Button
            variant="contained"
            color="error"
            onClick={handleCleanupData}
            disabled={cleaningUp || cleanupConfirmText.trim().toUpperCase() !== 'RESET'}
          >
            {cleaningUp ? 'Cleaning Up...' : 'Confirm Cleanup'}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={userResetOpen} onClose={() => !resettingUsers && setUserResetOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle color="error.main">Confirm User Reset</DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: '12px !important' }}>
          <Alert severity="warning">
            This will permanently delete all user profiles and username mappings except Platform Super Administrator
            account(s). This action cannot be undone.
          </Alert>
          <TextField
            label='Type "RESET USERS" to confirm'
            value={userResetConfirmText}
            onChange={(e) => setUserResetConfirmText(e.target.value)}
            placeholder="RESET USERS"
            autoFocus
            fullWidth
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setUserResetOpen(false)} disabled={resettingUsers}>
            Cancel
          </Button>
          <Button
            variant="contained"
            color="error"
            onClick={handleResetUsers}
            disabled={resettingUsers || userResetConfirmText.trim().toUpperCase() !== 'RESET USERS'}
          >
            {resettingUsers ? 'Resetting Users...' : 'Confirm User Reset'}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={roleResetOpen} onClose={() => !resettingRoles && setRoleResetOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle color="error.main">Confirm Organization Roles Reset</DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: '12px !important' }}>
          <Alert severity="warning">
            This will permanently delete all Organization Roles except the Platform Super Administrator. This action
            cannot be undone.
          </Alert>
          <TextField
            label='Type "RESET ROLES" to confirm'
            value={roleResetConfirmText}
            onChange={(e) => setRoleResetConfirmText(e.target.value)}
            placeholder="RESET ROLES"
            autoFocus
            fullWidth
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRoleResetOpen(false)} disabled={resettingRoles}>
            Cancel
          </Button>
          <Button
            variant="contained"
            color="error"
            onClick={handleResetRoles}
            disabled={resettingRoles || roleResetConfirmText.trim().toUpperCase() !== 'RESET ROLES'}
          >
            {resettingRoles ? 'Resetting Roles...' : 'Confirm Role Reset'}
          </Button>
        </DialogActions>
      </Dialog>

      <LoadingOverlay open={cleaningUp} message="Resetting Work Requests, Work Orders & Approvals..." />
      <LoadingOverlay open={resettingUsers} message="Deleting non-Super-Admin users..." />
      <LoadingOverlay open={resettingRoles} message="Deleting non-Super-Admin organization roles..." />
    </Box>
  );
};
