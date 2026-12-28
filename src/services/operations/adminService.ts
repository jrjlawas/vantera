import { deleteApp, getApps, initializeApp } from 'firebase/app';
import { createUserWithEmailAndPassword, getAuth, signOut } from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import { db, firebaseConfig } from '@/services/firebase/config';
import { AppearanceSettings, BusinessProfile } from '@/types/common';
import { UserProfile, UserStatus } from '@/types/auth';
import { recordAuditLog } from './auditService';

async function hasCircularReporting(uid: string, proposedManagerUid?: string): Promise<boolean> {
  if (!proposedManagerUid) return false;
  if (proposedManagerUid === uid) return true;

  const visited = new Set<string>([uid]);
  let current: string | undefined = proposedManagerUid;
  let depth = 0;

  while (current && depth < 25) {
    if (visited.has(current)) return true;
    visited.add(current);
    const snap = await getDoc(doc(db, 'users', current));
    if (!snap.exists()) break;
    current = snap.data()?.reportsToUid as string | undefined;
    depth++;
  }
  return false;
}

export interface ProvisionUserInput {
  firstName: string;
  middleName?: string;
  lastName: string;
  username: string;
  email: string;
  contactNumber?: string;
  departmentId?: string;
  teamId?: string;
  roleId: string;
  reportsToUid?: string;
  managementLevel?: string;
  initialPassword?: string;
  status: 'Pending' | 'Active';
}

export async function provisionUser(input: ProvisionUserInput, actor: UserProfile): Promise<{ uid: string }> {
  const normalizedUsername = input.username.trim().toLowerCase();
  const normalizedEmail = input.email.trim().toLowerCase();

  const usernameRef = doc(db, 'usernames', normalizedUsername);
  const existingUsername = await getDoc(usernameRef);
  if (existingUsername.exists()) {
    throw new Error('Username is already taken.');
  }

  // Use an isolated secondary Firebase App so creating the Auth user does not sign out the active admin
  const secondaryAppName = `Provisioner_${Date.now()}`;
  const secondaryApp =
    getApps().find((a) => a.name === secondaryAppName) ?? initializeApp(firebaseConfig, secondaryAppName);
  const secondaryAuth = getAuth(secondaryApp);

  let newUid = '';
  try {
    const tempPassword = input.initialPassword || crypto.randomUUID() + 'A1!';
    const cred = await createUserWithEmailAndPassword(secondaryAuth, normalizedEmail, tempPassword);
    newUid = cred.user.uid;
    await signOut(secondaryAuth);
  } finally {
    await deleteApp(secondaryApp);
  }

  const profileData = {
    uid: newUid,
    firstName: input.firstName.trim(),
    middleName: input.middleName?.trim() ?? '',
    lastName: input.lastName.trim(),
    username: normalizedUsername,
    email: normalizedEmail,
    contactNumber: input.contactNumber?.trim() ?? '',
    departmentId: input.departmentId ?? '',
    teamId: input.teamId ?? '',
    roleId: input.roleId,
    reportsToUid: input.reportsToUid ?? '',
    managementLevel: input.managementLevel ?? '',
    status: input.status,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdBy: actor.uid,
  };

  const batch = writeBatch(db);
  batch.set(doc(db, 'users', newUid), profileData);
  batch.set(usernameRef, { uid: newUid, email: normalizedEmail, createdAt: serverTimestamp() });
  await batch.commit();

  await recordAuditLog({
    actorUid: actor.uid,
    actorName: `${actor.firstName} ${actor.lastName}`,
    action: 'CREATE',
    module: 'User Management',
    feature: 'Users',
    targetRecordId: newUid,
    targetDisplayName: `${input.firstName} ${input.lastName} (${normalizedEmail})`,
    description: `Provisioned user ${normalizedUsername} with role ${input.roleId}`,
  });

  return { uid: newUid };
}

