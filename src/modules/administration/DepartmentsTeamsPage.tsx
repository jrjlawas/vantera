import React, { useState } from 'react';
import {
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Grid2 as Grid,
  MenuItem,
  Switch,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { Add } from '@mui/icons-material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { collection, doc, getDocs, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { db } from '@/services/firebase/config';
import { recordAuditLog } from '@/services/operations/auditService';
import { useAuthStore } from '@/stores/authStore';
import { Department, Team } from '@/types/auth';

export const DepartmentsTeamsPage: React.FC = () => {
  const queryClient = useQueryClient();
  const { profile, hasPermission } = useAuthStore();
  const canManageDepts = hasPermission('department_management', 'departments', 'Manage');
  const canManageTeams = hasPermission('team_management', 'teams', 'Manage');

  const [deptOpen, setDeptOpen] = useState(false);
  const [teamOpen, setTeamOpen] = useState(false);
  const [deptName, setDeptName] = useState('');
  const [deptDesc, setDeptDesc] = useState('');
  const [teamName, setTeamName] = useState('');
  const [teamDesc, setTeamDesc] = useState('');
  const [teamDeptId, setTeamDeptId] = useState('');

  const { data: departments = [] } = useQuery({
    queryKey: ['admin-departments'],
    queryFn: async () => {
      const snap = await getDocs(collection(db, 'departments'));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Department);
    },
  });

  const { data: teams = [] } = useQuery({
    queryKey: ['admin-teams'],
    queryFn: async () => {
      const snap = await getDocs(collection(db, 'teams'));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Team);
    },
  });

  const handleCreateDept = async () => {
    if (!deptName.trim()) return;
    const ref = doc(collection(db, 'departments'));
    await setDoc(ref, {
      id: ref.id,
      name: deptName.trim(),
      description: deptDesc.trim(),
      status: 'Active',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    if (profile) {
      await recordAuditLog({
        actorUid: profile.uid,
        actorName: `${profile.firstName} ${profile.lastName}`,
        action: 'CREATE',
        module: 'Department Management',
        feature: 'Departments',
        targetRecordId: ref.id,
        targetDisplayName: deptName.trim(),
        description: `Created department "${deptName.trim()}"`,
      });
    }
    await queryClient.invalidateQueries({ queryKey: ['admin-departments'] });
    setDeptOpen(false);
    setDeptName('');
    setDeptDesc('');
  };

  const handleToggleDeptStatus = async (dept: Department) => {
    const nextStatus = dept.status === 'Active' ? 'Inactive' : 'Active';
    await updateDoc(doc(db, 'departments', dept.id), {
      status: nextStatus,
      updatedAt: serverTimestamp(),
    });
    if (profile) {
      await recordAuditLog({
        actorUid: profile.uid,
        actorName: `${profile.firstName} ${profile.lastName}`,
        action: 'STATUS_CHANGE',
        module: 'Department Management',
        feature: 'Departments',
        targetRecordId: dept.id,
        targetDisplayName: dept.name,
        description: `${nextStatus === 'Active' ? 'Enabled' : 'Disabled'} department "${dept.name}"`,
        previousValues: { status: dept.status },
        newValues: { status: nextStatus },
      });
    }
    await queryClient.invalidateQueries({ queryKey: ['admin-departments'] });
  };

  const handleCreateTeam = async () => {
    if (!teamName.trim() || !teamDeptId) return;
    const ref = doc(collection(db, 'teams'));
    await setDoc(ref, {
      id: ref.id,
      name: teamName.trim(),
      description: teamDesc.trim(),
      departmentId: teamDeptId,
      status: 'Active',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    if (profile) {
      await recordAuditLog({
        actorUid: profile.uid,
        actorName: `${profile.firstName} ${profile.lastName}`,
        action: 'CREATE',
        module: 'Team Management',
        feature: 'Teams',
        targetRecordId: ref.id,
        targetDisplayName: teamName.trim(),
        description: `Created team "${teamName.trim()}"`,
      });
    }
    await queryClient.invalidateQueries({ queryKey: ['admin-teams'] });
    setTeamOpen(false);
    setTeamName('');
    setTeamDesc('');
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
      <Box>
        <Typography variant="h5" fontWeight={700}>
          Departments &amp; Teams
        </Typography>
        <Typography variant="body2" color="text.secondary">
          Internal organizational structures within this single VANTERA deployment.
        </Typography>
      </Box>

      <Grid container spacing={2.5}>
        <Grid size={{ xs: 12, md: 6 }}>
          <Card>
            <CardContent sx={{ p: 3 }}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2 }}>
                <Typography variant="h6" fontWeight={700}>
                  Departments ({departments.length})
                </Typography>
                {canManageDepts && (
                  <Button size="small" variant="contained" startIcon={<Add />} onClick={() => setDeptOpen(true)}>
                    Add Department
                  </Button>
                )}
              </Box>
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
                {departments.map((d) => (
                  <Box
                    key={d.id}
                    sx={{
                      p: 2,
                      borderRadius: 2,
                      border: '1px solid',
                      borderColor: 'divider',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 1.5,
                      opacity: d.status === 'Active' ? 1 : 0.7,
                    }}
                  >
                    <Box sx={{ minWidth: 0 }}>
                      <Typography variant="subtitle2" fontWeight={700} noWrap>
                        {d.name}
                      </Typography>
                      <Typography variant="caption" color="text.secondary" noWrap display="block">
                        {d.description || 'No description'}
                      </Typography>
                    </Box>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexShrink: 0 }}>
                      <Chip
                        label={d.status}
                        size="small"
                        color={d.status === 'Active' ? 'success' : 'default'}
                      />
                      {canManageDepts && (
                        <Tooltip title={d.status === 'Active' ? 'Disable Department' : 'Enable Department'}>
                          <Switch
                            size="small"
                            checked={d.status === 'Active'}
                            onChange={() => handleToggleDeptStatus(d)}
                          />
                        </Tooltip>
                      )}
                    </Box>
                  </Box>
                ))}
              </Box>
            </CardContent>
          </Card>
        </Grid>

        <Grid size={{ xs: 12, md: 6 }}>
          <Card>
            <CardContent sx={{ p: 3 }}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2 }}>
                <Typography variant="h6" fontWeight={700}>
                  Teams ({teams.length})
                </Typography>
                {canManageTeams && (
                  <Button size="small" variant="contained" startIcon={<Add />} onClick={() => setTeamOpen(true)}>
                    Add Team
                  </Button>
                )}
              </Box>
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
                {teams.map((t) => {
                  const parent = departments.find((d) => d.id === t.departmentId);
                  return (
                    <Box
                      key={t.id}
                      sx={{
                        p: 2,
                        borderRadius: 2,
                        border: '1px solid',
                        borderColor: 'divider',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                      }}
                    >
                      <Box>
                        <Typography variant="subtitle2" fontWeight={700}>
                          {t.name}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          Department: {parent?.name ?? t.departmentId}
                        </Typography>
                      </Box>
                      <Chip label={t.status} size="small" color={t.status === 'Active' ? 'success' : 'default'} />
                    </Box>
                  );
                })}
              </Box>
            </CardContent>
          </Card>
        </Grid>
      </Grid>

      <Dialog open={deptOpen} onClose={() => setDeptOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>New Department</DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: '12px !important' }}>
          <TextField label="Department Name" value={deptName} onChange={(e) => setDeptName(e.target.value)} required />
          <TextField
            label="Description"
            value={deptDesc}
            onChange={(e) => setDeptDesc(e.target.value)}
            multiline
            rows={2}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeptOpen(false)}>Cancel</Button>
          <Button variant="contained" onClick={handleCreateDept}>
            Create
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={teamOpen} onClose={() => setTeamOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>New Team</DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: '12px !important' }}>
          <TextField label="Team Name" value={teamName} onChange={(e) => setTeamName(e.target.value)} required />
          <TextField
            select
            label="Parent Department"
            value={teamDeptId}
            onChange={(e) => setTeamDeptId(e.target.value)}
            required
          >
            {departments
              .filter((d) => d.status === 'Active')
              .map((d) => (
                <MenuItem key={d.id} value={d.id}>
                  {d.name}
                </MenuItem>
              ))}
          </TextField>
          <TextField
            label="Description"
            value={teamDesc}
            onChange={(e) => setTeamDesc(e.target.value)}
            multiline
            rows={2}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setTeamOpen(false)}>Cancel</Button>
          <Button variant="contained" onClick={handleCreateTeam}>
            Create
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};
