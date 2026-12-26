import React, { useEffect, useState } from 'react';
import { Alert, Box, Button, Card, CardContent, Divider, MenuItem, TextField, Typography } from '@mui/material';
import { Save, Upload } from '@mui/icons-material';
import { saveBusinessProfile } from '@/services/operations/adminService';
import { COUNTRY_PHONE_CONFIGS } from '@/utils/phoneMask';
import { useAuthStore } from '@/stores/authStore';
import { useUiStore } from '@/stores/uiStore';

export const BusinessInfoPage: React.FC = () => {
  const { profile } = useAuthStore();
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
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setName(businessProfile.businessName);
    setDescription(businessProfile.businessDescription);
    setLogo(businessProfile.businessLogo ?? '');
    setTabLogo(businessProfile.browserTabLogo ?? '');
    const curr = businessProfile.currency || 'USD';
    setCurrencyMode(curr === 'USD' ? 'USD' : curr === 'PHP' ? 'PHP' : 'Others');
    setCustomCurrency(curr !== 'USD' && curr !== 'PHP' ? curr : '');
    setCountry(businessProfile.country || 'US');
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
      await saveBusinessProfile(
        {
          businessName: name,
          businessDescription: description,
          businessLogo: logo || undefined,
          browserTabLogo: tabLogo || undefined,
          currency: resolvedCurrency,
          country,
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
    </Box>
  );
};
