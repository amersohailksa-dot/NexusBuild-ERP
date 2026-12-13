import React, { useEffect, useMemo, useState } from 'react';
import {
  UserPlus,
  Pencil,
  Trash2,
  CheckCircle2,
  XCircle,
  Shield,
  KeyRound,
  MailCheck,
  Activity,
  AlertTriangle,
  UserCheck,
  BellRing,
  Check,
  Clock,
} from 'lucide-react';
import { useAuth, resolveLoginEmail } from '../context/AuthContext';
import { useErpData } from '../context/ErpDataContext';
import { useDateFormat } from '../context/DateFormatContext';
import {
  ALL_MODULES,
  GRANULAR_MODULES,
  GranularModuleKey,
  ModuleActionFlags,
  ModuleCrudMatrix,
  ModuleKey,
  PasswordResetRequest,
  PermissionAction,
  ROLE_DEFAULT_PERMISSIONS,
  UserInvite,
  UserProfile,
  UserRole,
  buildDefaultModulePermissions,
} from '../types/erp';
import {
  deletePasswordResetRequest,
  deleteUserInvite,
  deleteUserProfileAdmin,
  provisionUserWithPasswordAdmin,
  updatePasswordResetRequestStatus,
  updateUserProfileAdmin,
} from '../services/erpService';
import { Modal } from '../components/ui/Modal';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { useToast } from '../components/ui/Toast';
import { getSequentialSerialNumber } from '../utils/sequentialNumbering';
import { formatDateTimeDMY, safeEmailId } from '../utils/formatters';

const LEGACY_REMOVED_ADMIN_EMAIL = 'amersohailksa@gmail.com';

const ACTION_COLUMNS: { key: PermissionAction; label: string; adminOnly?: boolean }[] = [
  { key: 'view', label: 'View' },
  { key: 'add', label: 'Add / Create' },
  { key: 'edit', label: 'Edit', adminOnly: true },
  { key: 'delete', label: 'Delete', adminOnly: true },
  { key: 'manage', label: 'Manage', adminOnly: true },
];

