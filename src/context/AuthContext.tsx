import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import {
  User,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
  updatePassword,
  signOut,
} from 'firebase/auth';
import { doc, getDoc, getDocFromServer, onSnapshot, serverTimestamp, setDoc, deleteDoc, updateDoc } from 'firebase/firestore';
import { auth, db } from '../firebase/config';
import {
  GRANULAR_MODULES,
  GranularModuleKey,
  ModuleKey,
  PermissionAction,
  ROLE_DEFAULT_PERMISSIONS,
  UserInvite,
  UserProfile,
  UserRole,
  buildDefaultModulePermissions,
} from '../types/erp';
import { submitPasswordResetNotification, syncUserToLoginDirectory } from '../services/erpService';
import { safeEmailId, truncateStr } from '../utils/formatters';

export const INTERNAL_USERNAME_DOMAIN = 'nexusbuild.erp';

export function resolveLoginEmail(identifier: string): string {
  const clean = identifier.trim().toLowerCase();
  if (!clean) return '';
  if (clean.includes('@')) return clean;
  const uname = clean.replace(/[^a-z0-9._-]/g, '');
  return `${uname}@${INTERNAL_USERNAME_DOMAIN}`;
}

interface AuthContextValue {
  firebaseUser: User | null;
  profile: UserProfile | null;
  authLoading: boolean;
  authError: string | null;
  signInWithCredentials: (identifier: string, password: string) => Promise<void>;
  requestPasswordAssistance: (loginId: string, note?: string) => Promise<{ loginId: string; requestId: string }>;
  sendResetEmail: (identifier: string) => Promise<string>;
  completeOwnPasswordChange: (newPassword: string) => Promise<void>;
  savePreferredProject: (projectId: string) => Promise<void>;
  logout: () => Promise<void>;
  isSuperAdmin: boolean;
  isAdmin: boolean;
  isOperator: boolean;
  actorInfo: {
    uid: string;
    displayName: string;
    email: string;
    username?: string;
    role?: UserRole;
  } | null;
  hasModuleAccess: (module: ModuleKey) => boolean;
  canViewModule: (module: GranularModuleKey) => boolean;
  canAddInModule: (module: GranularModuleKey) => boolean;
  canEditInModule: (module: GranularModuleKey) => boolean;
  canDeleteInModule: (module: GranularModuleKey) => boolean;
  canManageInModule: (module: GranularModuleKey) => boolean;
  canAccessProject: (projectId: string) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const syncedSuperAdminUidRef = useRef<string | null>(null);