export async function updateUser(
  uid: string,
  updates: {
    firstName?: string;
    lastName?: string;
    contactNumber?: string;
    profilePicture?: string;
    departmentId?: string;
    teamId?: string;
    roleId?: string;
    reportsToUid?: string;
    status?: UserStatus;
  },
  actor: UserProfile,
): Promise<void> {
  if (updates.profilePicture) {
    if (!/^data:image\/(png|jpeg|webp);base64,/.test(updates.profilePicture)) {
      throw new Error('Profile picture must be a valid PNG, JPEG, or WebP Base64 data URL.');
    }
    if (updates.profilePicture.length > 420_000) {
      throw new Error('Profile picture size exceeds maximum allowed 300 KB.');
    }
  }
  if (updates.reportsToUid !== undefined) {
    const circular = await hasCircularReporting(uid, updates.reportsToUid);
    if (circular) {
      throw new Error('Circular reporting relationship detected.');
    }
  }

  const ref = doc(db, 'users', uid);
  const prevSnap = await getDoc(ref);
  if (!prevSnap.exists()) throw new Error('User not found.');
  const prev = prevSnap.data();

  await updateDoc(ref, {
    ...updates,
    updatedAt: serverTimestamp(),
  });

  await recordAuditLog({
    actorUid: actor.uid,
    actorName: `${actor.firstName} ${actor.lastName}`,
    action: 'UPDATE',
    module: 'User Management',
    feature: 'Users',
    targetRecordId: uid,
    targetDisplayName: `${prev.firstName} ${prev.lastName}`,
    description: `Updated user profile ${prev.username}`,
    previousValues: prev,
    newValues: updates,
  });
}

export async function saveBusinessProfile(
  input: Pick<
    BusinessProfile,
    | 'businessName'
    | 'businessDescription'
    | 'businessLogo'
    | 'browserTabLogo'
    | 'currency'
    | 'country'
    | 'assetLabel'
    | 'workCategoryLabel'
  >,
  actor: UserProfile,
): Promise<void> {
  if (input.businessLogo) {
    if (!/^data:image\/(png|jpeg|webp);base64,/.test(input.businessLogo)) {
      throw new Error('Logo must be a valid PNG, JPEG, or WebP Base64 data URL.');
    }
    if (input.businessLogo.length > 680_000) {
      throw new Error('Logo size exceeds maximum allowed 500 KB.');
    }
  }
  if (input.browserTabLogo) {
    if (!/^data:image\/(png|jpeg|webp|x-icon|vnd\.microsoft\.icon);base64,/.test(input.browserTabLogo)) {
      throw new Error('Browser tab icon must be a valid PNG, JPEG, WebP, or ICO Base64 data URL.');
    }
    if (input.browserTabLogo.length > 280_000) {
      throw new Error('Browser tab icon size exceeds maximum allowed 200 KB.');
    }
  }

  await setDoc(
    doc(db, 'systemSettings', 'businessProfile'),
    {
      businessName: input.businessName.trim(),
      businessDescription: input.businessDescription.trim(),
      businessLogo: input.businessLogo ?? '',
      browserTabLogo: input.browserTabLogo ?? '',
      currency: (input.currency || 'USD').trim().toUpperCase(),
      country: (input.country || 'US').trim().toUpperCase(),
      assetLabel: input.assetLabel?.trim() || 'Asset',
      workCategoryLabel: input.workCategoryLabel?.trim() || 'Work Category',
      updatedAt: serverTimestamp(),
      updatedBy: actor.uid,
    },
    { merge: true },
  );

  await recordAuditLog({
    actorUid: actor.uid,
    actorName: `${actor.firstName} ${actor.lastName}`,
    action: 'UPDATE',
    module: 'System Settings',
    feature: 'Business Information',
    targetRecordId: 'businessProfile',
    targetDisplayName: input.businessName,
    description: 'Updated organization business profile and branding',
  });
}

export async function saveAppearanceSettings(
  input: Omit<AppearanceSettings, 'updatedAt' | 'updatedBy'>,
  actor: UserProfile,
): Promise<void> {
  await setDoc(doc(db, 'systemSettings', 'appearance'), {
    ...input,
    updatedAt: serverTimestamp(),
    updatedBy: actor.uid,
  });

  await recordAuditLog({
    actorUid: actor.uid,
    actorName: `${actor.firstName} ${actor.lastName}`,
    action: 'UPDATE',
    module: 'System Settings',
    feature: 'Appearance & Themes',
    targetRecordId: 'appearance',
    targetDisplayName: input.activePreset ?? 'Custom Theme',
    description: 'Updated global appearance and theme configuration',
  });
}
