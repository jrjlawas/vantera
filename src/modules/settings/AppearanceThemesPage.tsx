import React, { useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Grid2 as Grid,
  MenuItem,
  TextField,
  Typography,
} from '@mui/material';
import { RestartAlt, Save } from '@mui/icons-material';
import { saveAppearanceSettings } from '@/services/operations/adminService';
import { useAuthStore } from '@/stores/authStore';
import { useUiStore } from '@/stores/uiStore';
import { DEFAULT_APPEARANCE_SETTINGS, THEME_PRESETS } from '@/theme/defaultThemes';
import { AppearanceSettings, ThemeMode } from '@/types/common';

export const AppearanceThemesPage: React.FC = () => {
  const { profile } = useAuthStore();
  const { appearance } = useUiStore();
  const [draft, setDraft] = useState<AppearanceSettings>(appearance);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSave = async () => {
    if (!profile) return;
    setSaving(true);
    setFeedback(null);
    setError(null);
    try {
      await saveAppearanceSettings(
        {
          defaultMode: draft.defaultMode,
          activePreset: draft.activePreset,
          light: draft.light,
          dark: draft.dark,
        },
        profile,
      );
      setFeedback('Global appearance & theme tokens saved.');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Only Platform Super Administrator can update global themes.');
    } finally {
      setSaving(false);
    }
  };

  const renderPaletteFields = (modeKey: 'light' | 'dark', title: string) => (
    <Card>
      <CardContent sx={{ p: 3 }}>
        <Typography variant="h6" fontWeight={700} gutterBottom>
          {title}
        </Typography>
        <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 2, mt: 2 }}>
          {(Object.keys(draft[modeKey]) as (keyof typeof draft.light)[]).map((token) => (
            <TextField
              key={token}
              label={token.charAt(0).toUpperCase() + token.slice(1)}
              type="color"
              value={draft[modeKey][token]}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  [modeKey]: { ...draft[modeKey], [token]: e.target.value },
                })
              }
              InputLabelProps={{ shrink: true }}
              size="small"
            />
          ))}
        </Box>
      </CardContent>
    </Card>
  );

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 2 }}>
        <Box>
          <Typography variant="h5" fontWeight={700}>
            Appearance &amp; Themes
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Configure organization-wide Light &amp; Dark theme tokens via MUI ThemeProvider.
          </Typography>
        </Box>
        <Box sx={{ display: 'flex', gap: 1 }}>
          <Button
            variant="outlined"
            startIcon={<RestartAlt />}
            onClick={() => setDraft(DEFAULT_APPEARANCE_SETTINGS)}
          >
            Reset Defaults
          </Button>
          <Button variant="contained" startIcon={<Save />} onClick={handleSave} disabled={saving}>
            {saving ? 'Saving...' : 'Save Global Theme'}
          </Button>
        </Box>
      </Box>

      {feedback && <Alert severity="success">{feedback}</Alert>}
      {error && <Alert severity="error">{error}</Alert>}

      <Card>
        <CardContent sx={{ p: 3, display: 'flex', gap: 2, flexWrap: 'wrap' }}>
          <TextField
            select
            label="Default Mode"
            value={draft.defaultMode}
            onChange={(e) => setDraft({ ...draft, defaultMode: e.target.value as ThemeMode })}
            sx={{ minWidth: 200 }}
          >
            <MenuItem value="light">Light Mode</MenuItem>
            <MenuItem value="dark">Dark / Night Mode</MenuItem>
            <MenuItem value="system">System Default</MenuItem>
          </TextField>

          <TextField
            select
            label="Theme Preset"
            value={draft.activePreset ?? ''}
            onChange={(e) => {
              const preset = THEME_PRESETS.find((p) => p.name === e.target.value);
              if (preset) setDraft(preset.settings);
            }}
            sx={{ minWidth: 280 }}
          >
            {THEME_PRESETS.map((p) => (
              <MenuItem key={p.name} value={p.name}>
                {p.name}
              </MenuItem>
            ))}
          </TextField>
        </CardContent>
      </Card>

      <Grid container spacing={2.5}>
        <Grid size={{ xs: 12, md: 6 }}>{renderPaletteFields('light', 'Light Mode Tokens')}</Grid>
        <Grid size={{ xs: 12, md: 6 }}>{renderPaletteFields('dark', 'Dark / Night Mode Tokens')}</Grid>
      </Grid>
    </Box>
  );
};