  useEffect(() => {
    let unsubProfile: (() => void) | null = null;

    const unsubAuth = onAuthStateChanged(auth, async (user) => {
      if (unsubProfile) {
        unsubProfile();
        unsubProfile = null;
      }

      setFirebaseUser(user);
      setAuthError(null);

      if (!user) {
        setProfile(null);
        setAuthLoading(false);
        return;
      }

      setAuthLoading(true);
      const userRef = doc(db, 'users', user.uid);

      try {
        let snap;
        try {
          snap = await getDocFromServer(userRef);
        } catch (serverErr) {
          // If offline, try local cache read; never overwrite a potentially existing server profile
          const cachedSnap = await getDoc(userRef);
          if (!cachedSnap.exists()) {
            throw serverErr;
          }
          snap = cachedSnap;
        }

        if (!snap.exists()) {
          const email = (user.email || '').toLowerCase();
          let role: UserRole = 'VIEWER';
          let isActive = true;
          let permissions: ModuleKey[] = ROLE_DEFAULT_PERMISSIONS[role];
          let assignedProjects: string[] = ['ALL'];
          let username: string | undefined;
          let modulePermissions = buildDefaultModulePermissions(role, permissions);

          if (email) {
            const inviteId = safeEmailId(email);
            try {
              const inviteSnap = await getDocFromServer(doc(db, 'userInvites', inviteId)).catch(() =>
                getDoc(doc(db, 'userInvites', inviteId))
              );
              if (inviteSnap.exists()) {
                const inv = inviteSnap.data() as UserInvite;
                role = inv.role;
                isActive = inv.isActive;
                permissions = inv.permissions;
                assignedProjects = inv.assignedProjects;
                username = inv.username;
                modulePermissions =
                  inv.modulePermissions || buildDefaultModulePermissions(inv.role, inv.permissions);
              }
            } catch {
              // No invite found or not readable; fallback to VIEWER
            }
          }

          await setDoc(userRef, {
            uid: user.uid,
            email: truncateStr(email, 180),
            ...(username ? { username: truncateStr(username, 60) } : {}),
            displayName: truncateStr(user.displayName || email.split('@')[0] || 'ERP User', 120),
            photoURL: truncateStr(user.photoURL || '', 500),
            role,
            isActive,
            permissions,
            modulePermissions,
            assignedProjects,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });

          if (email) {
            try {
              await deleteDoc(doc(db, 'userInvites', safeEmailId(email)));
            } catch {
              // Ignore if no invite doc existed
            }
          }
        }

        unsubProfile = onSnapshot(
          userRef,
          (docSnap) => {
            if (docSnap.exists()) {
              const rawProfile: UserProfile = {
                id: docSnap.id,
                ...(docSnap.data() as Omit<UserProfile, 'id'>),
              };

              if (rawProfile.role === 'SUPER_ADMIN' && rawProfile.isActive) {
                const fullPerms = [...ROLE_DEFAULT_PERMISSIONS.SUPER_ADMIN];
                const fullMatrix = buildDefaultModulePermissions('SUPER_ADMIN', fullPerms);
                const hasAllProjects =
                  Array.isArray(rawProfile.assignedProjects) && rawProfile.assignedProjects.includes('ALL');
                const hasAllModuleKeys = fullPerms.every(
                  (m) => Array.isArray(rawProfile.permissions) && rawProfile.permissions.includes(m)
                );
                const hasAllGranularFlags = GRANULAR_MODULES.every((m) => {
                  const flags = rawProfile.modulePermissions?.[m.key];
                  return Boolean(flags?.view && flags?.add && flags?.edit && flags?.delete && flags?.manage);
                });
                const uidMatchesAuth = rawProfile.uid === user.uid;

                if (
                  (!hasAllProjects || !hasAllModuleKeys || !hasAllGranularFlags || !uidMatchesAuth) &&
                  syncedSuperAdminUidRef.current !== user.uid
                ) {
                  syncedSuperAdminUidRef.current = user.uid;
                  updateDoc(userRef, {
                    uid: user.uid,
                    permissions: fullPerms,
                    modulePermissions: fullMatrix,
                    assignedProjects: ['ALL'],
                    updatedAt: serverTimestamp(),
                  }).catch(() => {});
                }

                const normalizedProfile: UserProfile = {
                  ...rawProfile,
                  uid: user.uid,
                  permissions: fullPerms,
                  modulePermissions: fullMatrix,
                  assignedProjects: ['ALL'],
                };
                setProfile(normalizedProfile);
                syncUserToLoginDirectory(normalizedProfile).catch(() => {});
              } else {
                setProfile(rawProfile);
                syncUserToLoginDirectory(rawProfile).catch(() => {});
              }
            } else {
              setProfile(null);
            }
            setAuthLoading(false);
          },
          (error) => {
            setAuthLoading(false);
            console.error('Auth profile listener error:', error);
            setAuthError(error instanceof Error ? error.message : 'Unable to sync user profile.');
          }
        );
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Failed to initialize user session.');
        setAuthLoading(false);
      }
    });

    return () => {
      unsubAuth();
      if (unsubProfile) unsubProfile();
    };
  }, []);

  const signInWithCredentials = async (identifier: string, password: string) => {
    setAuthError(null);
    const loginEmail = resolveLoginEmail(identifier);
    if (!loginEmail || !password) {
      setAuthError('Enter both Login ID and password.');
      return;
    }
    try {
      await signInWithEmailAndPassword(auth, loginEmail, password);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign-in failed.';
      if (msg.includes('operation-not-allowed')) {
        setAuthError(
          'Email/Password sign-in is disabled in Firebase Console (Authentication -> Sign-in method -> Email/Password). Enable it to allow team login.'
        );
      } else if (msg.includes('invalid-credential') || msg.includes('wrong-password') || msg.includes('user-not-found')) {
        setAuthError('Invalid Login ID or password. Contact your Super Admin if you need access.');
      } else {
        setAuthError(msg);
      }
      throw err;
    }
  };

  const requestPasswordAssistance = async (loginId: string, note?: string) => {
    return submitPasswordResetNotification(loginId, note);
  };

  const sendResetEmail = async (identifier: string): Promise<string> => {
    const email = resolveLoginEmail(identifier);
    if (!email || email.endsWith(`@${INTERNAL_USERNAME_DOMAIN}`)) {
      throw new Error(
        'This account uses an internal Login ID. Update or issue a temporary password via Firebase Authentication Console.'
      );
    }
    await sendPasswordResetEmail(auth, email);
    return email;
  };

