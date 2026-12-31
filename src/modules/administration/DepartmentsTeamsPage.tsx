import React, { useMemo, useState } from 'react';
import {
  Avatar,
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
  IconButton,
  MenuItem,
  Switch,
  Tab,
  Tabs,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { AccountTree, Add, Business, Edit, ExpandLess, ExpandMore, Person } from '@mui/icons-material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { collection, doc, getDocs, limit, query, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { db } from '@/services/firebase/config';
import { recordAuditLog } from '@/services/operations/auditService';
import { useAuthStore } from '@/stores/authStore';
import { Department, Role, Team, UserProfile } from '@/types/auth';

export const DepartmentsTeamsPage: React.FC = () => {
  const queryClient = useQueryClient();
  const { profile, hasPermission } = useAuthStore();
  const canManageDepts = hasPermission('department_management', 'departments', 'Manage');
  const canEditDepts = canManageDepts || hasPermission('department_management', 'departments', 'Edit');
  const canManageTeams = hasPermission('team_management', 'teams', 'Manage');
  const canEditTeams = canManageTeams || hasPermission('team_management', 'teams', 'Edit');

  const [deptOpen, setDeptOpen] = useState(false);
  const [teamOpen, setTeamOpen] = useState(false);
  const [editingDept, setEditingDept] = useState<Department | null>(null);
  const [editingTeam, setEditingTeam] = useState<Team | null>(null);
  const [deptName, setDeptName] = useState('');
  const [deptDesc, setDeptDesc] = useState('');
  const [teamName, setTeamName] = useState('');
  const [teamDesc, setTeamDesc] = useState('');
  const [teamDeptId, setTeamDeptId] = useState('');
  const [orgViewMode, setOrgViewMode] = useState<'reporting' | 'departments'>('reporting');
  const [orgDeptFilter, setOrgDeptFilter] = useState<string>('all');
  const [collapsedNodes, setCollapsedNodes] = useState<Record<string, boolean>>({});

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

  const { data: users = [] } = useQuery({
    queryKey: ['admin-org-users'],
    queryFn: async () => {
      const snap = await getDocs(query(collection(db, 'users'), limit(500)));
      return snap.docs.map((d) => ({ uid: d.id, ...d.data() }) as UserProfile);
    },
  });

  const { data: roles = [] } = useQuery({
    queryKey: ['admin-roles'],
    queryFn: async () => {
      const snap = await getDocs(collection(db, 'roles'));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Role);
    },
  });

  const roleMap = useMemo(() => {
    const m: Record<string, string> = {};
    roles.forEach((r) => {
      m[r.id] = r.name;
    });
    return m;
  }, [roles]);

  const deptMap = useMemo(() => {
    const m: Record<string, Department> = {};
    departments.forEach((d) => {
      m[d.id] = d;
    });
    return m;
  }, [departments]);

  const teamMap = useMemo(() => {
    const m: Record<string, Team> = {};
    teams.forEach((t) => {
      m[t.id] = t;
    });
    return m;
  }, [teams]);

  const filteredOrgUsers = useMemo(
    () =>
      orgDeptFilter === 'all'
        ? users
        : orgDeptFilter === '__unassigned__'
          ? users.filter((u) => !u.departmentId)
          : users.filter((u) => u.departmentId === orgDeptFilter),
    [users, orgDeptFilter],
  );

  const { rootUsers, childrenByManager } = useMemo(() => {
    const visibleIds = new Set(filteredOrgUsers.map((u) => u.uid));
    const children: Record<string, UserProfile[]> = {};
    const roots: UserProfile[] = [];

    filteredOrgUsers.forEach((u) => {
      if (u.reportsToUid && u.reportsToUid !== u.uid && visibleIds.has(u.reportsToUid)) {
        if (!children[u.reportsToUid]) children[u.reportsToUid] = [];
        children[u.reportsToUid].push(u);
      } else {
        roots.push(u);
      }
    });

    return { rootUsers: roots, childrenByManager: children };
  }, [filteredOrgUsers]);

  const toggleCollapseNode = (uid: string) => {
    setCollapsedNodes((prev) => ({ ...prev, [uid]: !prev[uid] }));
  };

  const renderOrgNode = (u: UserProfile, visited: Set<string>): React.ReactNode => {
    if (visited.has(u.uid)) return null;
    const nextVisited = new Set(visited);
    nextVisited.add(u.uid);

    const directReports = childrenByManager[u.uid] ?? [];
    const isCollapsed = Boolean(collapsedNodes[u.uid]);
    const deptName = u.departmentId ? deptMap[u.departmentId]?.name : undefined;
    const teamName = u.teamId ? teamMap[u.teamId]?.name : undefined;
    const manager = u.reportsToUid ? users.find((m) => m.uid === u.reportsToUid) : undefined;

    return (
      <Box key={u.uid} sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
        <Box
          sx={{
            p: 1.5,
            minWidth: 210,
            maxWidth: 240,
            borderRadius: 2,
            border: '1.5px solid',
            borderColor: directReports.length > 0 ? 'primary.main' : 'divider',
            bgcolor: 'background.paper',
            boxShadow: 1,
            display: 'flex',
            flexDirection: 'column',
            gap: 0.75,
          }}
        >
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
            <Avatar src={u.profilePicture || undefined} sx={{ width: 38, height: 38, fontSize: '0.82rem', bgcolor: 'primary.main' }}>
              {u.firstName?.[0]}
              {u.lastName?.[0]}
            </Avatar>
            <Box sx={{ minWidth: 0, flex: 1 }}>
              <Typography variant="subtitle2" fontWeight={700} noWrap>
                {u.firstName} {u.lastName}
              </Typography>
              <Typography variant="caption" color="text.secondary" noWrap display="block">
                {roleMap[u.roleId] ?? u.roleId}
                {u.managementLevel ? ` • ${u.managementLevel}` : ''}
              </Typography>
            </Box>
          </Box>

          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
            {deptName && <Chip size="small" label={deptName} variant="outlined" sx={{ height: 20, fontSize: '0.68rem' }} />}
            {teamName && <Chip size="small" label={teamName} color="info" variant="outlined" sx={{ height: 20, fontSize: '0.68rem' }} />}
            <Chip
              size="small"
              label={u.status}
              color={u.status === 'Active' ? 'success' : 'default'}
              sx={{ height: 20, fontSize: '0.68rem' }}
            />
          </Box>

          {manager && (
            <Typography variant="caption" color="text.secondary" noWrap>
              Reports to: {manager.firstName} {manager.lastName}
            </Typography>
          )}

          {directReports.length > 0 && (
            <Button
              size="small"
              variant="text"
              endIcon={isCollapsed ? <ExpandMore fontSize="small" /> : <ExpandLess fontSize="small" />}
              onClick={() => toggleCollapseNode(u.uid)}
              sx={{ alignSelf: 'flex-start', py: 0, px: 0.5, fontSize: '0.72rem', minHeight: 24 }}
            >
              {directReports.length} direct {directReports.length === 1 ? 'report' : 'reports'}
            </Button>
          )}
        </Box>

        {directReports.length > 0 && !isCollapsed && (
          <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
            <Box sx={{ width: 2, height: 18, bgcolor: 'divider' }} />
            <Box
              sx={{
                display: 'flex',
                gap: 2.5,
                pt: 2,
                px: 1,
                borderTop: directReports.length > 1 ? '2px solid' : 'none',
                borderColor: 'divider',
                position: 'relative',
              }}
            >
              {directReports.map((child) => (
                <Box key={child.uid} sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', position: 'relative' }}>
                  {directReports.length > 1 && (
                    <Box sx={{ width: 2, height: 16, bgcolor: 'divider', mt: -2, mb: 0.5 }} />
                  )}
                  {renderOrgNode(child, nextVisited)}
                </Box>
              ))}
            </Box>
          </Box>
        )}
      </Box>
    );
  };

  const openCreateDept = () => {
    setEditingDept(null);
    setDeptName('');
    setDeptDesc('');
    setDeptOpen(true);
  };

  const openEditDept = (dept: Department) => {
    setEditingDept(dept);
    setDeptName(dept.name);
    setDeptDesc(dept.description ?? '');
    setDeptOpen(true);
  };

  const handleSaveDept = async () => {
    if (!deptName.trim()) return;
    if (editingDept) {
      await updateDoc(doc(db, 'departments', editingDept.id), {
        name: deptName.trim(),
        description: deptDesc.trim(),
        updatedAt: serverTimestamp(),
      });
      if (profile) {
        await recordAuditLog({
          actorUid: profile.uid,
          actorName: `${profile.firstName} ${profile.lastName}`,
          action: 'UPDATE',
          module: 'Department Management',
          feature: 'Departments',
          targetRecordId: editingDept.id,
          targetDisplayName: deptName.trim(),
          description: `Updated department "${deptName.trim()}"`,
          previousValues: { name: editingDept.name, description: editingDept.description },
          newValues: { name: deptName.trim(), description: deptDesc.trim() },
        });
      }
    } else {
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
    }
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['admin-departments'] }),
      queryClient.invalidateQueries({ queryKey: ['departments'] }),
      queryClient.invalidateQueries({ queryKey: ['departments-designer'] }),
    ]);
    setDeptOpen(false);
    setEditingDept(null);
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
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['admin-departments'] }),
      queryClient.invalidateQueries({ queryKey: ['departments'] }),
      queryClient.invalidateQueries({ queryKey: ['departments-designer'] }),
    ]);
  };

  const openCreateTeam = () => {
    setEditingTeam(null);
    setTeamName('');
    setTeamDesc('');
    setTeamDeptId('');
    setTeamOpen(true);
  };

  const openEditTeam = (team: Team) => {
    setEditingTeam(team);
    setTeamName(team.name);
    setTeamDesc(team.description ?? '');
    setTeamDeptId(team.departmentId ?? '');
    setTeamOpen(true);
  };

  const handleSaveTeam = async () => {
    if (!teamName.trim() || !teamDeptId) return;
    if (editingTeam) {
      await updateDoc(doc(db, 'teams', editingTeam.id), {
        name: teamName.trim(),
        description: teamDesc.trim(),
        departmentId: teamDeptId,
        updatedAt: serverTimestamp(),
      });
      if (profile) {
        await recordAuditLog({
          actorUid: profile.uid,
          actorName: `${profile.firstName} ${profile.lastName}`,
          action: 'UPDATE',
          module: 'Team Management',
          feature: 'Teams',
          targetRecordId: editingTeam.id,
          targetDisplayName: teamName.trim(),
          description: `Updated team "${teamName.trim()}"`,
          previousValues: {
            name: editingTeam.name,
            description: editingTeam.description,
            departmentId: editingTeam.departmentId,
          },
          newValues: {
            name: teamName.trim(),
            description: teamDesc.trim(),
            departmentId: teamDeptId,
          },
        });
      }
    } else {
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
    }
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['admin-teams'] }),
      queryClient.invalidateQueries({ queryKey: ['teams'] }),
      queryClient.invalidateQueries({ queryKey: ['teams-all-exec'] }),
    ]);
    setTeamOpen(false);
    setEditingTeam(null);
    setTeamName('');
    setTeamDesc('');
    setTeamDeptId('');
  };

  const handleToggleTeamStatus = async (team: Team) => {
    const nextStatus = team.status === 'Active' ? 'Inactive' : 'Active';
    await updateDoc(doc(db, 'teams', team.id), {
      status: nextStatus,
      updatedAt: serverTimestamp(),
    });
    if (profile) {
      await recordAuditLog({
        actorUid: profile.uid,
        actorName: `${profile.firstName} ${profile.lastName}`,
        action: 'STATUS_CHANGE',
        module: 'Team Management',
        feature: 'Teams',
        targetRecordId: team.id,
        targetDisplayName: team.name,
        description: `${nextStatus === 'Active' ? 'Enabled' : 'Disabled'} team "${team.name}"`,
        previousValues: { status: team.status },
        newValues: { status: nextStatus },
      });
    }
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['admin-teams'] }),
      queryClient.invalidateQueries({ queryKey: ['teams'] }),
      queryClient.invalidateQueries({ queryKey: ['teams-all-exec'] }),
    ]);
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
                  <Button size="small" variant="contained" startIcon={<Add />} onClick={openCreateDept}>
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
                      {canEditDepts && (
                        <Tooltip title="Edit Department">
                          <IconButton size="small" onClick={() => openEditDept(d)}>
                            <Edit fontSize="small" />
                          </IconButton>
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
                  <Button size="small" variant="contained" startIcon={<Add />} onClick={openCreateTeam}>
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
                        gap: 1.5,
                        opacity: t.status === 'Active' ? 1 : 0.7,
                      }}
                    >
                      <Box sx={{ minWidth: 0 }}>
                        <Typography variant="subtitle2" fontWeight={700} noWrap>
                          {t.name}
                        </Typography>
                        <Typography variant="caption" color="text.secondary" noWrap display="block">
                          Department: {parent?.name ?? t.departmentId}
                        </Typography>
                        {t.description && (
                          <Typography variant="caption" color="text.secondary" noWrap display="block">
                            {t.description}
                          </Typography>
                        )}
                      </Box>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexShrink: 0 }}>
                        <Chip label={t.status} size="small" color={t.status === 'Active' ? 'success' : 'default'} />
                        {canManageTeams && (
                          <Tooltip title={t.status === 'Active' ? 'Disable Team' : 'Enable Team'}>
                            <Switch
                              size="small"
                              checked={t.status === 'Active'}
                              onChange={() => handleToggleTeamStatus(t)}
                            />
                          </Tooltip>
                        )}
                        {canEditTeams && (
                          <Tooltip title="Edit Team">
                            <IconButton size="small" onClick={() => openEditTeam(t)}>
                              <Edit fontSize="small" />
                            </IconButton>
                          </Tooltip>
                        )}
                      </Box>
                    </Box>
                  );
                })}
              </Box>
            </CardContent>
          </Card>
        </Grid>
      </Grid>

      <Card>
        <CardContent sx={{ p: 3, display: 'flex', flexDirection: 'column', gap: 2 }}>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1.5 }}>
            <Box>
              <Typography variant="h6" fontWeight={700}>
                Organization &amp; Reporting Chart
              </Typography>
              <Typography variant="caption" color="text.secondary">
                Visual reporting hierarchy (who reports to whom) and department/team structure across {users.length} user(s)
              </Typography>
            </Box>
            <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'center', flexWrap: 'wrap' }}>
              <TextField
                select
                size="small"
                label="Filter Department"
                value={orgDeptFilter}
                onChange={(e) => setOrgDeptFilter(e.target.value)}
                sx={{ minWidth: 190 }}
              >
                <MenuItem value="all">All Departments ({users.length})</MenuItem>
                {departments.map((d) => (
                  <MenuItem key={d.id} value={d.id}>
                    {d.name} ({users.filter((u) => u.departmentId === d.id).length})
                  </MenuItem>
                ))}
                <MenuItem value="__unassigned__">
                  Unassigned ({users.filter((u) => !u.departmentId).length})
                </MenuItem>
              </TextField>
            </Box>
          </Box>

          <Tabs
            value={orgViewMode}
            onChange={(_, v) => setOrgViewMode(v)}
            sx={{ borderBottom: 1, borderColor: 'divider' }}
          >
            <Tab icon={<AccountTree fontSize="small" />} iconPosition="start" label="Reporting Hierarchy Chart" value="reporting" />
            <Tab icon={<Business fontSize="small" />} iconPosition="start" label="Department & Team Structure" value="departments" />
          </Tabs>

          {orgViewMode === 'reporting' ? (
            <Box sx={{ overflowX: 'auto', WebkitOverflowScrolling: 'touch', py: 2, px: 1 }}>
              {rootUsers.length > 0 ? (
                <Box sx={{ display: 'inline-flex', gap: 4, minWidth: '100%', justifyContent: 'center', alignItems: 'flex-start' }}>
                  {rootUsers.map((root) => renderOrgNode(root, new Set()))}
                </Box>
              ) : (
                <Typography variant="body2" color="text.secondary" align="center" sx={{ py: 3 }}>
                  No users found for the selected department filter.
                </Typography>
              )}
            </Box>
          ) : (
            <Grid container spacing={2}>
              {departments
                .filter((d) => orgDeptFilter === 'all' || orgDeptFilter === d.id)
                .map((dept) => {
                  const deptUsers = users.filter((u) => u.departmentId === dept.id);
                  const deptTeams = teams.filter((t) => t.departmentId === dept.id);
                  const deptHead = dept.headUid ? users.find((u) => u.uid === dept.headUid) : undefined;
                  return (
                    <Grid key={dept.id} size={{ xs: 12, md: 6 }}>
                      <Box sx={{ p: 2, borderRadius: 2, border: '1px solid', borderColor: 'divider', height: '100%' }}>
                        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
                          <Typography variant="subtitle1" fontWeight={700}>
                            {dept.name}
                          </Typography>
                          <Chip size="small" label={`${deptUsers.length} user(s)`} color="primary" variant="outlined" />
                        </Box>
                        {deptHead && (
                          <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>
                            Department Head: {deptHead.firstName} {deptHead.lastName}
                          </Typography>
                        )}
                        {deptTeams.length > 0 && (
                          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, mt: 1 }}>
                            {deptTeams.map((t) => {
                              const teamMembers = deptUsers.filter((u) => u.teamId === t.id);
                              return (
                                <Box key={t.id} sx={{ p: 1.25, borderRadius: 1.5, bgcolor: 'action.hover' }}>
                                  <Typography variant="caption" fontWeight={700} display="block" sx={{ mb: 0.75 }}>
                                    Team: {t.name} ({teamMembers.length})
                                  </Typography>
                                  <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
                                    {teamMembers.map((m) => {
                                      const mgr = m.reportsToUid ? users.find((x) => x.uid === m.reportsToUid) : undefined;
                                      return (
                                        <Chip
                                          key={m.uid}
                                          size="small"
                                          avatar={
                                            <Avatar src={m.profilePicture || undefined}>
                                              {m.firstName?.[0] || <Person fontSize="small" />}
                                            </Avatar>
                                          }
                                          label={`${m.firstName} ${m.lastName}${mgr ? ` → ${mgr.firstName} ${mgr.lastName}` : ''}`}
                                          variant="outlined"
                                        />
                                      );
                                    })}
                                    {teamMembers.length === 0 && (
                                      <Typography variant="caption" color="text.secondary">
                                        No team members assigned
                                      </Typography>
                                    )}
                                  </Box>
                                </Box>
                              );
                            })}
                          </Box>
                        )}
                        {deptUsers.filter((u) => !u.teamId).length > 0 && (
                          <Box sx={{ mt: 1.25 }}>
                            <Typography variant="caption" color="text.secondary" fontWeight={600} display="block" sx={{ mb: 0.5 }}>
                              Direct Department Members (No Team)
                            </Typography>
                            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
                              {deptUsers
                                .filter((u) => !u.teamId)
                                .map((m) => {
                                  const mgr = m.reportsToUid ? users.find((x) => x.uid === m.reportsToUid) : undefined;
                                  return (
                                    <Chip
                                      key={m.uid}
                                      size="small"
                                      avatar={
                                        <Avatar src={m.profilePicture || undefined}>
                                          {m.firstName?.[0] || <Person fontSize="small" />}
                                        </Avatar>
                                      }
                                      label={`${m.firstName} ${m.lastName}${mgr ? ` → ${mgr.firstName} ${mgr.lastName}` : ''}`}
                                      variant="outlined"
                                    />
                                  );
                                })}
                            </Box>
                          </Box>
                        )}
                      </Box>
                    </Grid>
                  );
                })}
            </Grid>
          )}
        </CardContent>
      </Card>

      <Dialog open={deptOpen} onClose={() => setDeptOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>{editingDept ? `Edit Department: ${editingDept.name}` : 'New Department'}</DialogTitle>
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
          <Button variant="contained" onClick={handleSaveDept} disabled={!deptName.trim()}>
            {editingDept ? 'Save Changes' : 'Create'}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={teamOpen} onClose={() => setTeamOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>{editingTeam ? `Edit Team: ${editingTeam.name}` : 'New Team'}</DialogTitle>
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
              .filter((d) => d.status === 'Active' || d.id === editingTeam?.departmentId)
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
          <Button variant="contained" onClick={handleSaveTeam} disabled={!teamName.trim() || !teamDeptId}>
            {editingTeam ? 'Save Changes' : 'Create'}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};
