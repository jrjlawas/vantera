import React, { useEffect } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { doc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db } from '@/services/firebase/config';
import { useAuthStore } from '@/stores/authStore';
import { useUiStore } from '@/stores/uiStore';
import { Role, UserProfile } from '@/types/auth';
import { BusinessProfile } from '@/types/common';

export const AuthInitializer: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { profile, setFirebaseUser, setProfile, setRole, setLoading, setInitialized, reset } = useAuthStore();
  const { setBusinessProfile } = useUiStore();

  // Maintain real-time user presence heartbeat for Communications
  useEffect(() => {
    if (!profile?.uid || profile.status !== 'Active') return;
    const presRef = doc(db, 'userPresence', profile.uid);

    const setOnline = () => {
      setDoc(
        presRef,
        { uid: profile.uid, state: 'online', lastSeen: serverTimestamp(), clientUpdatedAt: Date.now() },
        { merge: true },
      ).catch(() => {});
    };
    const setOffline = () => {
      if (!auth.currentUser) return;
      setDoc(
        presRef,
        { uid: profile.uid, state: 'offline', lastSeen: serverTimestamp(), clientUpdatedAt: Date.now() },
        { merge: true },
      ).catch(() => {});
    };

    setOnline();
    const interval = window.setInterval(setOnline, 45_000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') setOnline();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('beforeunload', setOffline);

    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('beforeunload', setOffline);
    };
  }, [profile?.uid, profile?.status]);

  // Subscribe to organization business profile (public branding & browser tab favicon)
  useEffect(() => {
    const bpRef = doc(db, 'systemSettings', 'businessProfile');
    const unsub = onSnapshot(
      bpRef,
      (snap) => {
        if (snap.exists()) {
          const bp = snap.data() as BusinessProfile;
          setBusinessProfile(bp);

          if (bp.businessName) {
            document.title = `${bp.businessName} — Enterprise Operations`;
          }
          if (bp.browserTabLogo) {
            let link = document.querySelector<HTMLLinkElement>("link[rel~='icon']");
            if (!link) {
              link = document.createElement('link');
              link.rel = 'icon';
              document.head.appendChild(link);
            }
            link.href = bp.browserTabLogo;
          }
        }
      },
      () => {
        // Ignore if offline or uninitialized
      },
    );
    return () => unsub();
  }, [setBusinessProfile]);

  useEffect(() => {
    let unsubProfile: (() => void) | null = null;
    let unsubRole: (() => void) | null = null;

    const unsubAuth = onAuthStateChanged(auth, (user) => {
      if (unsubProfile) {
        unsubProfile();
        unsubProfile = null;
      }
      if (unsubRole) {
        unsubRole();
        unsubRole = null;
      }

      if (!user) {
        reset();
        setInitialized(true);
        return;
      }

      setFirebaseUser(user);
      setLoading(true);

      const userRef = doc(db, 'users', user.uid);
      unsubProfile = onSnapshot(
        userRef,
        (userSnap) => {
          if (!userSnap.exists()) {
            setProfile(null);
            setRole(null);
            setLoading(false);
            setInitialized(true);
            return;
          }

          const profile = { uid: userSnap.id, ...userSnap.data() } as UserProfile;
          setProfile(profile);

          if (unsubRole) {
            unsubRole();
            unsubRole = null;
          }

          if (profile.roleId) {
            const roleRef = doc(db, 'roles', profile.roleId);
            unsubRole = onSnapshot(
              roleRef,
              (roleSnap) => {
                if (roleSnap.exists()) {
                  setRole({ id: roleSnap.id, ...roleSnap.data() } as Role);
                } else {
                  setRole(null);
                }
                setLoading(false);
                setInitialized(true);
              },
              () => {
                setLoading(false);
                setInitialized(true);
              },
            );
          } else {
            setRole(null);
            setLoading(false);
            setInitialized(true);
          }
        },
        () => {
          setLoading(false);
          setInitialized(true);
        },
      );
    });

    return () => {
      unsubAuth();
      if (unsubProfile) unsubProfile();
      if (unsubRole) unsubRole();
    };
  }, [setFirebaseUser, setProfile, setRole, setLoading, setInitialized, reset]);

  return <>{children}</>;
};
