import React, { useEffect, useState } from 'react';
import { Alert, Box, Button, Card, CardContent, CircularProgress, Typography } from '@mui/material';
import { useNavigate } from 'react-router-dom';
import { authService } from '@/services/authentication/authService';
import { EmailField } from '@/components/forms/EmailField';

export const MagicLinkCallbackPage: React.FC = () => {
  const navigate = useNavigate();
  const [needsEmail, setNeedsEmail] = useState(false);
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [processing, setProcessing] = useState(true);

  const attemptComplete = async (providedEmail?: string) => {
    setProcessing(true);
    setError(null);
    try {
      await authService.completeMagicLink(window.location.href, providedEmail);
      navigate('/', { replace: true });
    } catch (err: unknown) {
      if (err instanceof Error && err.message === 'EMAIL_REQUIRED') {
        setNeedsEmail(true);
      } else {
        setError(err instanceof Error ? err.message : 'Unable to complete magic link sign-in.');
      }
    } finally {
      setProcessing(false);
    }
  };

  useEffect(() => {
    attemptComplete();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Box sx={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', p: 3 }}>
      <Card sx={{ maxWidth: 420, width: '100%' }}>
        <CardContent sx={{ p: 4, textAlign: 'center' }}>
          <Typography variant="h6" fontWeight={700} gutterBottom>
            Completing Sign-In
          </Typography>
          {processing && (
            <Box sx={{ py: 3 }}>
              <CircularProgress size={32} />
            </Box>
          )}
          {error && <Alert severity="error" sx={{ my: 2 }}>{error}</Alert>}
          {needsEmail && (
            <Box sx={{ mt: 2, display: 'flex', flexDirection: 'column', gap: 2 }}>
              <Typography variant="body2" color="text.secondary">
                Please confirm your work email address to complete authentication.
              </Typography>
              <EmailField
                label="Email Address"
                value={email}
                onChange={(val) => setEmail(val)}
                required
                fullWidth
              />
              <Button variant="contained" onClick={() => attemptComplete(email)}>
                Verify &amp; Sign In
              </Button>
            </Box>
          )}
        </CardContent>
      </Card>
    </Box>
  );
};
