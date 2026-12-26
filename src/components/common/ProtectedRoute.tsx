import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { Box, CircularProgress, Typography, Button, Paper } from '@mui/material';
import { useAuthStore } from '@/stores/authStore';
import { PermissionAction } from '@/types/auth';
import { authService } from '@/services/authentication/authService';

interface ProtectedRouteProps {
  children: React.ReactNode;
  module?: string;
  feature?: string;
  action?: PermissionAction;
  anyOf?: { module: string; feature: string; action?: PermissionAction }[];
}

export const ProtectedRoute: React.FC<ProtectedRouteProps> = ({
  children,
  module,
  feature,
  action = 'View',
  anyOf,
}) => {
  const { firebaseUser, profile, loading, initialized, hasPermission } = useAuthStore();
  const location = useLocation();

  if (!initialized || loading) {
    return (
      <Box
        sx={{
          minHeight: '100vh',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 2,
        }}
      >
        <CircularProgress size={36} />
        <Typography variant="body2" color="text.secondary">
          Verifying VANTERA session...
        </Typography>
      </Box>
    );
  }

  if (!firebaseUser) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  if (!profile || profile.status !== 'Active') {
    return (
      <Box
        sx={{
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          p: 3,
        }}
      >
        <Paper sx={{ p: 4, maxWidth: 460, textAlign: 'center' }}>
          <Typography variant="h6" gutterBottom>
            Account Access Restricted
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
            {profile
              ? `Your account status is currently "${profile.status}". Please contact your Platform Administrator.`
              : 'Your user profile is not provisioned in this VANTERA organization.'}
          </Typography>
          <Button variant="outlined" onClick={() => authService.logout()}>
            Sign Out
          </Button>
        </Paper>
      </Box>
    );
  }

  if (anyOf && anyOf.length > 0) {
    const allowed = anyOf.some((p) => hasPermission(p.module, p.feature, p.action ?? 'View'));
    if (!allowed) {
      return (
        <Box sx={{ p: 4, maxWidth: 520, mx: 'auto', mt: 6 }}>
          <Paper sx={{ p: 4, textAlign: 'center' }}>
            <Typography variant="h6" color="error" gutterBottom>
              Permission Denied
            </Typography>
            <Typography variant="body2" color="text.secondary">
              You do not have the required authorization to access this resource.
            </Typography>
          </Paper>
        </Box>
      );
    }
  } else if (module && feature && !hasPermission(module, feature, action)) {
    return (
      <Box sx={{ p: 4, maxWidth: 520, mx: 'auto', mt: 6 }}>
        <Paper sx={{ p: 4, textAlign: 'center' }}>
          <Typography variant="h6" color="error" gutterBottom>
            Permission Denied
          </Typography>
          <Typography variant="body2" color="text.secondary">
            You do not have the required authorization ({module}.{feature}.{action}) to access this resource.
          </Typography>
        </Paper>
      </Box>
    );
  }

  return <>{children}</>;
};
