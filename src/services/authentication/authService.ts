import {
  GoogleAuthProvider,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  sendPasswordResetEmail,
  sendSignInLinkToEmail,
  isSignInWithEmailLink,
  signInWithEmailLink,
  User,
} from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { auth, db } from '@/services/firebase/config';
import { recordAuditLog } from '@/services/operations/auditService';

const MAGIC_LINK_EMAIL_KEY = 'vantera_magic_link_email';

async function validateAndAuditSession(user: User, method: string): Promise<void> {
  const userRef = doc(db, 'users', user.uid);
  const userSnap = await getDoc(userRef);

  if (!userSnap.exists()) {
    await signOut(auth);
    throw new Error('Your account is not provisioned in VANTERA. Public self-registration is disabled.');
  }

  const userData = userSnap.data();
  if (userData.status === 'Pending') {
    if (user.emailVerified) {
      await updateDoc(userRef, {
        status: 'Active',
        lastLoginAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await signOut(auth);
      throw new Error('Account is pending email verification.');
    }
  } else if (userData.status !== 'Active') {
    await signOut(auth);
    throw new Error(`Account is ${userData.status}. Access denied.`);
  } else {
    await updateDoc(userRef, {
      lastLoginAt: serverTimestamp(),
    });
  }

  await setDoc(
    doc(db, 'userPresence', user.uid),
    { uid: user.uid, state: 'online', lastSeen: serverTimestamp(), clientUpdatedAt: Date.now() },
    { merge: true },
  ).catch(() => {});

  await recordAuditLog({
    actorUid: user.uid,
    actorName: `${userData.firstName} ${userData.lastName}`,
    action: 'LOGIN',
    module: 'Authentication',
    feature: 'Session',
    targetRecordId: user.uid,
    targetDisplayName: userData.email,
    description: `User signed in via ${method}`,
    source: 'WEB',
  });
}

export const authService = {
  async loginWithEmail(email: string, password: string): Promise<void> {
    const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
    await validateAndAuditSession(cred.user, 'Email & Password');
  },

  async loginWithUsername(username: string, password: string): Promise<void> {
    const normalized = username.trim().toLowerCase();
    const snap = await getDoc(doc(db, 'usernames', normalized));
    if (!snap.exists()) {
      throw new Error('Invalid credentials.');
    }
    const { email } = snap.data() as { uid: string; email: string };
    const cred = await signInWithEmailAndPassword(auth, email, password);
    await validateAndAuditSession(cred.user, 'Username & Password');
  },

  async loginWithGoogle(): Promise<void> {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    const cred = await signInWithPopup(auth, provider);
    await validateAndAuditSession(cred.user, 'Google / Gmail');
  },

  async requestMagicLink(email: string): Promise<void> {
    const actionCodeSettings = {
      url: `${window.location.origin}/auth/magic-callback`,
      handleCodeInApp: true,
    };
    await sendSignInLinkToEmail(auth, email.trim(), actionCodeSettings);
    window.localStorage.setItem(MAGIC_LINK_EMAIL_KEY, email.trim());
  },

  async completeMagicLink(url: string, providedEmail?: string): Promise<void> {
    if (!isSignInWithEmailLink(auth, url)) {
      throw new Error('Invalid or expired sign-in link.');
    }
    const email = providedEmail || window.localStorage.getItem(MAGIC_LINK_EMAIL_KEY);
    if (!email) {
      throw new Error('EMAIL_REQUIRED');
    }
    const cred = await signInWithEmailLink(auth, email, url);
    window.localStorage.removeItem(MAGIC_LINK_EMAIL_KEY);
    await validateAndAuditSession(cred.user, 'Magic Link');
  },

  async sendPasswordReset(email: string): Promise<void> {
    await sendPasswordResetEmail(auth, email.trim());
  },

  async logout(): Promise<void> {
    if (auth.currentUser) {
      await setDoc(
        doc(db, 'userPresence', auth.currentUser.uid),
        { uid: auth.currentUser.uid, state: 'offline', lastSeen: serverTimestamp(), clientUpdatedAt: Date.now() },
        { merge: true },
      ).catch(() => {});
    }
    await signOut(auth);
  },
};
