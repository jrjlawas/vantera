import React, { useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  CircularProgress,
  TextField,
  Typography,
} from '@mui/material';
import { AdminPanelSettings } from '@mui/icons-material';
import { createUserWithEmailAndPassword } from 'firebase/auth';
import { doc, getDoc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { useNavigate } from 'react-router-dom';
import { auth, db } from '@/services/firebase/config';
import { buildFullAdminPermissions } from '@/constants/permissions';
import { EmailField } from '@/components/forms/EmailField';
import { BrandLogo } from '@/components/common/BrandLogo';

export const InitialSetupPage: React.FC = () => {
  const navigate = useNavigate();
  const [checking, setChecking] = useState(true);
  const [alreadyInitialized, setAlreadyInitialized] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [form, setForm] = useState({
    firstName: 'System',
    lastName: 'Administrator',
    username: 'superadmin',
    email: 'admin@vantera.local',
    password: '',
  });

  useEffect(() => {
    getDoc(doc(db, 'roles', 'super_admin'))
      .then((snap) => {
        if (snap.exists()) setAlreadyInitialized(true);
      })
      .catch(() => {
        // Ignore if rules block or offline
      })
      .finally(() => setChecking(false));
  }, []);

  const handleBootstrap = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const cred = await createUserWithEmailAndPassword(auth, form.email.trim(), form.password);
      const uid = cred.user.uid;
      const normalizedUsername = form.username.trim().toLowerCase();
      const allPerms = buildFullAdminPermissions();
      const adminPerms = { ...allPerms };
      delete adminPerms['system_settings.operational_reset.Manage'];

      const batch = writeBatch(db);

      const roles = [
        { id: 'super_admin', name: 'Platform Super Administrator', isSystemProtected: true, permissions: allPerms },
        { id: 'admin', name: 'Administrator', isSystemProtected: false, permissions: adminPerms },
        {
          id: 'manager',
          name: 'Manager',
          isSystemProtected: false,
          permissions: {
            'dashboard.overview.View': 'Department',
            'work_requests.requests.View': 'Department',
            'work_requests.requests.Create': 'Department',
            'work_requests.requests.Approve': 'Department',
            'work_orders.orders.View': 'Department',
            'work_orders.orders.Create': 'Department',
            'communications.messages.View': 'All Records',
            'communications.messages.Create': 'All Records',
            'reports.operational.View': 'Department',
          },
        },
        {
          id: 'staff',
          name: 'Staff',
          isSystemProtected: false,
          permissions: {
            'dashboard.overview.View': 'Assigned Only',
            'work_requests.requests.View': 'Created By Me',
            'work_requests.requests.Create': 'Created By Me',
            'work_orders.orders.View': 'Assigned Only',
            'work_orders.orders.Edit': 'Assigned Only',
            'communications.messages.View': 'All Records',
            'communications.messages.Create': 'All Records',
          },
        },
        {
          id: 'viewer',
          name: 'Viewer',
          isSystemProtected: false,
          permissions: { 'dashboard.overview.View': 'Assigned Only' },
        },
      ];

      for (const r of roles) {
        batch.set(doc(db, 'roles', r.id), {
          ...r,
          description: `${r.name} role`,
          isActive: true,
          isArchived: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          createdBy: uid,
        });
      }

      batch.set(doc(db, 'users', uid), {
        uid,
        firstName: form.firstName.trim(),
        lastName: form.lastName.trim(),
        username: normalizedUsername,
        email: form.email.trim().toLowerCase(),
        roleId: 'super_admin',
        status: 'Active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        createdBy: uid,
      });

      batch.set(doc(db, 'usernames', normalizedUsername), {
        uid,
        email: form.email.trim().toLowerCase(),
        createdAt: serverTimestamp(),
      });

      batch.set(doc(db, 'departments', 'ops'), {
        id: 'ops',
        name: 'Operations & Facilities',
        description: 'Core organizational operations',
        status: 'Active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batch.set(doc(db, 'workRequestCategories', 'it_support'), {
        id: 'it_support',
        name: 'IT Support',
        description: 'Hardware, software, and network assistance',
        defaultDepartmentId: 'ops',
        workOrderPolicy: 'Manual',
        isActive: true,
        subcategories: [],
      });

      batch.set(doc(db, 'workRequestCategories', 'facilities'), {
        id: 'facilities',
        name: 'Facilities Maintenance',
        description: 'Building maintenance, electrical, and HVAC',
        defaultDepartmentId: 'ops',
        workOrderPolicy: 'AutomaticAfterApproval',
        isActive: true,
        subcategories: [],
      });

      await batch.commit();
      navigate('/', { replace: true });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Initialization failed.');
    } finally {
      setSubmitting(false);
    }
  };

  if (checking) {
    return (
      <Box sx={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <CircularProgress />
      </Box>
    );
  }

  return (
    <Box sx={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', p: 3, bgcolor: 'background.default' }}>
      <Card sx={{ maxWidth: 480, width: '100%' }}>
        <CardContent sx={{ p: 4 }}>
          <Box sx={{ mb: 3 }}>
            <BrandLogo lightText={false} />
          </Box>
          <Typography variant="h5" fontWeight={700} gutterBottom>
            Initialize VANTERA Organization
          </Typography>

          {alreadyInitialized ? (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, mt: 2 }}>
              <Alert severity="info">
                This VANTERA organization already has a Platform Super Administrator configured.
              </Alert>
              <Button variant="contained" onClick={() => navigate('/login')}>
                Go to Sign In
              </Button>
            </Box>
          ) : (
            <Box component="form" onSubmit={handleBootstrap} sx={{ display: 'flex', flexDirection: 'column', gap: 2, mt: 2 }}>
              <Typography variant="body2" color="text.secondary">
                Create the first Platform Super Administrator account and baseline roles. This setup automatically locks once completed.
              </Typography>
              {error && <Alert severity="error">{error}</Alert>}
              <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 2 }}>
                <TextField
                  label="First Name"
                  value={form.firstName}
                  onChange={(e) => setForm({ ...form, firstName: e.target.value })}
                  required
                />
                <TextField
                  label="Last Name"
                  value={form.lastName}
                  onChange={(e) => setForm({ ...form, lastName: e.target.value })}
                  required
                />
              </Box>
              <TextField
                label="Username"
                value={form.username}
                onChange={(e) => setForm({ ...form, username: e.target.value })}
                required
              />
              <EmailField
                label="Admin Email"
                value={form.email}
                onChange={(val) => setForm({ ...form, email: val })}
                required
              />
              <TextField
                label="Password (min 8 chars)"
                type="password"
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                required
                inputProps={{ minLength: 8 }}
              />
              <Button
                type="submit"
                variant="contained"
                size="large"
                startIcon={<AdminPanelSettings />}
                disabled={submitting}
              >
                {submitting ? 'Initializing...' : 'Create Super Admin & Initialize'}
              </Button>
            </Box>
          )}
        </CardContent>
      </Card>
    </Box>
  );
};
