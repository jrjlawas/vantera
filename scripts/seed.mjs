import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { initializeApp, cert, applicationDefault } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';

const isLive = process.argv.includes('--live');

// Load projectId from .env if present
let envProjectId = process.env.VITE_FIREBASE_PROJECT_ID;
if (!envProjectId && existsSync('.env')) {
  const envText = readFileSync('.env', 'utf8');
  const match = envText.match(/VITE_FIREBASE_PROJECT_ID=["']?([^"'\r\n]+)["']?/);
  if (match) envProjectId = match[1];
}
const projectId = envProjectId || 'vantera-enterprise';

if (!isLive) {
  process.env.FIREBASE_AUTH_EMULATOR_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';
  process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
  initializeApp({ projectId });
} else {
  const keyPath = resolve(process.env.GOOGLE_APPLICATION_CREDENTIALS || 'serviceAccountKey.json');
  if (existsSync(keyPath)) {
    const serviceAccount = JSON.parse(readFileSync(keyPath, 'utf8'));
    initializeApp({ credential: cert(serviceAccount), projectId: serviceAccount.project_id || projectId });
  } else {
    initializeApp({ credential: applicationDefault(), projectId });
  }
}

const auth = getAuth();
const db = getFirestore();

const ALL_PERMISSIONS = {
  'dashboard.overview.View': 'All Records',
  'dashboard.overview.Export': 'All Records',
  'dashboard.analytics.View': 'All Records',
  'user_management.users.View': 'All Records',
  'user_management.users.Create': 'All Records',
  'user_management.users.Edit': 'All Records',
  'user_management.users.Delete': 'All Records',
  'user_management.users.Manage': 'All Records',
  'user_management.users.Export': 'All Records',
  'role_management.roles.View': 'All Records',
  'role_management.roles.Create': 'All Records',
  'role_management.roles.Edit': 'All Records',
  'role_management.roles.Manage': 'All Records',
  'permission_management.matrix.View': 'All Records',
  'permission_management.matrix.Edit': 'All Records',
  'permission_management.matrix.Manage': 'All Records',
  'department_management.departments.View': 'All Records',
  'department_management.departments.Manage': 'All Records',
  'team_management.teams.View': 'All Records',
  'team_management.teams.Manage': 'All Records',
  'work_requests.requests.View': 'All Records',
  'work_requests.requests.Create': 'All Records',
  'work_requests.requests.Edit': 'All Records',
  'work_requests.requests.Approve': 'All Records',
  'work_requests.requests.Reject': 'All Records',
  'work_requests.categories.View': 'All Records',
  'work_requests.categories.Manage': 'All Records',
  'work_orders.orders.View': 'All Records',
  'work_orders.orders.Create': 'All Records',
  'work_orders.orders.Edit': 'All Records',
  'work_orders.orders.Manage': 'All Records',
  'workflow_management.approval_rules.View': 'All Records',
  'workflow_management.approval_rules.Manage': 'All Records',
  'workflow_management.dynamic_fields.View': 'All Records',
  'workflow_management.dynamic_fields.Manage': 'All Records',
  'asset_management.assets.View': 'All Records',
  'asset_management.assets.Create': 'All Records',
  'asset_management.assets.Manage': 'All Records',
  'service_counter.counter.View': 'All Records',
  'service_counter.counter.Create': 'All Records',
  'service_counter.counter.Print': 'All Records',
  'payments.transactions.View': 'All Records',
  'payments.gateways.View': 'All Records',
  'payments.gateways.Manage': 'All Records',
  'communications.messages.View': 'All Records',
  'communications.messages.Create': 'All Records',
  'communications.channels.View': 'All Records',
  'communications.channels.Manage': 'All Records',
  'communications.retention.View': 'All Records',
  'communications.retention.Manage': 'All Records',
  'reports.operational.View': 'All Records',
  'reports.operational.Export': 'All Records',
  'system_settings.business_info.View': 'All Records',
  'system_settings.business_info.Manage': 'All Records',
  'system_settings.appearance.View': 'All Records',
  'system_settings.appearance.Manage': 'All Records',
  'system_settings.notifications.View': 'All Records',
  'system_settings.notifications.Manage': 'All Records',
  'audit_logs.logs.View': 'All Records',
  'audit_logs.logs.Export': 'All Records',
};

async function seed() {
  console.log('Seeding VANTERA single-organization baseline...');

  // 1. Roles
  const roles = [
    { id: 'super_admin', name: 'Platform Super Administrator', isSystemProtected: true, permissions: ALL_PERMISSIONS },
    { id: 'admin', name: 'Administrator', isSystemProtected: false, permissions: ALL_PERMISSIONS },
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
    await db.collection('roles').doc(r.id).set({
      ...r,
      description: `${r.name} role`,
      isActive: true,
      isArchived: false,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
      createdBy: 'seed',
    });
  }

  // 2. Super Admin Auth + User + Username
  const adminEmail = 'admin@vantera.local';
  const adminPassword = 'VanteraAdmin!2026';
  let adminUser;
  try {
    adminUser = await auth.getUserByEmail(adminEmail);
  } catch {
    adminUser = await auth.createUser({
      email: adminEmail,
      password: adminPassword,
      displayName: 'VANTERA SuperAdmin',
      emailVerified: true,
    });
  }

  await db.collection('users').doc(adminUser.uid).set({
    uid: adminUser.uid,
    firstName: 'System',
    lastName: 'Administrator',
    username: 'superadmin',
    email: adminEmail,
    roleId: 'super_admin',
    status: 'Active',
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
    createdBy: 'seed',
  });

  await db.collection('usernames').doc('superadmin').set({
    uid: adminUser.uid,
    email: adminEmail,
    createdAt: FieldValue.serverTimestamp(),
  });

  // 3. Initial Departments & Categories
  await db.collection('departments').doc('ops').set({
    id: 'ops',
    name: 'Operations & Facilities',
    description: 'Core organizational operations',
    status: 'Active',
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  await db.collection('workRequestCategories').doc('it_support').set({
    id: 'it_support',
    name: 'IT Support',
    description: 'Hardware, software, and network assistance',
    defaultDepartmentId: 'ops',
    workOrderPolicy: 'Manual',
    isActive: true,
    subcategories: [],
  });

  await db.collection('workRequestCategories').doc('facilities').set({
    id: 'facilities',
    name: 'Facilities Maintenance',
    description: 'Building maintenance, electrical, and HVAC',
    defaultDepartmentId: 'ops',
    workOrderPolicy: 'AutomaticAfterApproval',
    isActive: true,
    subcategories: [],
  });

  console.log('Seed complete! Login with superadmin / admin@vantera.local and password:', adminPassword);
}

seed().catch((err) => {
  console.error(err);
  process.exit(1);
});
