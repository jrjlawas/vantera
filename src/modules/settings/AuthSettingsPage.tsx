import React, { useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Divider,
  FormControlLabel,
  Switch,
  Typography,
} from '@mui/material';
import { Save } from '@mui/icons-material';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '@/services/firebase/config';
import { recordAuditLog } from '@/services/operations/auditService';
import { useAuthStore } from '@/stores/authStore';
import { AuthenticationSettings } from '@/types/common';

const DEFAULT_AUTH_SETTINGS: AuthenticationSettings = {
  enableEmailPassword: true,
  enableUsernamePassword: true,
  enableMagicLink: true,
  enableGoogleAuth: false,
};

export const AuthSettingsPage: React.FC = () => {
  const { profile } = useAuthStore();
  const [settings, setSettings] = useState<AuthenticationSettings>(DEFAULT_AUTH_SETTINGS);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    getDoc(doc(db, 'systemSettings', 'authentication'))
      .then((snap) => {
        if (snap.exists()) {
          setSettings({ ...DEFAULT_AUTH_SETTINGS, ...(snap.data() as AuthenticationSettings) });
        }
      })
      .catch(() => {});
  }, []);

  const handleSave = async () => {
    if (!profile) return;
    setError(null);
    setSuccess(null);

    if (
      !settings.enableEmailPassword &&
      !settings.enableUsernamePassword &&
      !settings.enableMagicLink &&
      !settings.enableGoogleAuth
    ) {
      setError('At least one authentication method must remain enabled.');
      return;
    }

    setSaving(true);
    try {
      await setDoc(
        doc(db, 'systemSettings', 'authentication'),
        {
          enableEmailPassword: settings.enableEmailPassword,
          enableUsernamePassword: settings.enableUsernamePassword,
          enableMagicLink: settings.enableMagicLink,
          enableGoogleAuth: settings.enableGoogleAuth,
          updatedAt: serverTimestamp(),
          updatedBy: profile.uid,
        },
        { merge: true },
      );

      await recordAuditLog({
        actorUid: profile.uid,
        actorName: `${profile.firstName} ${profile.lastName}`,
        action: 'UPDATE',
        module: 'System Settings',
        feature: 'Authentication Settings',
        targetRecordId: 'authentication',
        targetDisplayName: 'Login Authentication Methods',
        description: 'Updated enabled login authentication methods',
        newValues: {
          enableEmailPassword: settings.enableEmailPassword,
          enableUsernamePassword: settings.enableUsernamePassword,
          enableMagicLink: settings.enableMagicLink,
          enableGoogleAuth: settings.enableGoogleAuth,
        },
      });

      setSuccess('Authentication settings saved. Login page options updated immediately.');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save authentication settings.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Box sx={{ maxWidth: 720, display: 'flex', flexDirection: 'column', gap: 2.5 }}>
      <Box>
        <Typography variant="h5" fontWeight={700}>
          Authentication Settings
        </Typography>
        <Typography variant="body2" color="text.secondary">
          Enable or disable supported sign-in methods shown on the VANTERA Login page.
        </Typography>
      </Box>

      {error && <Alert severity="error">{error}</Alert>}
      {success && <Alert severity="success">{success}</Alert>}

      <Card>
        <CardContent sx={{ p: 3, display: 'flex', flexDirection: 'column', gap: 2 }}>
          <FormControlLabel
            control={
              <Switch
                checked={settings.enableEmailPassword}
                onChange={(e) => setSettings({ ...settings, enableEmailPassword: e.target.checked })}
              />
            }
            label={
              <Box>
                <Typography variant="body2" fontWeight={600}>
                  Email + Password
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  Standard work email and password sign-in.
                </Typography>
              </Box>
            }
          />

          <Divider />

          <FormControlLabel
            control={
              <Switch
                checked={settings.enableUsernamePassword}
                onChange={(e) => setSettings({ ...settings, enableUsernamePassword: e.target.checked })}
              />
            }
            label={
              <Box>
                <Typography variant="body2" fontWeight={600}>
                  Username + Password
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  Sign in using provisioned organization username.
                </Typography>
              </Box>
            }
          />

          <Divider />

          <FormControlLabel
            control={
              <Switch
                checked={settings.enableMagicLink}
                onChange={(e) => setSettings({ ...settings, enableMagicLink: e.target.checked })}
              />
            }
            label={
              <Box>
                <Typography variant="body2" fontWeight={600}>
                  Magic Link (Passwordless Email)
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  Single-use sign-in link sent to the user&apos;s verified email.
                </Typography>
              </Box>
            }
          />

          <Divider />

          <FormControlLabel
            control={
              <Switch
                checked={settings.enableGoogleAuth}
                onChange={(e) => setSettings({ ...settings, enableGoogleAuth: e.target.checked })}
              />
            }
            label={
              <Box>
                <Typography variant="body2" fontWeight={600}>
                  Gmail / Google Authentication
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  Sign in with Google popup. Only provisioned VANTERA accounts are permitted access.
                </Typography>
              </Box>
            }
          />

          {settings.enableGoogleAuth && (
            <Alert severity="info" variant="outlined">
              Ensure the <strong>Google</strong> sign-in provider is enabled in your Firebase Console under{' '}
              <strong>Authentication → Sign-in method</strong>.
            </Alert>
          )}

          <Box sx={{ display: 'flex', justifyContent: 'flex-end', mt: 1 }}>
            <Button variant="contained" startIcon={<Save />} onClick={handleSave} disabled={saving}>
              {saving ? 'Saving...' : 'Save Authentication Settings'}
            </Button>
          </Box>
        </CardContent>
      </Card>
    </Box>
  );
};
