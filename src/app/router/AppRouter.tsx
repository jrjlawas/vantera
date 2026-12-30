import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from '@/app/layouts/AppShell';
import { ProtectedRoute } from '@/components/common/ProtectedRoute';
import { LoginPage } from '@/modules/auth/LoginPage';
import { InitialSetupPage } from '@/modules/auth/InitialSetupPage';
import { MagicLinkCallbackPage } from '@/modules/auth/MagicLinkCallbackPage';
import { PublicTrackingPage } from '@/modules/service-counter/PublicTrackingPage';
import { DashboardPage } from '@/modules/dashboard/DashboardPage';
import { WorkRequestsPage } from '@/modules/work-requests/WorkRequestsPage';
import { WorkRequestDetailPage } from '@/modules/work-requests/WorkRequestDetailPage';
import { WorkCategoriesPage } from '@/modules/work-requests/WorkCategoriesPage';
import { WorkOrdersPage } from '@/modules/work-orders/WorkOrdersPage';
import { WorkOrderDetailPage } from '@/modules/work-orders/WorkOrderDetailPage';
import { ServiceCounterPage } from '@/modules/service-counter/ServiceCounterPage';
import { ApprovalsPage } from '@/modules/approvals/ApprovalsPage';
import { ApprovalRulesPage } from '@/modules/approvals/ApprovalRulesPage';
import { WorkflowDesignerPage } from '@/modules/approvals/WorkflowDesignerPage';
import { CategoryApprovalDesignerPage } from '@/modules/approvals/CategoryApprovalDesignerPage';
import { WorkflowMonitoringPage } from '@/modules/approvals/WorkflowMonitoringPage';
import { AssetsPage } from '@/modules/assets/AssetsPage';
import { CommunicationsPage } from '@/modules/communications/CommunicationsPage';
import { RetentionGovernancePage } from '@/modules/communications/RetentionGovernancePage';
import { ReportsPage } from '@/modules/reports/ReportsPage';
import { UsersPage } from '@/modules/administration/UsersPage';
import { RolesPermissionsPage } from '@/modules/administration/RolesPermissionsPage';
import { DepartmentsTeamsPage } from '@/modules/administration/DepartmentsTeamsPage';
import { AuditLogsPage } from '@/modules/administration/AuditLogsPage';
import { ProfilePage } from '@/modules/administration/ProfilePage';
import { DynamicFieldsAdminPage } from '@/modules/dynamic-fields/DynamicFieldsAdminPage';
import { PaymentGatewaysPage } from '@/modules/payments/PaymentGatewaysPage';
import { NotificationSettingsPage } from '@/modules/settings/NotificationSettingsPage';
import { BusinessInfoPage } from '@/modules/settings/BusinessInfoPage';
import { AppearanceThemesPage } from '@/modules/settings/AppearanceThemesPage';
import { AuthSettingsPage } from '@/modules/settings/AuthSettingsPage';
import { PlatformSettingsHubPage } from '@/modules/settings/PlatformSettingsHubPage';

export const AppRouter: React.FC = () => {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/setup" element={<InitialSetupPage />} />
        <Route path="/auth/magic-callback" element={<MagicLinkCallbackPage />} />
        <Route path="/track/:token" element={<PublicTrackingPage />} />

        <Route
          path="/"
          element={
            <ProtectedRoute>
              <AppShell />
            </ProtectedRoute>
          }
        >
          <Route index element={<DashboardPage />} />
          <Route path="profile" element={<ProfilePage />} />

          <Route
            path="work-requests"
            element={
              <ProtectedRoute module="work_requests" feature="requests">
                <WorkRequestsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="work-requests/:id"
            element={
              <ProtectedRoute module="work_requests" feature="requests">
                <WorkRequestDetailPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="work-categories"
            element={
              <ProtectedRoute module="work_requests" feature="categories">
                <WorkCategoriesPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="work-orders"
            element={
              <ProtectedRoute module="work_orders" feature="orders">
                <WorkOrdersPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="work-orders/:id"
            element={
              <ProtectedRoute module="work_orders" feature="orders">
                <WorkOrderDetailPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="service-counter"
            element={
              <ProtectedRoute module="service_counter" feature="counter">
                <ServiceCounterPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="approvals"
            element={
              <ProtectedRoute module="approval_management" feature="approvals">
                <ApprovalsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="assets"
            element={
              <ProtectedRoute module="asset_management" feature="assets">
                <AssetsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="communications"
            element={
              <ProtectedRoute module="communications" feature="messages">
                <CommunicationsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="reports"
            element={
              <ProtectedRoute module="reports" feature="operational">
                <ReportsPage />
              </ProtectedRoute>
            }
          />

          <Route
            path="admin/users"
            element={
              <ProtectedRoute module="user_management" feature="users">
                <UsersPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="admin/roles"
            element={
              <ProtectedRoute module="role_management" feature="roles">
                <RolesPermissionsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="admin/departments"
            element={
              <ProtectedRoute module="department_management" feature="departments">
                <DepartmentsTeamsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="admin/approval-rules"
            element={
              <ProtectedRoute module="workflow_management" feature="approval_rules">
                <ApprovalRulesPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="workflow/designer"
            element={
              <ProtectedRoute module="workflow_management" feature="workflow_designer">
                <WorkflowDesignerPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="workflow/approvals"
            element={
              <ProtectedRoute module="workflow_management" feature="approval_rules">
                <CategoryApprovalDesignerPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="workflow/monitoring"
            element={
              <ProtectedRoute module="workflow_management" feature="workflow_monitoring">
                <WorkflowMonitoringPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="admin/dynamic-fields"
            element={
              <ProtectedRoute
                anyOf={[
                  { module: 'workflow_management', feature: 'dynamic_fields', action: 'View' },
                  { module: 'workflow_management', feature: 'configure_fields', action: 'View' },
                ]}
              >
                <DynamicFieldsAdminPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="admin/payment-gateways"
            element={
              <ProtectedRoute module="payments" feature="gateways">
                <PaymentGatewaysPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="admin/notifications"
            element={
              <ProtectedRoute module="system_settings" feature="notifications">
                <NotificationSettingsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="admin/retention"
            element={
              <ProtectedRoute module="communications" feature="retention">
                <RetentionGovernancePage />
              </ProtectedRoute>
            }
          />
          <Route
            path="admin/business-info"
            element={
              <ProtectedRoute module="system_settings" feature="business_info">
                <BusinessInfoPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="admin/appearance"
            element={
              <ProtectedRoute module="system_settings" feature="appearance">
                <AppearanceThemesPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="admin/authentication"
            element={
              <ProtectedRoute module="system_settings" feature="business_info">
                <AuthSettingsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="admin/audit-logs"
            element={
              <ProtectedRoute module="audit_logs" feature="logs">
                <AuditLogsPage />
              </ProtectedRoute>
            }
          />
          <Route path="admin/settings" element={<PlatformSettingsHubPage />} />

          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
};