export const UserManagementPage: React.FC = () => {
  const { profile, actorInfo, isSuperAdmin, sendResetEmail } = useAuth();
  const {
    users,
    userInvites,
    projects,
    accessibleProjects,
    selectedProjectId,
    scopedAuditLogs,
    passwordResetRequests,
    pendingPasswordRequests,
  } = useErpData();
  const { showToast } = useToast();
  useDateFormat();

  useEffect(() => {
    setActivityUserTarget(null);
  }, [selectedProjectId]);

  const [modalOpen, setModalOpen] = useState(false);
  const [editUserTarget, setEditUserTarget] = useState<UserProfile | null>(null);
  const [deleteInviteTarget, setDeleteInviteTarget] = useState<UserInvite | null>(null);
  const [deleteUserTarget, setDeleteUserTarget] = useState<UserProfile | null>(null);
  const [activityUserTarget, setActivityUserTarget] = useState<UserProfile | null>(null);
  const [showResolvedRequests, setShowResolvedRequests] = useState(false);
  const [busyReqId, setBusyReqId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [formState, setFormState] = useState({
    username: '',
    email: '',
    password: '',
    mustChangePassword: true,
    displayName: '',
    role: 'STORE_MANAGER' as UserRole,
    isActive: true,
    permissions: ROLE_DEFAULT_PERMISSIONS.STORE_MANAGER as ModuleKey[],
    modulePermissions: buildDefaultModulePermissions('STORE_MANAGER') as ModuleCrudMatrix,
    allProjects: true,
    assignedProjects: [] as string[],
  });

  const legacyAdminUser = useMemo(
    () =>
      users.find(
        (u) =>
          u.email.toLowerCase() === LEGACY_REMOVED_ADMIN_EMAIL &&
          (u.role === 'SUPER_ADMIN' || u.role === 'ADMIN' || u.isActive)
      ) || null,
    [users]
  );

  const scopedUsers = useMemo(() => {
    if (selectedProjectId === 'ALL') return users;
    return users.filter(
      (u) => u.assignedProjects.includes('ALL') || u.assignedProjects.includes(selectedProjectId)
    );
  }, [users, selectedProjectId]);

  const scopedInvites = useMemo(() => {
    if (selectedProjectId === 'ALL') return userInvites;
    return userInvites.filter(
      (inv) => inv.assignedProjects.includes('ALL') || inv.assignedProjects.includes(selectedProjectId)
    );
  }, [userInvites, selectedProjectId]);

  const activeScopeLabel = useMemo(() => {
    if (selectedProjectId === 'ALL') return `All Projects (${accessibleProjects.length})`;
    const proj = accessibleProjects.find((p) => p.id === selectedProjectId) || projects.find((p) => p.id === selectedProjectId);
    return proj ? `${proj.projectCode} — ${proj.projectName}` : 'Selected Project';
  }, [selectedProjectId, accessibleProjects, projects]);

  const openCreateModal = (prefillTajuddin = false) => {
    setEditUserTarget(null);
    const defaultRole: UserRole = prefillTajuddin ? 'SUPER_ADMIN' : 'STORE_MANAGER';
    const perms = [...ROLE_DEFAULT_PERMISSIONS[defaultRole]];
    const assignSpecific = selectedProjectId !== 'ALL' && !prefillTajuddin;
    setFormState({
      username: prefillTajuddin ? 'tajuddin' : '',
      email: '',
      password: '',
      mustChangePassword: true,
      displayName: prefillTajuddin ? 'Tajuddin' : '',
      role: defaultRole,
      isActive: true,
      permissions: perms,
      modulePermissions: buildDefaultModulePermissions(defaultRole, perms),
      allProjects: !assignSpecific,
      assignedProjects: assignSpecific ? [selectedProjectId] : [],
    });
    setModalOpen(true);
  };

  const openEditUserModal = (u: UserProfile) => {
    const isSuperTarget = u.role === 'SUPER_ADMIN';
    const fullSuperPerms = [...ROLE_DEFAULT_PERMISSIONS.SUPER_ADMIN];
    const isAll = isSuperTarget || u.assignedProjects.includes('ALL');
    const matrix = isSuperTarget
      ? buildDefaultModulePermissions('SUPER_ADMIN', fullSuperPerms)
      : u.modulePermissions || buildDefaultModulePermissions(u.role, u.permissions);
    setEditUserTarget(u);
    setFormState({
      username: u.username || '',
      email: u.email,
      password: '',
      mustChangePassword: Boolean(u.mustChangePassword),
      displayName: u.displayName,
      role: u.role,
      isActive: u.isActive,
      permissions: isSuperTarget ? fullSuperPerms : [...u.permissions],
      modulePermissions: matrix,
      allProjects: isAll,
      assignedProjects: isAll ? [] : [...u.assignedProjects],
    });
    setModalOpen(true);
  };

  const handleRoleChange = (role: UserRole) => {
    const perms = [...ROLE_DEFAULT_PERMISSIONS[role]];
    setFormState((prev) => ({
      ...prev,
      role,
      permissions: perms,
      modulePermissions: buildDefaultModulePermissions(role, perms),
      ...(role === 'SUPER_ADMIN' ? { allProjects: true, assignedProjects: [] } : {}),
    }));
  };

  const toggleMatrixPermission = (modKey: GranularModuleKey, action: PermissionAction) => {
    if (formState.role === 'SUPER_ADMIN') {
      return; // Super Admin always retains full unrestricted permissions across all modules
    }
    const roleIsAdmin = formState.role === 'ADMIN';
    if (!roleIsAdmin && (action === 'edit' || action === 'delete' || action === 'manage')) {
      return; // Strictly locked for non-admin roles
    }

    setFormState((prev) => {
      const currentFlags: ModuleActionFlags = {
        view: false,
        add: false,
        edit: false,
        delete: false,
        manage: false,
        ...(prev.modulePermissions[modKey] || {}),
      };
      const nextVal = !currentFlags[action];
      currentFlags[action] = nextVal;
      if (action !== 'view' && nextVal) {
        currentFlags.view = true;
      }
      if (action === 'view' && !nextVal) {
        currentFlags.add = false;
        currentFlags.edit = false;
        currentFlags.delete = false;
        currentFlags.manage = false;
      }

      const nextMatrix: ModuleCrudMatrix = {
        ...prev.modulePermissions,
        [modKey]: currentFlags,
      };

      const validModuleSet = new Set<ModuleKey>(ALL_MODULES.map((m) => m.key));
      const permSet = new Set<ModuleKey>();
      (Object.keys(nextMatrix) as GranularModuleKey[]).forEach((k) => {
        if (!nextMatrix[k]?.view) return;
        const mapped: ModuleKey =
          k === 'projects' ? 'settings' : k === 'purchaseOrders' ? 'stockUpdate' : k;
        if (validModuleSet.has(mapped)) permSet.add(mapped);
      });
      const nextPermissions = Array.from(permSet);

      return {
        ...prev,
        modulePermissions: nextMatrix,
        permissions: nextPermissions,
      };
    });
  };

  const toggleProjectAssign = (projectId: string) => {
    setFormState((prev) => ({
      ...prev,
      assignedProjects: prev.assignedProjects.includes(projectId)
        ? prev.assignedProjects.filter((id) => id !== projectId)
        : [...prev.assignedProjects, projectId],
    }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setSubmitting(true);

    const isSuperTarget = formState.role === 'SUPER_ADMIN';
    const resolvedPermissions = isSuperTarget
      ? [...ROLE_DEFAULT_PERMISSIONS.SUPER_ADMIN]
      : formState.permissions;
    const resolvedMatrix = isSuperTarget
      ? buildDefaultModulePermissions('SUPER_ADMIN', resolvedPermissions)
      : formState.modulePermissions;
    const resolvedProjects =
      isSuperTarget || formState.allProjects
        ? ['ALL']
        : formState.assignedProjects.length > 0
        ? formState.assignedProjects
        : [];

    if (!isSuperTarget && !formState.allProjects && resolvedProjects.length === 0) {
      showToast('error', 'Project Required', 'Assign at least one project or check All Projects.');
      setSubmitting(false);
      return;
    }

    try {
      const actor = actorInfo || { uid: profile.uid, displayName: profile.displayName, email: profile.email, role: profile.role };
      if (editUserTarget) {
        await updateUserProfileAdmin(
          actor,
          editUserTarget,
          {
            username: formState.username,
            displayName: formState.displayName,
            role: formState.role,
            isActive: formState.isActive,
            permissions: resolvedPermissions,
            modulePermissions: resolvedMatrix,
            assignedProjects: resolvedProjects,
            mustChangePassword: formState.mustChangePassword,
          }
        );
        showToast('success', 'User Updated', `Updated role & granular permissions for ${formState.displayName}.`);
        setModalOpen(false);
        setEditUserTarget(null);
      } else {
        const effectiveEmail = formState.email.trim()
          ? formState.email.trim().toLowerCase()
          : resolveLoginEmail(formState.username);
        await provisionUserWithPasswordAdmin(
          actor,
          {
            email: effectiveEmail,
            username: formState.username,
            password: formState.password,
            displayName: formState.displayName,
            role: formState.role,
            isActive: formState.isActive,
            permissions: resolvedPermissions,
            modulePermissions: resolvedMatrix,
            assignedProjects: resolvedProjects,
            mustChangePassword: formState.mustChangePassword,
          }
        );
        showToast(
          'success',
          'User Account Created',
          `${formState.displayName} can now sign in with Login ID "${formState.username || effectiveEmail}".`
        );
        setModalOpen(false);
      }
    } catch (err) {
      showToast('error', 'Save Failed', err instanceof Error ? err.message : 'Unable to save user configuration');
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuickToggleActive = async (u: UserProfile) => {
    if (!profile || u.uid === profile.uid) return;
    try {
      await updateUserProfileAdmin(
        actorInfo || { uid: profile.uid, displayName: profile.displayName, email: profile.email },
        u,
        {
          displayName: u.displayName,
          role: u.role,
          isActive: !u.isActive,
          permissions: u.permissions,
          assignedProjects: u.assignedProjects,
          username: u.username,
          modulePermissions: u.modulePermissions,
        }
      );
      showToast('success', u.isActive ? 'User Deactivated' : 'User Activated', `${u.displayName} updated.`);
    } catch (err) {
      showToast('error', 'Status Update Failed', err instanceof Error ? err.message : 'Unable to update user status');
    }
  };

  const handleRevokeLegacyAdmin = async (u: UserProfile) => {
    if (!profile) return;
    try {
      const viewerPerms = [...ROLE_DEFAULT_PERMISSIONS.VIEWER];
      await updateUserProfileAdmin(
        actorInfo || { uid: profile.uid, displayName: profile.displayName, email: profile.email },
        u,
        {
          displayName: u.displayName,
          role: 'VIEWER',
          isActive: false,
          permissions: viewerPerms,
          modulePermissions: buildDefaultModulePermissions('VIEWER', viewerPerms),
          assignedProjects: [],
        }
      );
      showToast('success', 'Legacy Admin Revoked', `${u.email} has been deactivated and downgraded.`);
    } catch (err) {
      showToast('error', 'Revoke Failed', err instanceof Error ? err.message : 'Could not revoke access');
    }
  };

  const handleSendPasswordReset = async (u: UserProfile) => {
    try {
      await sendResetEmail(u.email);
      showToast('success', 'Reset Link Sent', `Password reset email sent to ${u.email}.`);
    } catch (err) {
      showToast('error', 'Reset Failed', err instanceof Error ? err.message : 'Unable to send reset link.');
    }
  };

  const handleDeleteInviteConfirm = async () => {
    if (!profile || !deleteInviteTarget) return;
    setSubmitting(true);
    try {
      await deleteUserInvite(
        actorInfo || { uid: profile.uid, displayName: profile.displayName, email: profile.email },
        deleteInviteTarget
      );
      showToast('success', 'Invite Removed', `${deleteInviteTarget.email} invite removed.`);
      setDeleteInviteTarget(null);
    } catch (err) {
      showToast('error', 'Remove Failed', err instanceof Error ? err.message : 'Unable to delete invite');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteUserConfirm = async () => {
    if (!profile || !deleteUserTarget) return;
    setSubmitting(true);
    try {
      await deleteUserProfileAdmin(
        actorInfo || { uid: profile.uid, displayName: profile.displayName, email: profile.email },
        deleteUserTarget
      );
      showToast('success', 'User Profile Deleted', `${deleteUserTarget.displayName} removed from ERP.`);
      setDeleteUserTarget(null);
    } catch (err) {
      showToast('error', 'Delete Failed', err instanceof Error ? err.message : 'Unable to delete user profile');
    } finally {
      setSubmitting(false);
    }
  };

  const availableRoles: UserRole[] = useMemo(() => {
    return isSuperAdmin
      ? ['SUPER_ADMIN', 'ADMIN', 'STORE_MANAGER', 'VIEWER']
      : ['ADMIN', 'STORE_MANAGER', 'VIEWER'];
  }, [isSuperAdmin]);

  const userActivityLogs = useMemo(() => {
    if (!activityUserTarget) return [];
    return scopedAuditLogs.filter((l) => l.userId === activityUserTarget.uid).slice(0, 50);
  }, [scopedAuditLogs, activityUserTarget]);

  const findUserForResetRequest = (req: PasswordResetRequest): UserProfile | undefined => {
    const cleanLower = req.loginId.trim().toLowerCase();
    return users.find(
      (u) =>
        u.email.toLowerCase() === cleanLower ||
        (u.username || '').toLowerCase() === cleanLower ||
        safeEmailId(u.email) === req.loginKey ||
        (u.username ? safeEmailId(u.username) === req.loginKey : false)
    );
  };

  const handleResetRequestDecision = async (req: PasswordResetRequest, status: 'Resolved' | 'Dismissed') => {
    if (!profile) return;
    setBusyReqId(req.id);
    try {
      await updatePasswordResetRequestStatus(
        actorInfo || { uid: profile.uid, displayName: profile.displayName, email: profile.email },
        req.id,
        status
      );
      showToast('success', `Request ${status}`, `Password reset request for "${req.loginId}" marked ${status}.`);
    } catch (err) {
      showToast('error', 'Update Failed', err instanceof Error ? err.message : 'Unable to update request');
    } finally {
      setBusyReqId(null);
    }
  };

  const handleDispatchEmailFromRequest = async (req: PasswordResetRequest, matched: UserProfile) => {
    if (!profile) return;
    setBusyReqId(req.id);
    try {
      await sendResetEmail(matched.email);
      await updatePasswordResetRequestStatus(
        actorInfo || { uid: profile.uid, displayName: profile.displayName, email: profile.email },
        req.id,
        'Resolved',
        `Password reset email sent to ${matched.email}`
      );
      showToast('success', 'Reset Link Sent', `Sent Firebase reset email to ${matched.email} and resolved request.`);
    } catch (err) {
      showToast('error', 'Reset Email Failed', err instanceof Error ? err.message : 'Unable to send email');
    } finally {
      setBusyReqId(null);
    }
  };

  const handleDeleteResetRequest = async (reqId: string) => {
    setBusyReqId(reqId);
    try {
      await deletePasswordResetRequest(reqId);
      showToast('success', 'Request Removed', 'Password reset log entry deleted.');
    } catch (err) {
      showToast('error', 'Delete Failed', err instanceof Error ? err.message : 'Unable to delete entry');
    } finally {
      setBusyReqId(null);
    }
  };

  const visibleResetRequests = useMemo(() => {
    if (showResolvedRequests) return passwordResetRequests;
    return pendingPasswordRequests;
  }, [passwordResetRequests, pendingPasswordRequests, showResolvedRequests]);

  const roleIsAdmin = formState.role === 'SUPER_ADMIN' || formState.role === 'ADMIN';

  return (
    <div className="space-y-6">
      {/* Super Admin Password Reset Notifications Panel */}
      {isSuperAdmin && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm">
          <div className="h-[3px] w-full bg-gradient-to-r from-amber-500 via-rose-500 to-blue-600" />
          <div className="px-5 py-3.5 border-b border-slate-200 bg-gradient-to-r from-amber-50/70 via-white to-blue-50/40 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                <BellRing className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-xs font-bold text-slate-900">
                  Super Admin Password Reset Notifications ({pendingPasswordRequests.length} Pending)
                </h3>
                <p className="text-[11px] text-slate-600">
                  Real-time alerts when team members enter a valid Login ID and click Forgot Password.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowResolvedRequests((s) => !s)}
              className="text-xs font-medium text-blue-700 hover:underline cursor-pointer"
            >
              {showResolvedRequests
                ? `Show Pending Only (${pendingPasswordRequests.length})`
                : `Show All History (${passwordResetRequests.length})`}
            </button>
          </div>

          {visibleResetRequests.length === 0 ? (
            <div className="px-5 py-5 text-xs text-slate-500 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>No pending password reset notifications.</span>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {visibleResetRequests.map((req) => {
                const matched = findUserForResetRequest(req);
                const hasExternalEmail = Boolean(
                  matched?.email && !matched.email.toLowerCase().endsWith('@nexusbuild.erp')
                );
                return (
                  <div
                    key={req.id}
                    className={`px-5 py-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs ${
                      req.status === 'Pending' ? 'bg-amber-50/30' : 'bg-white'
                    }`}
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`font-semibold ${
                            req.status === 'Pending'
                              ? 'text-rose-700'
                              : req.status === 'Resolved'
                              ? 'text-emerald-700'
                              : 'text-slate-500'
                          }`}
                        >
                          [{req.status}]
                        </span>
                        <span className="font-semibold text-slate-900">
                          User ID <span className="font-mono text-blue-800">"{req.loginId}"</span> is asking for password
                        </span>
                        {matched && (
                          <span className="text-slate-600">
                            · {matched.displayName} ({matched.role.replace('_', ' ')})
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                        <span className="inline-flex items-center gap-1 font-mono">
                          <Clock className="w-3 h-3" />
                          {req.requestedAt ? formatDateTimeDMY(req.requestedAt, 'Just now') : 'Just now'}
                        </span>
                        {matched && <span className="font-mono">{matched.email}</span>}
                        {req.note && <span className="italic text-slate-600">Note: {req.note}</span>}
                        {req.resolvedByName && (
                          <span>
                            Updated by {req.resolvedByName}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {req.status === 'Pending' && hasExternalEmail && matched && (
                        <button
                          type="button"
                          disabled={busyReqId === req.id}
                          onClick={() => handleDispatchEmailFromRequest(req, matched)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 cursor-pointer disabled:opacity-50"
                        >
                          <KeyRound className="w-3 h-3" />
                          Send Reset Email
                        </button>
                      )}
                      {req.status === 'Pending' && (
                        <>
                          <button
                            type="button"
                            disabled={busyReqId === req.id}
                            onClick={() => handleResetRequestDecision(req, 'Resolved')}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 cursor-pointer disabled:opacity-50"
                          >
                            <Check className="w-3 h-3" />
                            Mark Resolved
                          </button>
                          <button
                            type="button"
                            disabled={busyReqId === req.id}
                            onClick={() => handleResetRequestDecision(req, 'Dismissed')}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 bg-slate-50 border border-slate-300 rounded-lg hover:bg-slate-100 cursor-pointer disabled:opacity-50"
                          >
                            Dismiss
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        disabled={busyReqId === req.id}
                        onClick={() => handleDeleteResetRequest(req.id)}
                        className="p-1.5 text-slate-400 hover:text-rose-700 cursor-pointer disabled:opacity-50"
                        title="Delete notification record"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="px-5 py-2.5 bg-slate-50 border-t border-slate-200 text-[11px] text-slate-600">
            For internal Login IDs without external email, update the user&apos;s password in Firebase Authentication &rarr; Users, enable &quot;Require Password Change on Login&quot; via Edit Access, and share the new temporary password.
          </div>
        </div>
      )}

      {/* Super Admin Handover Alert when legacy admin record exists */}
      {legacyAdminUser && isSuperAdmin && (
        <div className="bg-amber-50 border border-amber-300 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            <div className="text-xs text-amber-950 space-y-1">
              <p className="font-semibold">Legacy Super Admin Record Detected ({legacyAdminUser.email})</p>
              <p className="text-amber-800">
                Automatic Super Admin privileges for {legacyAdminUser.email} have been removed from application rules.
                Provision the new Super Admin account (Tajuddin) or revoke the legacy profile below.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => openCreateModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 cursor-pointer"
            >
              <UserCheck className="w-3.5 h-3.5" />
              Provision Tajuddin
            </button>
            {legacyAdminUser.uid !== profile?.uid && (
              <button
                type="button"
                onClick={() => handleRevokeLegacyAdmin(legacyAdminUser)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-rose-800 bg-white border border-rose-300 rounded-lg hover:bg-rose-50 cursor-pointer"
              >
                Revoke {legacyAdminUser.displayName || 'Legacy'} Access
              </button>
            )}
          </div>
        </div>
      )}

      {/* Header Bar */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm">
        <div className="h-[3px] w-full bg-gradient-to-r from-blue-600 via-teal-500 to-indigo-600" />
        <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-lg bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
              <Shield className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">Granular Role-Based Access &amp; User Directory</h2>
              <p className="text-xs text-slate-500">
                Issue Super Admin-controlled Login IDs and passwords, configure per-module CRUD permissions, and audit user activity.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => openCreateModal(false)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-gradient-to-r from-blue-700 to-teal-600 rounded-xl hover:from-blue-800 hover:to-teal-700 cursor-pointer whitespace-nowrap shadow-sm"
            >
              <UserPlus className="w-4 h-4" />
              Create User Login ID
            </button>
          </div>
        </div>
      </div>

      {/* Active Registered Users Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-slate-800">
            Registered ERP Users ({scopedUsers.length}
            {selectedProjectId !== 'ALL' && scopedUsers.length !== users.length ? ` of ${users.length}` : ''})
          </h3>
          <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-teal-50 text-teal-800 border border-teal-200">
            Scope: {activeScopeLabel}
          </span>
        </div>
        <div className="erp-table-scroll erp-scroll">
          <table className="w-full text-xs text-left border-collapse">
            <thead className="bg-slate-900 text-slate-100 sticky top-0 z-20">
              <tr>
                <th className="px-4 py-3 font-semibold whitespace-nowrap">Serial No.</th>
                <th className="px-4 py-3 font-semibold whitespace-nowrap">User Name</th>
                <th className="px-4 py-3 font-semibold whitespace-nowrap">Username / Email</th>
                <th className="px-4 py-3 font-semibold whitespace-nowrap">Role</th>
                <th className="px-4 py-3 font-semibold whitespace-nowrap">Status</th>
                <th className="px-4 py-3 font-semibold whitespace-nowrap">Module Access</th>
                <th className="px-4 py-3 font-semibold whitespace-nowrap">Project Scope</th>
                <th className="px-4 py-3 font-semibold text-right whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {scopedUsers.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                    No users are assigned to {activeScopeLabel}. Switch to All Projects or edit a user&apos;s project scope.
                  </td>
                </tr>
              ) : (
                scopedUsers.map((u, idx) => {
                const canEditTarget = isSuperAdmin || u.role !== 'SUPER_ADMIN';
                const canDeleteTarget = isSuperAdmin && u.uid !== profile?.uid;
                return (
                  <tr key={u.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {getSequentialSerialNumber(idx)}
                    </td>
                    <td className="px-4 py-3 font-medium text-slate-900 whitespace-nowrap">
                      <div>{u.displayName}</div>
                      {u.mustChangePassword && (
                        <span className="text-[10px] font-medium text-amber-700">Temp password pending</span>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-600 whitespace-nowrap">
                      {u.username && <div className="font-semibold text-slate-800">@{u.username}</div>}
                      <div className="text-[11px]">{u.email}</div>
                    </td>
                    <td className="px-4 py-3 font-semibold text-slate-800 whitespace-nowrap">
                      {u.role.replace('_', ' ')}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <button
                        type="button"
                        disabled={!canEditTarget || u.uid === profile?.uid}
                        onClick={() => handleQuickToggleActive(u)}
                        className={`inline-flex items-center gap-1 font-medium cursor-pointer disabled:cursor-default ${
                          u.isActive ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                        title={u.uid === profile?.uid ? 'Active session' : 'Click to toggle Active / Deactivated'}
                      >
                        {u.isActive ? <CheckCircle2 className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />}
                        {u.isActive ? 'Active' : 'Deactivated'}
                      </button>
                    </td>
                    <td
                      className="px-4 py-3 text-slate-600 max-w-[240px] truncate"
                      title={
                        u.role === 'SUPER_ADMIN'
                          ? ROLE_DEFAULT_PERMISSIONS.SUPER_ADMIN.join(', ')
                          : u.permissions.join(', ')
                      }
                    >
                      {u.role === 'SUPER_ADMIN' ? (
                        <span className="font-semibold text-emerald-700">
                          Full Access ({ROLE_DEFAULT_PERMISSIONS.SUPER_ADMIN.length} modules)
                        </span>
                      ) : (
                        <>
                          {u.permissions.length} modules ({u.permissions.slice(0, 3).join(', ')}
                          {u.permissions.length > 3 ? '…' : ''})
                        </>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-700 whitespace-nowrap">
                      {u.role === 'SUPER_ADMIN' || u.assignedProjects.includes('ALL')
                        ? 'All Projects'
                        : `${u.assignedProjects.length} Project(s)`}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setActivityUserTarget(u)}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                          title="Inspect User Activity"
                        >
                          <Activity className="w-3 h-3" />
                          Activity
                        </button>
                        {canEditTarget && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleSendPasswordReset(u)}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                              title="Send Firebase Password Reset Email"
                            >
                              <KeyRound className="w-3 h-3" />
                              Reset
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditUserModal(u)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded hover:bg-teal-100 cursor-pointer"
                            >
                              <Pencil className="w-3 h-3" />
                              Edit Access
                            </button>
                          </>
                        )}
                        {canDeleteTarget && (
                          <button
                            type="button"
                            onClick={() => setDeleteUserTarget(u)}
                            className="p-1 text-slate-400 hover:text-rose-700 cursor-pointer"
                            title="Delete User Profile"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Legacy Pre-Provisioned Invites (Only rendered if legacy records exist) */}
      {scopedInvites.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50">
            <h3 className="text-xs font-semibold text-slate-800">
              Legacy Pending Invites ({scopedInvites.length})
            </h3>
          </div>
          <div className="erp-table-scroll-compact erp-scroll">
            <table className="w-full text-xs text-left border-collapse">
              <thead className="bg-slate-100 text-slate-700 border-b border-slate-200 sticky top-0 z-20">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">S.No</th>
                  <th className="px-4 py-2.5 font-semibold">Name</th>
                  <th className="px-4 py-2.5 font-semibold">Email</th>
                  <th className="px-4 py-2.5 font-semibold">Assigned Role</th>
                  <th className="px-4 py-2.5 font-semibold">Project Scope</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {scopedInvites.map((inv, idx) => (
                  <tr key={inv.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-mono tabular-nums text-slate-500">
                      {getSequentialSerialNumber(idx)}
                    </td>
                    <td className="px-4 py-2.5 font-medium text-slate-900">{inv.displayName}</td>
                    <td className="px-4 py-2.5 font-mono text-slate-600">{inv.email}</td>
                    <td className="px-4 py-2.5 font-semibold text-teal-800">{inv.role.replace('_', ' ')}</td>
                    <td className="px-4 py-2.5 font-mono text-slate-600">
                      {inv.assignedProjects.includes('ALL') ? 'All Projects' : `${inv.assignedProjects.length} Project(s)`}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => setDeleteInviteTarget(inv)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-rose-700 border border-rose-200 rounded hover:bg-rose-50 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* CREATE / EDIT USER MODAL */}
      <Modal
        open={modalOpen}
        onClose={() => {
          setModalOpen(false);
          setEditUserTarget(null);
        }}
        title={
          editUserTarget
            ? `Edit Access & Granular Permissions: ${editUserTarget.displayName}`
            : 'Create ERP User Login ID & Password'
        }
        maxWidthClass="max-w-3xl"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Full Name *</label>
              <input
                type="text"
                required
                value={formState.displayName}
                onChange={(e) => setFormState({ ...formState, displayName: e.target.value })}
                placeholder="e.g., Tajuddin"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Login ID (Username) {!formState.email.trim() ? '*' : '(Optional)'}
              </label>
              <input
                type="text"
                required={!editUserTarget && !formState.email.trim()}
                value={formState.username}
                onChange={(e) => setFormState({ ...formState, username: e.target.value })}
                placeholder="e.g., tajuddin"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Email (Optional if Login ID given)
              </label>
              <input
                type="email"
                disabled={Boolean(editUserTarget)}
                value={formState.email}
                onChange={(e) => setFormState({ ...formState, email: e.target.value })}
                placeholder={
                  formState.username.trim()
                    ? resolveLoginEmail(formState.username)
                    : 'engineer@company.com'
                }
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono disabled:bg-slate-100"
              />
            </div>

            {!editUserTarget && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Initial Password *
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={formState.password}
                  onChange={(e) => setFormState({ ...formState, password: e.target.value })}
                  placeholder="Min 6 characters"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Role *</label>
              <select
                value={formState.role}
                onChange={(e) => handleRoleChange(e.target.value as UserRole)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                {availableRoles.map((r) => (
                  <option key={r} value={r}>
                    {r.replace('_', ' ')}
                  </option>
                ))}
              </select>
            </div>

            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 pb-2 cursor-pointer">
              <input
                type="checkbox"
                checked={formState.isActive}
                onChange={(e) => setFormState({ ...formState, isActive: e.target.checked })}
              />
              Account Active
            </label>

            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 pb-2 cursor-pointer">
              <input
                type="checkbox"
                checked={formState.mustChangePassword}
                onChange={(e) => setFormState({ ...formState, mustChangePassword: e.target.checked })}
              />
              Require Password Change on Login
            </label>
          </div>

          {/* Granular Module CRUD Matrix */}
          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold text-slate-800">
                Granular Module Permissions Matrix
              </p>
              {formState.role === 'SUPER_ADMIN' ? (
                <span className="text-[11px] text-emerald-700 font-semibold">
                  Full unrestricted permissions across every module are enabled by default for Super Admin.
                </span>
              ) : !roleIsAdmin ? (
                <span className="text-[11px] text-amber-700 font-medium">
                  Edit, Delete, and Manage rights are strictly locked to Admin / Super Admin.
                </span>
              ) : null}
            </div>
            <div className="erp-table-scroll-compact erp-scroll">
              <table className="w-full text-xs text-left border-collapse">
                <thead className="bg-slate-100 text-slate-700 sticky top-0 z-20">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Module</th>
                    {ACTION_COLUMNS.map((col) => (
                      <th key={col.key} className="px-3 py-2 text-center font-semibold">
                        {col.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {GRANULAR_MODULES.map((mod) => {
                    const isSuperRole = formState.role === 'SUPER_ADMIN';
                    const flags = isSuperRole
                      ? { view: true, add: true, edit: true, delete: true, manage: true }
                      : formState.modulePermissions[mod.key] || {
                          view: false,
                          add: false,
                          edit: false,
                          delete: false,
                          manage: false,
                        };
                    const label = ALL_MODULES.find((m) => m.key === mod.key)?.label || mod.label;
                    return (
                      <tr key={mod.key} className="hover:bg-slate-50">
                        <td className="px-3 py-2 font-medium text-slate-800">{label}</td>
                        {ACTION_COLUMNS.map((col) => {
                          const disabled = isSuperRole || Boolean(col.adminOnly && !roleIsAdmin);
                          return (
                            <td key={col.key} className="px-3 py-2 text-center">
                              <input
                                type="checkbox"
                                disabled={disabled}
                                checked={isSuperRole ? true : Boolean(flags[col.key])}
                                onChange={() => toggleMatrixPermission(mod.key, col.key)}
                                className="cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                                aria-label={`${label} ${col.label}`}
                              />
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Project Access */}
          <div className="border border-slate-200 rounded-lg p-3.5 bg-slate-50 space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-slate-800">Project Access Scope</p>
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={formState.role === 'SUPER_ADMIN'}
                  checked={formState.role === 'SUPER_ADMIN' ? true : formState.allProjects}
                  onChange={(e) => setFormState({ ...formState, allProjects: e.target.checked })}
                />
                All Projects
              </label>
            </div>
            {formState.role !== 'SUPER_ADMIN' && !formState.allProjects && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 max-h-36 overflow-y-auto">
                {projects.map((p) => (
                  <label key={p.id} className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={formState.assignedProjects.includes(p.id)}
                      onChange={() => toggleProjectAssign(p.id)}
                    />
                    <span className="font-mono">{p.projectCode}</span> — {p.projectName}
                  </label>
                ))}
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => {
                setModalOpen(false);
                setEditUserTarget(null);
              }}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-xs font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 cursor-pointer disabled:opacity-50"
            >
              {submitting
                ? 'Saving...'
                : editUserTarget
                ? 'Save Access Changes'
                : 'Create User Account'}
            </button>
          </div>
        </form>
      </Modal>

      {/* User Activity Drawer Modal */}
      <Modal
        open={Boolean(activityUserTarget)}
        onClose={() => setActivityUserTarget(null)}
        title={`User Activity Log — ${activityUserTarget?.displayName || ''}`}
        subtitle={activityUserTarget ? `${activityUserTarget.email} · ${activityUserTarget.role.replace('_', ' ')}` : ''}
        maxWidthClass="max-w-3xl"
      >
        <div className="space-y-3 text-xs">
          {userActivityLogs.length === 0 ? (
            <div className="p-8 text-center text-slate-500 border border-dashed border-slate-200 rounded-lg">
              <MailCheck className="w-6 h-6 text-slate-300 mx-auto mb-2" />
              No recorded audit events found for this user.
            </div>
          ) : (
            <div className="erp-table-scroll-compact erp-scroll border border-slate-200 rounded-lg">
              <table className="w-full text-xs text-left border-collapse">
                <thead className="bg-slate-900 text-slate-100 sticky top-0 z-20">
                  <tr>
                    <th className="px-3 py-2 font-semibold">#</th>
                    <th className="px-3 py-2 font-semibold">Timestamp</th>
                    <th className="px-3 py-2 font-semibold">Action</th>
                    <th className="px-3 py-2 font-semibold">Module</th>
                    <th className="px-3 py-2 font-semibold">Ref</th>
                    <th className="px-3 py-2 font-semibold">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {userActivityLogs.map((log, idx) => (
                    <tr key={log.id} className="hover:bg-slate-50">
                      <td className="px-3 py-2 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                        {getSequentialSerialNumber(idx)}
                      </td>
                      <td className="px-3 py-2 font-mono text-slate-500 whitespace-nowrap">
                        {log.timestamp ? formatDateTimeDMY(log.timestamp, '—') : '—'}
                      </td>
                      <td className="px-3 py-2 font-semibold text-teal-800 whitespace-nowrap">{log.action}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{log.moduleName}</td>
                      <td className="px-3 py-2 font-mono text-slate-700 whitespace-nowrap">{log.txRef}</td>
                      <td className="px-3 py-2 text-slate-700">{log.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteInviteTarget)}
        onClose={() => setDeleteInviteTarget(null)}
        onConfirm={handleDeleteInviteConfirm}
        title="Remove Pending User Invite"
        message={`Remove pre-provisioned invite for ${deleteInviteTarget?.email}?`}
        confirmLabel="Remove Invite"
        danger
        loading={submitting}
      />

      <ConfirmDialog
        open={Boolean(deleteUserTarget)}
        onClose={() => setDeleteUserTarget(null)}
        onConfirm={handleDeleteUserConfirm}
        title="Delete User ERP Profile"
        message={`Delete ERP profile and revoke all permissions for ${deleteUserTarget?.displayName} (${deleteUserTarget?.email})?`}
        confirmLabel="Delete Profile"
        danger
        loading={submitting}
      />
    </div>
  );
};
