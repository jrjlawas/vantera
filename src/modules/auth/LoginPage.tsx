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
  Tab,
  Tabs,
  TextField,
  Typography,
  useTheme,
} from '@mui/material';
import { LockOutlined, EmailOutlined, PersonOutlined, MarkEmailReadOutlined } from '@mui/icons-material';
import { doc, getDoc } from 'firebase/firestore';
import { useNavigate } from 'react-router-dom';
import { db } from '@/services/firebase/config';
import { authService } from '@/services/authentication/authService';
import { BrandLogo } from '@/components/common/BrandLogo';
import { useUiStore } from '@/stores/uiStore';

type AuthTab = 'email' | 'username' | 'magic';

export const LoginPage: React.FC = () => {
  const theme = useTheme();
  const navigate = useNavigate();
  const { businessProfile } = useUiStore();

  const [tab, setTab] = useState<AuthTab>('email');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [magicSent, setMagicSent] = useState(false);

  const [resetOpen, setResetOpen] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [resetMessage, setResetMessage] = useState<string | null>(null);
  const [needsSetup, setNeedsSetup] = useState(false);

  useEffect(() => {
    getDoc(doc(db, 'roles', 'super_admin'))
      .then((snap) => {
        if (!snap.exists()) setNeedsSetup(true);
      })
      .catch(() => {
        // Ignore if offline
      });
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (tab === 'email') {
        await authService.loginWithEmail(identifier, password);
        navigate('/', { replace: true });
      } else if (tab === 'username') {
        await authService.loginWithUsername(identifier, password);
        navigate('/', { replace: true });
      } else {
        await authService.requestMagicLink(identifier);
        setMagicSent(true);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Authentication failed. Please check your credentials.';
      setError(msg.replace('Firebase: ', ''));
    } finally {
      setSubmitting(false);
    }
  };

  const handlePasswordReset = async () => {
    if (!resetEmail.trim()) return;
    try {
      await authService.sendPasswordReset(resetEmail);
      setResetMessage('If an account exists for that email, a password reset link has been sent.');
    } catch {
      setResetMessage('If an account exists for that email, a password reset link has been sent.');
    }
  };

  return (
    <Box
      sx={{
        minHeight: '100vh',
        display: 'grid',
        gridTemplateColumns: { xs: '1fr', md: '1.05fr 1fr' },
        bgcolor: 'background.default',
      }}
    >
      {/* Left Executive Brand Panel */}
      <Box
        sx={{
          display: { xs: 'none', md: 'flex' },
          flexDirection: 'column',
          justifyContent: 'space-between',
          p: 6,
          bgcolor: theme.palette.vantera.sidebar,
          color: '#F8FAFC',
          backgroundImage:
            'radial-gradient(circle at 80% 20%, rgba(197, 160, 89, 0.16) 0%, transparent 50%)',
        }}
      >
        <BrandLogo size={42} lightText />
        <Box sx={{ maxWidth: 460 }}>
          <Typography
            variant="overline"
            sx={{ color: '#C5A059', letterSpacing: '0.16em', fontWeight: 700 }}
          >
            Enterprise Operations Platform
          </Typography>
          <Typography variant="h3" sx={{ mt: 1.5, mb: 2, fontWeight: 700, lineHeight: 1.2 }}>
            One Platform. Every Operation. Total Control.
          </Typography>
          <Typography variant="body1" sx={{ color: '#94A3B8', lineHeight: 1.7 }}>
            {businessProfile.businessDescription ||
              'Centralize administrative operations, service requests, work execution, approvals, payments, assets, and secure internal communications.'}
          </Typography>
        </Box>
        <Typography variant="caption" sx={{ color: '#64748B' }}>
          Protected by VANTERA RBAC &amp; Immutable Audit Governance. Public self-registration is disabled.
        </Typography>
      </Box>

      {/* Right Sign-In Panel */}
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          p: { xs: 2.5, sm: 5 },
        }}
      >
        <Card sx={{ width: '100%', maxWidth: 460 }}>
          <CardContent sx={{ p: { xs: 3, sm: 4 } }}>
            <Box sx={{ display: { xs: 'flex', md: 'none' }, mb: 3 }}>
              <BrandLogo lightText={theme.palette.mode === 'dark'} />
            </Box>

            <Typography variant="h5" fontWeight={700} gutterBottom>
              Sign in to {businessProfile.businessName || 'VANTERA'}
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
              Access is restricted to provisioned organization accounts.
            </Typography>

            <Tabs
              value={tab}
              onChange={(_, v) => {
                setTab(v);
                setError(null);
                setMagicSent(false);
              }}
              variant="fullWidth"
              sx={{ mb: 3, borderBottom: `1px solid ${theme.palette.divider}` }}
            >
              <Tab icon={<EmailOutlined fontSize="small" />} iconPosition="start" label="Email" value="email" />
              <Tab icon={<PersonOutlined fontSize="small" />} iconPosition="start" label="Username" value="username" />
              <Tab icon={<MarkEmailReadOutlined fontSize="small" />} iconPosition="start" label="Magic Link" value="magic" />
            </Tabs>

            {error && (
              <Alert severity="error" sx={{ mb: 2.5 }}>
                {error}
              </Alert>
            )}

            {needsSetup && (
              <Alert
                severity="info"
                sx={{ mb: 2.5 }}
                action={
                  <Button color="inherit" size="small" onClick={() => navigate('/setup')}>
                    Initialize
                  </Button>
                }
              >
                No Super Administrator found yet. Run first-time setup.
              </Alert>
            )}

            {magicSent ? (
              <Alert severity="success" sx={{ mb: 2 }}>
                A single-use sign-in link has been sent to <strong>{identifier}</strong>. Open the link on this device to complete authentication.
              </Alert>
            ) : (
              <Box component="form" onSubmit={handleSubmit} sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <TextField
                  label={tab === 'username' ? 'Username' : 'Work Email Address'}
                  type={tab === 'username' ? 'text' : 'email'}
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  required
                  fullWidth
                  autoFocus
                />

                {tab !== 'magic' && (
                  <TextField
                    label="Password"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    fullWidth
                  />
                )}

                <Button
                  type="submit"
                  variant="contained"
                  size="large"
                  disabled={submitting}
                  startIcon={<LockOutlined />}
                  sx={{ mt: 1, py: 1.25 }}
                >
                  {submitting
                    ? 'Authenticating...'
                    : tab === 'magic'
                      ? 'Send Magic Sign-In Link'
                      : 'Sign In'}
                </Button>

                {tab !== 'magic' && (
                  <Box sx={{ display: 'flex', justifyContent: 'flex-end' }}>
                    <Button size="small" onClick={() => setResetOpen(true)}>
                      Forgot password?
                    </Button>
                  </Box>
                )}
              </Box>
            )}
          </CardContent>
        </Card>
      </Box>

      <Dialog open={resetOpen} onClose={() => setResetOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Reset Password</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Enter your provisioned organization email to receive a password reset link.
          </Typography>
          <TextField
            label="Email Address"
            type="email"
            fullWidth
            value={resetEmail}
            onChange={(e) => setResetEmail(e.target.value)}
          />
          {resetMessage && (
            <Alert severity="info" sx={{ mt: 2 }}>
              {resetMessage}
            </Alert>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setResetOpen(false)}>Close</Button>
          <Button variant="contained" onClick={handlePasswordReset}>
            Send Reset Link
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};
