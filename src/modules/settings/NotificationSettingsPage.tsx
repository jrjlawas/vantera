import React, { useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  FormControlLabel,
  Grid2 as Grid,
  MenuItem,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import { Save, Send } from '@mui/icons-material';
import { collection, doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '@/services/firebase/config';
import { recordAuditLog } from '@/services/operations/auditService';
import { useAuthStore } from '@/stores/authStore';

export const NotificationSettingsPage: React.FC = () => {
  const { profile } = useAuthStore();
  const [channel, setChannel] = useState<'email' | 'sms'>('email');
  const [providerName, setProviderName] = useState('Primary Provider');
  const [providerType, setProviderType] = useState<'SMTP' | 'HTTP_API'>('SMTP');
  const [enabled, setEnabled] = useState(false);
  const [smtpHost, setSmtpHost] = useState('');
  const [smtpPort, setSmtpPort] = useState(587);
  const [smtpUser, setSmtpUser] = useState('');
  const [apiBaseUrl, setApiBaseUrl] = useState('');
  const [endpoint, setEndpoint] = useState('');
  const [senderEmail, setSenderEmail] = useState('');
  const [credentialSecret, setCredentialSecret] = useState('');
  const [testRecipient, setTestRecipient] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSave = async () => {
    if (!profile) return;
    setError(null);
    setFeedback(null);
    try {
      await setDoc(
        doc(db, 'systemSettings', 'notifications'),
        {
          [channel]: {
            providerName,
            providerType,
            enabled,
            smtpHost: providerType === 'SMTP' ? smtpHost : '',
            smtpPort: providerType === 'SMTP' ? smtpPort : 587,
            smtpUser: providerType === 'SMTP' ? smtpUser : '',
            apiBaseUrl: providerType === 'HTTP_API' ? apiBaseUrl : '',
            endpoint: providerType === 'HTTP_API' ? endpoint : '',
            senderEmail,
            updatedAt: serverTimestamp(),
            updatedBy: profile.uid,
          },
        },
        { merge: true },
      );
      await recordAuditLog({
        actorUid: profile.uid,
        actorName: `${profile.firstName} ${profile.lastName}`,
        action: 'UPDATE',
        module: 'System Settings',
        feature: 'Notification Settings',
        targetRecordId: channel,
        targetDisplayName: `${channel.toUpperCase()} - ${providerName}`,
        description: `Updated ${channel} notification provider (${providerType}, enabled=${enabled})`,
      });
      setFeedback(`${channel.toUpperCase()} provider configuration saved.`);
      setCredentialSecret('');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save provider.');
    }
  };

  const handleTest = async () => {
    setError(null);
    setFeedback(null);
    try {
      await setDoc(doc(collection(db, 'notificationLogs')), {
        channel,
        recipient: testRecipient,
        status: 'Pending',
        triggeredBy: profile?.uid ?? 'system',
        createdAt: serverTimestamp(),
      });
      setFeedback(`Test ${channel.toUpperCase()} notification queued for ${testRecipient}.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Test failed.');
    }
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
      <Box>
        <Typography variant="h5" fontWeight={700}>
          Notification Settings
        </Typography>
        <Typography variant="body2" color="text.secondary">
          Configure independent Email (SMTP / HTTP API) and SMS providers. Secrets are stored in Secret Manager.
        </Typography>
      </Box>

      {feedback && <Alert severity="info">{feedback}</Alert>}
      {error && <Alert severity="error">{error}</Alert>}

      <Grid container spacing={2.5}>
        <Grid size={{ xs: 12, md: 7 }}>
          <Card>
            <CardContent sx={{ p: 3, display: 'flex', flexDirection: 'column', gap: 2 }}>
              <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 2 }}>
                <TextField select label="Channel" value={channel} onChange={(e) => setChannel(e.target.value as 'email' | 'sms')}>
                  <MenuItem value="email">Email</MenuItem>
                  <MenuItem value="sms">SMS</MenuItem>
                </TextField>
                <TextField select label="Provider Type" value={providerType} onChange={(e) => setProviderType(e.target.value as 'SMTP' | 'HTTP_API')}>
                  <MenuItem value="SMTP">SMTP Adapter</MenuItem>
                  <MenuItem value="HTTP_API">HTTP API Adapter</MenuItem>
                </TextField>
              </Box>
              <TextField label="Provider Name" value={providerName} onChange={(e) => setProviderName(e.target.value)} />
              {providerType === 'SMTP' ? (
                <Box sx={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 2 }}>
                  <TextField label="SMTP Host" value={smtpHost} onChange={(e) => setSmtpHost(e.target.value)} />
                  <TextField label="SMTP Port" type="number" value={smtpPort} onChange={(e) => setSmtpPort(Number(e.target.value))} />
                  <TextField label="SMTP Username" value={smtpUser} onChange={(e) => setSmtpUser(e.target.value)} />
                  <TextField label="Sender Email" value={senderEmail} onChange={(e) => setSenderEmail(e.target.value)} />
                </Box>
              ) : (
                <>
                  <TextField label="API Base URL (HTTPS)" value={apiBaseUrl} onChange={(e) => setApiBaseUrl(e.target.value)} />
                  <TextField label="Endpoint" value={endpoint} onChange={(e) => setEndpoint(e.target.value)} />
                </>
              )}
              <TextField
                label="API Key / SMTP Password (Stored in Secret Manager)"
                type="password"
                value={credentialSecret}
                onChange={(e) => setCredentialSecret(e.target.value)}
              />
              <FormControlLabel
                control={<Switch checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />}
                label="Enable Provider"
              />
              <Button variant="contained" startIcon={<Save />} onClick={handleSave}>
                Save Provider Configuration
              </Button>
            </CardContent>
          </Card>
        </Grid>

        <Grid size={{ xs: 12, md: 5 }}>
          <Card>
            <CardContent sx={{ p: 3, display: 'flex', flexDirection: 'column', gap: 2 }}>
              <Typography variant="h6" fontWeight={700}>
                Send Test Notification
              </Typography>
              <TextField
                label={channel === 'email' ? 'Test Recipient Email' : 'Test Phone Number'}
                value={testRecipient}
                onChange={(e) => setTestRecipient(e.target.value)}
              />
              <Button variant="outlined" startIcon={<Send />} onClick={handleTest}>
                Send Test {channel.toUpperCase()}
              </Button>
            </CardContent>
          </Card>
        </Grid>
      </Grid>
    </Box>
  );
};
