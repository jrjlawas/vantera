import React from 'react';
import { Box, Card, CardActionArea, CardContent, Grid2 as Grid, Typography } from '@mui/material';
import {
  AccountTree,
  Category,
  Rule,
  DynamicForm,
  MonitorHeart,
  Payment,
  Notifications,
  Policy,
  Business,
  Palette,
  VpnKey,
} from '@mui/icons-material';
import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '@/stores/authStore';
import { PermissionAction } from '@/types/auth';

interface SettingCard {
  title: string;
  description: string;
  path: string;
  icon: React.ReactNode;
  module: string;
  feature: string;
  action?: PermissionAction;
}

const SETTING_CARDS: SettingCard[] = [
  {
    title: 'Work Categories',
    description: 'Configure request categories, category-specific statuses, personnel, and policies.',
    path: '/work-categories',
    icon: <Category color="primary" />,
    module: 'work_requests',
    feature: 'categories',
  },
  {
    title: 'Visual Workflow Builder',
    description: 'Design versioned operational workflows, conditional transitions, and SLAs per category.',
    path: '/workflow/designer',
    icon: <AccountTree color="primary" />,
    module: 'workflow_management',
    feature: 'workflow_designer',
  },
  {
    title: 'Category Approval Designer',
    description: 'Configure multi-level, parallel/sequential, and conditional approval workflows.',
    path: '/workflow/approvals',
    icon: <Rule color="primary" />,
    module: 'workflow_management',
    feature: 'approval_rules',
  },
  {
    title: 'Workflow Monitoring',
    description: 'Monitor ongoing workflows, SLA breaches, version migrations, and config history.',
    path: '/workflow/monitoring',
    icon: <MonitorHeart color="primary" />,
    module: 'workflow_management',
    feature: 'workflow_monitoring',
  },
  {
    title: 'Approval Rules',
    description: 'Manage automatic, hierarchy-based, and fixed approval workflows.',
    path: '/admin/approval-rules',
    icon: <Rule color="primary" />,
    module: 'workflow_management',
    feature: 'approval_rules',
  },
  {
    title: 'Dynamic Fields & Forms',
    description: 'Central field library, reference fields, calculated formulas, and lifecycle.',
    path: '/admin/dynamic-fields',
    icon: <DynamicForm color="primary" />,
    module: 'workflow_management',
    feature: 'dynamic_fields',
  },
  {
    title: 'Payment Gateways',
    description: 'Configure online payment providers and test gateway connectivity.',
    path: '/admin/payment-gateways',
    icon: <Payment color="primary" />,
    module: 'payments',
    feature: 'gateways',
  },
  {
    title: 'Notification Settings',
    description: 'Configure Email (SMTP / HTTP API) and SMS notification providers.',
    path: '/admin/notifications',
    icon: <Notifications color="primary" />,
    module: 'system_settings',
    feature: 'notifications',
  },
  {
    title: 'Communication Retention',
    description: 'Manage retention policies, legal holds, and dry-run cleanup jobs.',
    path: '/admin/retention',
    icon: <Policy color="primary" />,
    module: 'communications',
    feature: 'retention',
  },
  {
    title: 'Business Information',
    description: 'Update organization name, description, and branding logo.',
    path: '/admin/business-info',
    icon: <Business color="primary" />,
    module: 'system_settings',
    feature: 'business_info',
  },
  {
    title: 'Appearance & Themes',
    description: 'Customize global Light & Dark theme color tokens and presets.',
    path: '/admin/appearance',
    icon: <Palette color="primary" />,
    module: 'system_settings',
    feature: 'appearance',
  },
  {
    title: 'Authentication Settings',
    description: 'Enable or disable Email, Username, Magic Link, and Gmail sign-in.',
    path: '/admin/authentication',
    icon: <VpnKey color="primary" />,
    module: 'system_settings',
    feature: 'business_info',
  },
];

export const PlatformSettingsHubPage: React.FC = () => {
  const navigate = useNavigate();
  const { hasPermission } = useAuthStore();

  const visibleCards = SETTING_CARDS.filter(
    (c) =>
      hasPermission(c.module, c.feature, c.action ?? 'View') ||
      (c.feature === 'dynamic_fields' && hasPermission('workflow_management', 'configure_fields', 'View')),
  );

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
      <Box>
        <Typography variant="h5" fontWeight={700}>
          Platform Settings
        </Typography>
        <Typography variant="body2" color="text.secondary">
          Centralized configuration for workflows, dynamic fields, gateways, notifications, retention, and branding.
        </Typography>
      </Box>

      <Grid container spacing={2.5}>
        {visibleCards.map((card) => (
          <Grid key={card.path} size={{ xs: 12, sm: 6, md: 4, lg: 3 }}>
            <Card sx={{ height: '100%' }}>
              <CardActionArea onClick={() => navigate(card.path)} sx={{ height: '100%', p: 1 }}>
                <CardContent sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
                  <Box
                    sx={{
                      width: 44,
                      height: 44,
                      borderRadius: 2,
                      bgcolor: 'action.hover',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    {card.icon}
                  </Box>
                  <Typography variant="subtitle1" fontWeight={700}>
                    {card.title}
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    {card.description}
                  </Typography>
                </CardContent>
              </CardActionArea>
            </Card>
          </Grid>
        ))}
      </Grid>
    </Box>
  );
};
