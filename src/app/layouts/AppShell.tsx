import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AppBar,
  Avatar,
  Badge,
  Box,
  Breadcrumbs,
  Button,
  Divider,
  Drawer,
  IconButton,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Popover,
  Toolbar,
  Tooltip,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import {
  Dashboard as DashboardIcon,
  Assignment as WorkRequestIcon,
  Engineering as WorkOrderIcon,
  Storefront as CounterIcon,
  Approval as ApprovalIcon,
  Inventory2 as AssetIcon,
  Chat as ChatIcon,
  BarChart as ReportIcon,
  People as UsersIcon,
  Security as RolesIcon,
  AccountTree as DeptIcon,
  History as AuditIcon,
  Tune as SettingsIcon,
  Menu as MenuIcon,
  ArrowBack,
  ChevronLeft as ChevronLeftIcon,
  ChevronRight as ChevronRightIcon,
  Notifications as NotificationsIcon,
  Search as SearchIcon,
  LightMode,
  DarkMode,
  SettingsBrightness,
  Logout,
  Person,
} from '@mui/icons-material';
import { Outlet, useLocation, useNavigate, Link as RouterLink } from 'react-router-dom';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from '@/services/firebase/config';
import { useAuthStore } from '@/stores/authStore';
import { useUiStore } from '@/stores/uiStore';
import { LoadingOverlay } from '@/components/feedback/LoadingOverlay';
import { purgeExpiredWorkOrderChannels } from '@/services/operations/workOrderChannelService';
import { getTerminology } from '@/utils/terminology';
import { playChatPing } from '@/utils/sound';
import { BrandLogo } from '@/components/common/BrandLogo';
import { authService } from '@/services/authentication/authService';
import { PermissionAction } from '@/types/auth';

const DRAWER_WIDTH = 256;
const COLLAPSED_WIDTH = 72;

interface NavEntry {
  label: string;
  path: string;
  icon: React.ReactNode;
  module?: string;
  feature?: string;
  action?: PermissionAction;
}

const PRIMARY_NAV: NavEntry[] = [
  { label: 'Dashboard', path: '/', icon: <DashboardIcon fontSize="small" />, module: 'dashboard', feature: 'overview' },
  { label: 'Service Counter', path: '/service-counter', icon: <CounterIcon fontSize="small" />, module: 'service_counter', feature: 'counter' },
  { label: 'Work Requests', path: '/work-requests', icon: <WorkRequestIcon fontSize="small" />, module: 'work_requests', feature: 'requests' },
  { label: 'Work Orders', path: '/work-orders', icon: <WorkOrderIcon fontSize="small" />, module: 'work_orders', feature: 'orders' },
  { label: 'Approvals', path: '/approvals', icon: <ApprovalIcon fontSize="small" />, module: 'approval_management', feature: 'approvals' },
  { label: 'Assets', path: '/assets', icon: <AssetIcon fontSize="small" />, module: 'asset_management', feature: 'assets' },
  { label: 'Communications', path: '/communications', icon: <ChatIcon fontSize="small" />, module: 'communications', feature: 'messages' },
  { label: 'Reports', path: '/reports', icon: <ReportIcon fontSize="small" />, module: 'reports', feature: 'operational' },
];

const ADMIN_NAV: NavEntry[] = [
  { label: 'Users', path: '/admin/users', icon: <UsersIcon fontSize="small" />, module: 'user_management', feature: 'users' },
  { label: 'Roles & Permissions', path: '/admin/roles', icon: <RolesIcon fontSize="small" />, module: 'role_management', feature: 'roles' },
  { label: 'Departments & Teams', path: '/admin/departments', icon: <DeptIcon fontSize="small" />, module: 'department_management', feature: 'departments' },
  { label: 'Audit Logs', path: '/admin/audit-logs', icon: <AuditIcon fontSize="small" />, module: 'audit_logs', feature: 'logs' },
  { label: 'Platform Settings', path: '/admin/settings', icon: <SettingsIcon fontSize="small" /> },
];