  const completeOwnPasswordChange = async (newPassword: string): Promise<void> => {
    if (!auth.currentUser || !profile) throw new Error('No active authenticated user.');
    if (newPassword.length < 6) throw new Error('Password must be at least 6 characters long.');
    await updatePassword(auth.currentUser, newPassword);
    await updateDoc(doc(db, 'users', profile.uid), {
      mustChangePassword: false,
      updatedAt: serverTimestamp(),
    });
  };

  const savePreferredProject = async (projectId: string): Promise<void> => {
    if (!profile) return;
    try {
      localStorage.setItem(`erp_pref_project_${profile.uid}`, projectId);
    } catch {
      // Ignore storage quota / private mode issues
    }
    try {
      await updateDoc(doc(db, 'users', profile.uid), {
        preferredProjectId: truncateStr(projectId, 128),
        updatedAt: serverTimestamp(),
      });
    } catch {
      // Non-blocking preference persistence
    }
  };

  const logout = async () => {
    await signOut(auth);
    setProfile(null);
  };

  const isSuperAdmin = Boolean(profile?.isActive && profile?.role === 'SUPER_ADMIN');
  const isAdmin = Boolean(profile?.isActive && (profile?.role === 'SUPER_ADMIN' || profile?.role === 'ADMIN'));
  const isOperator = Boolean(
    profile?.isActive &&
      (profile?.role === 'SUPER_ADMIN' || profile?.role === 'ADMIN' || profile?.role === 'STORE_MANAGER')
  );

  const checkGranular = (module: GranularModuleKey, action: PermissionAction): boolean => {
    if (!profile || !profile.isActive) return false;
    if (profile.role === 'SUPER_ADMIN') return true;

    // Enforce Admin-only security ceiling for Edit, Delete, and Manage across the entire ERP
    if ((action === 'edit' || action === 'delete' || action === 'manage') && !isAdmin) {
      return false;
    }

    const matrix = profile.modulePermissions;
    if (matrix && matrix[module] && typeof matrix[module]?.[action] === 'boolean') {
      return Boolean(matrix[module]?.[action]);
    }

    const defaults = buildDefaultModulePermissions(profile.role, profile.permissions);
    return Boolean(defaults[module]?.[action]);
  };

  const hasModuleAccess = (module: ModuleKey): boolean => {
    if (!profile || !profile.isActive) return false;
    if (profile.role === 'SUPER_ADMIN') return true;
    if (module === 'globalSearch') return true;
    if (
      module === 'documents' &&
      !profile.permissions.includes('documents') &&
      (profile.permissions.includes('stockUpdate') || profile.permissions.includes('inventoryList'))
    ) {
      return true;
    }
    if (profile.modulePermissions?.[module]) {
      return Boolean(profile.modulePermissions[module]?.view);
    }
    if (
      module === 'suppliers' &&
      !profile.permissions.includes('suppliers') &&
      (profile.permissions.includes('dashboard') ||
        profile.permissions.includes('settings') ||
        profile.permissions.includes('stockUpdate'))
    ) {
      return true;
    }
    return profile.permissions.includes(module);
  };

  const canAccessProject = (projectId: string): boolean => {
    if (!profile || !profile.isActive) return false;
    if (profile.role === 'SUPER_ADMIN' || profile.role === 'ADMIN') return true;
    if (profile.assignedProjects.includes('ALL')) return true;
    return profile.assignedProjects.includes(projectId);
  };

  const actorInfo = profile
    ? {
        uid: firebaseUser?.uid || profile.uid,
        displayName: profile.displayName,
        email: profile.email,
        username: profile.username,
        role: profile.role,
      }
    : null;

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        profile,
        authLoading,
        authError,
        signInWithCredentials,
        requestPasswordAssistance,
        sendResetEmail,
        completeOwnPasswordChange,
        savePreferredProject,
        logout,
        isSuperAdmin,
        isAdmin,
        isOperator,
        actorInfo,
        hasModuleAccess,
        canViewModule: (m) => checkGranular(m, 'view'),
        canAddInModule: (m) => checkGranular(m, 'add'),
        canEditInModule: (m) => checkGranular(m, 'edit'),
        canDeleteInModule: (m) => checkGranular(m, 'delete'),
        canManageInModule: (m) => checkGranular(m, 'manage'),
        canAccessProject,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