export const AppShell: React.FC = () => {
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('md'));
  const location = useLocation();
  const navigate = useNavigate();
  const { profile, role, hasPermission } = useAuthStore();
  const {
    businessProfile,
    sidebarCollapsed,
    mobileDrawerOpen,
    themeModeOverride,
    toggleSidebar,
    setMobileDrawerOpen,
    setThemeModeOverride,
    pendingRequestsCount,
    loadingMessage,
  } = useUiStore();
  const { assetPlural } = getTerminology(businessProfile);

  const [userMenuAnchor, setUserMenuAnchor] = useState<null | HTMLElement>(null);
  const [notifAnchor, setNotifAnchor] = useState<null | HTMLElement>(null);
  const [themeAnchor, setThemeAnchor] = useState<null | HTMLElement>(null);
  const [notifications, setNotifications] = useState<
    { id: string; type: string; title: string; body: string; targetPath?: string; isRead: boolean }[]
  >([]);
  const [pendingApprovals, setPendingApprovals] = useState<
    { id: string; workRequestId: string; requestNumber?: string; requestTitle?: string }[]
  >([]);

  const notifInitializedRef = useRef(false);
  const navigatingBackRef = useRef(false);
  const currentRoute = `${location.pathname}${location.search}`;
  const [navHistory, setNavHistory] = useState<string[]>([currentRoute]);

  useEffect(() => {
    if (navigatingBackRef.current) {
      navigatingBackRef.current = false;
      return;
    }
    setNavHistory((prev) => {
      if (prev[prev.length - 1] === currentRoute) return prev;
      return [...prev.slice(-24), currentRoute];
    });
  }, [currentRoute]);

  const canGoBack = navHistory.length > 1 || location.pathname !== '/';

  const handleGoBack = () => {
    if (navHistory.length > 1) {
      const target = navHistory[navHistory.length - 2];
      navigatingBackRef.current = true;
      setNavHistory((prev) => prev.slice(0, -1));
      navigate(target);
      return;
    }
    if (location.pathname !== '/') {
      navigate('/');
    }
  };

  // Subscribe to real-time in-app notifications (Communications & Approval assignments)
  useEffect(() => {
    if (!profile?.uid) return;
    void purgeExpiredWorkOrderChannels();
    notifInitializedRef.current = false;
    const q = query(
      collection(db, 'inAppNotifications'),
      where('recipientUid', '==', profile.uid),
      limit(50),
    );
    const getMs = (ts: unknown): number => {
      if (ts && typeof ts === 'object' && 'toMillis' in ts && typeof (ts as { toMillis: () => number }).toMillis === 'function') {
        return (ts as { toMillis: () => number }).toMillis();
      }
      return 0;
    };
    const unsub = onSnapshot(
      q,
      (snap) => {
        if (notifInitializedRef.current) {
          const hasNewChat = snap.docChanges().some((c) => {
            if (c.type !== 'added') return false;
            const d = c.doc.data();
            return d.type === 'communication' && d.isRead === false;
          });
          if (hasNewChat) {
            playChatPing();
          }
        }
        notifInitializedRef.current = true;
        const list = snap.docs
          .map((d) => ({
            id: d.id,
            ...(d.data() as {
              type: string;
              title: string;
              body: string;
              targetPath?: string;
              isRead: boolean;
              createdAt?: unknown;
            }),
          }))
          .sort((a, b) => getMs(b.createdAt) - getMs(a.createdAt))
          .slice(0, 25);
        setNotifications(list);
      },
      () => {},
    );
    return () => unsub();
  }, [profile?.uid]);

  // Subscribe to pending approvals assigned directly to the current user
  useEffect(() => {
    if (!profile?.uid) return;
    const q = query(
      collection(db, 'approvalInstances'),
      where('status', '==', 'Pending'),
      where('approverUids', 'array-contains', profile.uid),
      limit(15),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        setPendingApprovals(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as { workRequestId: string; requestNumber?: string; requestTitle?: string }),
          })),
        );
      },
      () => {},
    );
    return () => unsub();
  }, [profile?.uid]);

  const unreadCommCount = notifications.filter((n) => !n.isRead && n.type === 'communication').length;
  const unreadCount = notifications.filter((n) => !n.isRead).length + pendingApprovals.length;

  const markAllNotificationsRead = async () => {
    const unread = notifications.filter((n) => !n.isRead);
    if (unread.length === 0) return;
    const batch = writeBatch(db);
    unread.forEach((n) => batch.update(doc(db, 'inAppNotifications', n.id), { isRead: true }));
    await batch.commit();
  };

  const visiblePrimary = useMemo(
    () =>
      PRIMARY_NAV.filter(
        (item) => !item.module || !item.feature || hasPermission(item.module, item.feature, item.action ?? 'View'),
      ).map((item) => (item.path === '/assets' ? { ...item, label: assetPlural } : item)),
    [hasPermission, assetPlural],
  );

  const visibleAdmin = useMemo(
    () =>
      ADMIN_NAV.filter((item) => {
        if (item.path === '/admin/settings') {
          return (
            hasPermission('system_settings', 'business_info', 'View') ||
            hasPermission('system_settings', 'appearance', 'View') ||
            hasPermission('system_settings', 'notifications', 'View') ||
            hasPermission('workflow_management', 'approval_rules', 'View') ||
            hasPermission('workflow_management', 'dynamic_fields', 'View') ||
            hasPermission('workflow_management', 'configure_fields', 'View') ||
            hasPermission('payments', 'gateways', 'View') ||
            hasPermission('communications', 'retention', 'View')
          );
        }
        return !item.module || !item.feature || hasPermission(item.module, item.feature, item.action ?? 'View');
      }),
    [hasPermission],
  );

  const pathSegments = location.pathname.split('/').filter(Boolean);
  const pageTitle = useMemo(() => {
    if (pathSegments.length === 0) return 'Executive Dashboard';
    const last = pathSegments[pathSegments.length - 1];
    return last
      .split('-')
      .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
      .join(' ');
  }, [pathSegments]);

  const drawerWidth = sidebarCollapsed && !isMobile ? COLLAPSED_WIDTH : DRAWER_WIDTH;

  const renderNavItem = (item: NavEntry) => {
    const active =
      item.path === '/' ? location.pathname === '/' : location.pathname.startsWith(item.path);
    const commBadge = item.path === '/communications' ? unreadCommCount : 0;
    return (
      <Tooltip key={item.path} title={sidebarCollapsed && !isMobile ? item.label : ''} placement="right">
        <ListItemButton
          selected={active}
          onClick={() => {
            navigate(item.path);
            if (isMobile) setMobileDrawerOpen(false);
          }}
          sx={{
            borderRadius: 1.5,
            mb: 0.4,
            py: 0.85,
            color: active ? '#FFFFFF' : '#CBD5E1',
            bgcolor: active ? 'rgba(197, 160, 89, 0.18) !important' : 'transparent',
            borderLeft: active ? '3px solid #C5A059' : '3px solid transparent',
            '&:hover': { bgcolor: 'rgba(255,255,255,0.06)', color: '#FFFFFF' },
          }}
        >
          <ListItemIcon sx={{ color: active ? '#C5A059' : '#94A3B8', minWidth: 36 }}>
            {sidebarCollapsed && !isMobile && commBadge > 0 ? (
              <Badge badgeContent={commBadge} color="error" max={99}>
                {item.icon}
              </Badge>
            ) : (
              item.icon
            )}
          </ListItemIcon>
          {(!sidebarCollapsed || isMobile) && (
            <>
              <ListItemText
                primary={item.label}
                primaryTypographyProps={{ fontSize: '0.84rem', fontWeight: active ? 600 : 500 }}
              />
              {commBadge > 0 && (
                <Box
                  component="span"
                  sx={{
                    minWidth: 20,
                    height: 20,
                    px: 0.75,
                    borderRadius: '10px',
                    bgcolor: 'error.main',
                    color: '#FFFFFF',
                    fontSize: '0.72rem',
                    fontWeight: 700,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    lineHeight: 1,
                  }}
                >
                  {commBadge > 99 ? '99+' : commBadge}
                </Box>
              )}
            </>
          )}
        </ListItemButton>
      </Tooltip>
    );
  };

  const sidebarContent = (
    <Box
      sx={{
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        bgcolor: theme.palette.vantera.sidebar,
        color: '#E2E8F0',
      }}
    >
      <Box
        sx={{
          height: 64,
          display: 'flex',
          alignItems: 'center',
          justifyContent: sidebarCollapsed && !isMobile ? 'center' : 'space-between',
          px: 2,
          borderBottom: '1px solid rgba(255,255,255,0.08)',
        }}
      >
        <BrandLogo compact={sidebarCollapsed && !isMobile} lightText />
        {!isMobile && !sidebarCollapsed && (
          <IconButton size="small" onClick={toggleSidebar} sx={{ color: '#94A3B8' }}>
            <ChevronLeftIcon fontSize="small" />
          </IconButton>
        )}
      </Box>

      {!isMobile && sidebarCollapsed && (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 0.5 }}>
          <IconButton size="small" onClick={toggleSidebar} sx={{ color: '#94A3B8' }}>
            <ChevronRightIcon fontSize="small" />
          </IconButton>
        </Box>
      )}

      <Box sx={{ flex: 1, overflowY: 'auto', px: 1.25, py: 1.5 }}>
        {(!sidebarCollapsed || isMobile) && (
          <Typography
            variant="caption"
            sx={{ px: 1.5, pb: 0.75, display: 'block', color: '#64748B', fontWeight: 700, letterSpacing: '0.08em' }}
          >
            OPERATIONS
          </Typography>
        )}
        <List disablePadding>{visiblePrimary.map(renderNavItem)}</List>

        {visibleAdmin.length > 0 && (
          <>
            <Divider sx={{ my: 1.5, borderColor: 'rgba(255,255,255,0.08)' }} />
            {(!sidebarCollapsed || isMobile) && (
              <Typography
                variant="caption"
                sx={{ px: 1.5, pb: 0.75, display: 'block', color: '#64748B', fontWeight: 700, letterSpacing: '0.08em' }}
              >
                ADMINISTRATION
              </Typography>
            )}
            <List disablePadding>{visibleAdmin.map(renderNavItem)}</List>
          </>
        )}
      </Box>

      {(!sidebarCollapsed || isMobile) && (
        <Box sx={{ p: 2, borderTop: '1px solid rgba(255,255,255,0.08)' }}>
          <Typography variant="caption" sx={{ color: '#64748B', display: 'block' }}>
            VANTERA Enterprise v1.0
          </Typography>
          <Typography variant="caption" sx={{ color: '#94A3B8', fontSize: '0.7rem' }}>
            Role: {role?.name ?? 'Provisioned User'}
          </Typography>
        </Box>
      )}
    </Box>
  );

  return (
    <Box sx={{ display: 'flex', minHeight: '100vh', bgcolor: 'background.default' }}>
      <Box component="nav" sx={{ width: { md: drawerWidth }, flexShrink: { md: 0 } }}>
        {isMobile ? (
          <Drawer
            variant="temporary"
            open={mobileDrawerOpen}
            onClose={() => setMobileDrawerOpen(false)}
            ModalProps={{ keepMounted: true }}
            sx={{ '& .MuiDrawer-paper': { width: DRAWER_WIDTH, border: 'none' } }}
          >
            {sidebarContent}
          </Drawer>
        ) : (
          <Drawer
            variant="permanent"
            open
            sx={{
              '& .MuiDrawer-paper': {
                width: drawerWidth,
                boxSizing: 'border-box',
                borderRight: 'none',
                transition: 'width 0.2s ease',
              },
            }}
          >
            {sidebarContent}
          </Drawer>
        )}
      </Box>

      <Box sx={{ flexGrow: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
        <AppBar
          position="sticky"
          elevation={0}
          sx={{
            bgcolor: 'background.paper',
            color: 'text.primary',
            borderBottom: `1px solid ${theme.palette.divider}`,
          }}
        >
          <Toolbar sx={{ gap: 1.5, minHeight: 64 }}>
            {isMobile && (
              <IconButton edge="start" onClick={() => setMobileDrawerOpen(true)}>
                <MenuIcon />
              </IconButton>
            )}

            <Tooltip title={canGoBack ? 'Go back to previous page' : 'No previous page'}>
              <span>
                {isMobile ? (
                  <IconButton
                    size="small"
                    onClick={handleGoBack}
                    disabled={!canGoBack}
                    aria-label="Go back"
                  >
                    <ArrowBack fontSize="small" />
                  </IconButton>
                ) : (
                  <Button
                    size="small"
                    variant="outlined"
                    startIcon={<ArrowBack fontSize="small" />}
                    onClick={handleGoBack}
                    disabled={!canGoBack}
                    sx={{ flexShrink: 0, px: 1.5, minHeight: 32 }}
                  >
                    Back
                  </Button>
                )}
              </span>
            </Tooltip>

            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography variant="h6" noWrap sx={{ fontSize: '1.05rem', fontWeight: 700 }}>
                {pageTitle}
              </Typography>
              <Breadcrumbs aria-label="breadcrumb" sx={{ fontSize: '0.75rem', display: { xs: 'none', sm: 'block' } }}>
                <RouterLink to="/" style={{ color: 'inherit', textDecoration: 'none' }}>
                  Home
                </RouterLink>
                {pathSegments.map((seg, idx) => (
                  <Typography key={idx} variant="caption" color="text.secondary" sx={{ textTransform: 'capitalize' }}>
                    {seg.replace(/-/g, ' ')}
                  </Typography>
                ))}
              </Breadcrumbs>
            </Box>

            <Tooltip title="Quick Search">
              <IconButton size="small" onClick={() => navigate('/work-requests')}>
                <SearchIcon fontSize="small" />
              </IconButton>
            </Tooltip>

            <Tooltip title="Theme Mode">
              <IconButton size="small" onClick={(e) => setThemeAnchor(e.currentTarget)}>
                {themeModeOverride === 'dark' ? (
                  <DarkMode fontSize="small" />
                ) : themeModeOverride === 'light' ? (
                  <LightMode fontSize="small" />
                ) : (
                  <SettingsBrightness fontSize="small" />
                )}
              </IconButton>
            </Tooltip>

            <Tooltip title="Notifications">
              <IconButton size="small" onClick={(e) => setNotifAnchor(e.currentTarget)}>
                <Badge badgeContent={unreadCount} color="error">
                  <NotificationsIcon fontSize="small" />
                </Badge>
              </IconButton>
            </Tooltip>

            <IconButton size="small" onClick={(e) => setUserMenuAnchor(e.currentTarget)} sx={{ ml: 0.5 }}>
              <Avatar
                src={profile?.profilePicture || undefined}
                sx={{
                  width: 38,
                  height: 38,
                  bgcolor: 'primary.main',
                  fontSize: '0.88rem',
                  fontWeight: 700,
                }}
              >
                {profile?.firstName?.[0]}
                {profile?.lastName?.[0]}
              </Avatar>
            </IconButton>
          </Toolbar>
        </AppBar>

        <Menu anchorEl={themeAnchor} open={Boolean(themeAnchor)} onClose={() => setThemeAnchor(null)}>
          <MenuItem onClick={() => { setThemeModeOverride('light'); setThemeAnchor(null); }}>Light Mode</MenuItem>
          <MenuItem onClick={() => { setThemeModeOverride('dark'); setThemeAnchor(null); }}>Dark Mode</MenuItem>
          <MenuItem onClick={() => { setThemeModeOverride('system'); setThemeAnchor(null); }}>System Default</MenuItem>
        </Menu>

        <Popover
          open={Boolean(notifAnchor)}
          anchorEl={notifAnchor}
          onClose={() => setNotifAnchor(null)}
          anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        >
          <Box sx={{ p: 2, width: { xs: 'calc(100vw - 24px)', sm: 350 }, maxWidth: 360, maxHeight: 440, overflowY: 'auto' }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <Typography variant="subtitle2" fontWeight={700}>
                Notification Center ({unreadCount})
              </Typography>
              {notifications.some((n) => !n.isRead) && (
                <Typography
                  variant="caption"
                  color="primary"
                  sx={{ cursor: 'pointer', fontWeight: 600 }}
                  onClick={markAllNotificationsRead}
                >
                  Mark all read
                </Typography>
              )}
            </Box>
            <Divider sx={{ my: 1 }} />

            {pendingApprovals.length > 0 && (
              <Box sx={{ mb: 1.5 }}>
                <Typography variant="caption" fontWeight={700} color="warning.main" sx={{ display: 'block', mb: 0.5 }}>
                  PENDING APPROVALS ASSIGNED TO YOU ({pendingApprovals.length})
                </Typography>
                <List dense disablePadding>
                  {pendingApprovals.map((ap) => (
                    <ListItemButton
                      key={ap.id}
                      sx={{ borderRadius: 1, mb: 0.5, bgcolor: 'action.hover' }}
                      onClick={() => {
                        setNotifAnchor(null);
                        navigate(`/work-requests/${ap.workRequestId}`);
                      }}
                    >
                      <ListItemText
                        primary={ap.requestNumber || `Approval ${ap.workRequestId}`}
                        secondary={ap.requestTitle || 'Action required: Review & Approve'}
                        primaryTypographyProps={{ fontWeight: 700, fontSize: '0.82rem' }}
                        secondaryTypographyProps={{ fontSize: '0.75rem', noWrap: true }}
                      />
                    </ListItemButton>
                  ))}
                </List>
              </Box>
            )}

            {notifications.length > 0 ? (
              <List dense disablePadding>
                {notifications.map((n) => (
                  <ListItemButton
                    key={n.id}
                    sx={{
                      borderRadius: 1,
                      mb: 0.5,
                      bgcolor: n.isRead ? 'transparent' : 'action.selected',
                    }}
                    onClick={async () => {
                      if (!n.isRead) {
                        await updateDoc(doc(db, 'inAppNotifications', n.id), { isRead: true }).catch(() => {});
                      }
                      setNotifAnchor(null);
                      if (n.targetPath) navigate(n.targetPath);
                    }}
                  >
                    <ListItemText
                      primary={n.title}
                      secondary={n.body}
                      primaryTypographyProps={{ fontWeight: n.isRead ? 500 : 700, fontSize: '0.82rem' }}
                      secondaryTypographyProps={{ fontSize: '0.75rem', noWrap: true }}
                    />
                  </ListItemButton>
                ))}
              </List>
            ) : (
              pendingApprovals.length === 0 && (
                <Typography variant="body2" color="text.secondary">
                  You are all caught up. Communications and assigned approvals appear here.
                </Typography>
              )
            )}
          </Box>
        </Popover>

        <Menu anchorEl={userMenuAnchor} open={Boolean(userMenuAnchor)} onClose={() => setUserMenuAnchor(null)}>
          <Box sx={{ px: 2, py: 1.25, display: 'flex', alignItems: 'center', gap: 1.5 }}>
            <Avatar
              src={profile?.profilePicture || undefined}
              sx={{ width: 44, height: 44, bgcolor: 'primary.main', fontWeight: 700 }}
            >
              {profile?.firstName?.[0]}
              {profile?.lastName?.[0]}
            </Avatar>
            <Box>
              <Typography variant="subtitle2" fontWeight={700}>
                {profile?.firstName} {profile?.lastName}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {profile?.email}
              </Typography>
            </Box>
          </Box>
          <Divider />
          <MenuItem onClick={() => { setUserMenuAnchor(null); navigate('/profile'); }}>
            <ListItemIcon><Person fontSize="small" /></ListItemIcon>
            My Profile
          </MenuItem>
          <MenuItem onClick={() => { setUserMenuAnchor(null); authService.logout(); }}>
            <ListItemIcon><Logout fontSize="small" /></ListItemIcon>
            Sign Out
          </MenuItem>
        </Menu>

        <Box component="main" sx={{ flex: 1, minWidth: 0, p: { xs: 1.5, sm: 2, md: 3 }, maxWidth: 1600, width: '100%', mx: 'auto' }}>
          <Outlet />
        </Box>
      </Box>
      <LoadingOverlay open={pendingRequestsCount > 0} message={loadingMessage} />
    </Box>
  );
};
