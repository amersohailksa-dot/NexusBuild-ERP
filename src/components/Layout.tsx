import React, { useEffect, useRef, useState } from 'react';
import {
  LayoutDashboard,
  PackagePlus,
  PackageMinus,
  Boxes,
  FileBarChart2,
  History,
  Users,
  Settings,
  LogOut,
  Menu,
  X,
  ChevronDown,
  Search,
  FolderOpen,
  ArrowLeft,
  Bell,
  Check,
  XCircle,
  KeyRound,
  Palette,
  Sparkles,
  Truck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useErpData } from '../context/ErpDataContext';
import { useTheme } from '../context/ThemeContext';
import { useDateFormat } from '../context/DateFormatContext';
import { ERP_THEMES } from '../config/themes';
import { APP_SHORT_TITLE, COMPANY_NAME, applicationLogo } from '../config/branding';
import { ModuleKey } from '../types/erp';
import { updatePasswordResetRequestStatus } from '../services/erpService';
import { useToast } from './ui/Toast';
import { formatDateTimeDMY, safeEmailId } from '../utils/formatters';

interface LayoutProps {
  activeModule: ModuleKey;
  onSelectModule: (module: ModuleKey) => void;
  children: React.ReactNode;
}

const NAV_ITEMS: {
  key: ModuleKey;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  accentColor: string;
  activeBg: string;
}[] = [
  { key: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, accentColor: 'text-teal-400', activeBg: 'from-teal-600 to-cyan-600' },
  { key: 'stockUpdate', label: 'Stock Update', icon: PackagePlus, accentColor: 'text-emerald-400', activeBg: 'from-emerald-600 to-teal-600' },
  { key: 'stockOut', label: 'Stock Out', icon: PackageMinus, accentColor: 'text-amber-400', activeBg: 'from-amber-600 to-orange-600' },
  { key: 'inventoryList', label: 'Inventory List', icon: Boxes, accentColor: 'text-sky-400', activeBg: 'from-blue-600 to-cyan-600' },
  { key: 'suppliers', label: 'Suppliers & Vendors', icon: Truck, accentColor: 'text-indigo-400', activeBg: 'from-indigo-600 to-blue-600' },
  { key: 'globalSearch', label: 'Advanced Search', icon: Search, accentColor: 'text-cyan-400', activeBg: 'from-cyan-600 to-blue-600' },
  { key: 'documents', label: 'Document Center', icon: FolderOpen, accentColor: 'text-indigo-400', activeBg: 'from-indigo-600 to-blue-600' },
  { key: 'reports', label: 'Reports', icon: FileBarChart2, accentColor: 'text-violet-400', activeBg: 'from-violet-600 to-indigo-600' },
  { key: 'auditLog', label: 'Audit Log', icon: History, accentColor: 'text-rose-400', activeBg: 'from-rose-600 to-orange-600' },
  { key: 'userManagement', label: 'User Management', icon: Users, accentColor: 'text-blue-400', activeBg: 'from-blue-600 to-indigo-600' },
  { key: 'settings', label: 'Settings', icon: Settings, accentColor: 'text-amber-300', activeBg: 'from-slate-700 to-blue-700' },
];

export const Layout: React.FC<LayoutProps> = ({ activeModule, onSelectModule, children }) => {
  const { profile, actorInfo, logout, hasModuleAccess, isSuperAdmin } = useAuth();
  const {
    accessibleProjects,
    selectedProjectId,
    setSelectedProjectId,
    canViewAllProjects,
    effectiveSettings,
    pendingPasswordRequests,
    users,
  } = useErpData();
  const { showToast } = useToast();
  const {
    effectiveTheme,
    savedThemeId,
    previewThemeId,
    hasPendingChanges,
    cancelPreview,
    applyTheme,
    applyingTheme,
  } = useTheme();
  useDateFormat();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [busyReqId, setBusyReqId] = useState<string | null>(null);
  const notifRef = useRef<HTMLDivElement>(null);

  const handleApplyPreview = async () => {
    if (!isSuperAdmin) return;
    const targetId = previewThemeId || savedThemeId;
    try {
      await applyTheme(targetId);
      showToast(
        'success',
        'Theme Saved Globally',
        `${ERP_THEMES[targetId].name} is now live across all users and devices.`
      );
    } catch (err) {
      showToast('error', 'Theme Save Failed', err instanceof Error ? err.message : 'Unable to apply theme');
    }
  };

  useEffect(() => {
    if (!notifOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [notifOpen]);

  const visibleNav = NAV_ITEMS.filter((item) => hasModuleAccess(item.key));
  const currentNav = NAV_ITEMS.find((i) => i.key === activeModule);
  const selectedProject = accessibleProjects.find((p) => p.id === selectedProjectId);

  const handleNavClick = (key: ModuleKey) => {
    onSelectModule(key);
    setMobileMenuOpen(false);
  };

  const findMatchedUser = (loginId: string, loginKey: string) => {
    const cleanLower = loginId.trim().toLowerCase();
    return users.find(
      (u) =>
        u.email.toLowerCase() === cleanLower ||
        (u.username || '').toLowerCase() === cleanLower ||
        safeEmailId(u.email) === loginKey ||
        (u.username ? safeEmailId(u.username) === loginKey : false)
    );
  };

  const handleRequestAction = async (reqId: string, status: 'Resolved' | 'Dismissed') => {
    if (!profile) return;
    setBusyReqId(reqId);
    try {
      await updatePasswordResetRequestStatus(
        actorInfo || { uid: profile.uid, displayName: profile.displayName, email: profile.email },
        reqId,
        status
      );
      showToast('success', `Request ${status}`, `Password reset request marked as ${status}.`);
    } catch (err) {
      showToast('error', 'Action Failed', err instanceof Error ? err.message : 'Unable to update request');
    } finally {
      setBusyReqId(null);
    }
  };

  return (
    <div className={`min-h-screen flex erp-studio-canvas ${effectiveTheme.isDarkSurface ? 'text-slate-100' : 'text-slate-900'}`}>
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-[#081329]/60 backdrop-blur-[1px] lg:hidden no-print"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Multi-Theme Architectural Sidebar */}
      <aside
        style={effectiveTheme.sidebarInlineStyle}
        className={`relative fixed lg:sticky top-0 left-0 z-40 h-screen w-[260px] ${effectiveTheme.sidebarBgClass} text-slate-100 flex flex-col shrink-0 transition-transform duration-200 border-r ${effectiveTheme.sidebarBorderClass} no-print overflow-hidden ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div
          className="absolute inset-0 erp-blueprint-grid pointer-events-none"
          style={{ opacity: effectiveTheme.sidebarPatternOpacity }}
        />

        <div className="relative z-10 px-4 py-3.5 flex items-center justify-between gap-2 border-b border-white/10">
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className={`erp-logo-plate w-full rounded-xl px-3 py-1.5 flex items-center justify-center overflow-hidden ${effectiveTheme.sidebarLogoBadgeClass}`}>
              <img
                src={applicationLogo}
                alt={COMPANY_NAME}
                className="h-10 w-auto max-w-full object-contain"
              />
            </div>
            <div className="flex items-center justify-between gap-2 px-0.5">
              <span className="font-semibold text-[11px] tracking-tight text-white truncate">
                {effectiveSettings.companyName}
              </span>
              <span className={`text-[9px] font-mono uppercase shrink-0 ${effectiveTheme.sidebarSubtitleClass}`}>
                {APP_SHORT_TITLE}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden p-1 text-slate-400 hover:text-white cursor-pointer self-start shrink-0"
            aria-label="Close navigation menu"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="relative z-10 flex-1 overflow-y-auto px-3 py-4 space-y-1">
          {visibleNav.map((item) => {
            const Icon = item.icon;
            const active = activeModule === item.key;
            const showPwdCount = item.key === 'userManagement' && isSuperAdmin && pendingPasswordRequests.length > 0;
            const activeGradient = effectiveTheme.navActiveBg[item.key] || item.activeBg;
            const inactiveIconColor = effectiveTheme.navIconColor[item.key] || item.accentColor;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => handleNavClick(item.key)}
                style={active ? effectiveTheme.navActiveInlineStyle : undefined}
                className={`w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-all whitespace-nowrap cursor-pointer ${
                  active
                    ? `bg-gradient-to-r ${activeGradient} text-white shadow-md shadow-slate-950/30`
                    : 'text-slate-300 hover:bg-white/[0.08] hover:text-white'
                }`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-white' : inactiveIconColor}`} />
                  <span className="truncate">{item.label}</span>
                </span>
                {showPwdCount && (
                  <span className="px-1.5 py-0.5 text-[10px] font-mono font-bold bg-amber-400 text-slate-950 rounded">
                    {pendingPasswordRequests.length}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="relative z-10 p-4 border-t border-white/10 bg-black/25 space-y-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className="w-8 h-8 rounded-lg flex items-center justify-center text-xs font-bold text-white shrink-0 shadow-sm"
              style={{ background: effectiveTheme.headerPrismStyle }}
            >
              {(profile?.displayName || 'U').slice(0, 2).toUpperCase()}
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-white truncate">{profile?.displayName}</p>
              <p className="text-[11px] text-sky-200/80 truncate mt-0.5">
                {profile?.role.replace('_', ' ')} · {effectiveSettings.currencySymbol}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={logout}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-xs font-medium text-slate-200 bg-white/[0.08] hover:bg-rose-600/90 hover:text-white transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Prismatic Hairline + Header */}
        <header className={`sticky top-0 z-30 no-print ${effectiveTheme.headerBgClass}`}>
          <div className="h-[3px] w-full" style={{ background: effectiveTheme.headerPrismStyle }} />
          <div className="h-[62px] px-4 lg:px-6 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className={`lg:hidden p-2 rounded-lg cursor-pointer ${
                  effectiveTheme.isDarkSurface
                    ? 'text-slate-300 hover:text-white hover:bg-white/10'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                }`}
                aria-label="Open navigation menu"
              >
                <Menu className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={() => handleNavClick('dashboard')}
                className="erp-logo-plate hidden sm:inline-flex items-center bg-white rounded-lg px-2 py-1 border border-slate-200/80 shadow-xs shrink-0 cursor-pointer"
                title={effectiveSettings.companyName}
              >
                <img
                  src={applicationLogo}
                  alt={effectiveSettings.companyName}
                  className="h-7 w-auto object-contain"
                />
              </button>
              <div className="min-w-0">
                <div className={`flex items-center gap-2 text-xs ${effectiveTheme.isDarkSurface ? 'text-slate-400' : 'text-slate-500'}`}>
                  <span className={`truncate max-w-[160px] sm:max-w-none font-medium ${effectiveTheme.isDarkSurface ? 'text-slate-300' : 'text-slate-600'}`}>
                    {effectiveSettings.companyName}
                  </span>
                  <span aria-hidden="true">/</span>
                  {activeModule !== 'dashboard' && hasModuleAccess('dashboard') && (
                    <>
                      <button
                        type="button"
                        onClick={() => handleNavClick('dashboard')}
                        className={`hover:underline font-medium cursor-pointer whitespace-nowrap ${
                          effectiveTheme.isDarkSurface ? 'text-cyan-300 hover:text-cyan-200' : 'text-blue-700 hover:text-teal-700'
                        }`}
                      >
                        Dashboard
                      </button>
                      <span aria-hidden="true">/</span>
                    </>
                  )}
                  <span className={`font-semibold whitespace-nowrap ${effectiveTheme.isDarkSurface ? 'text-white' : 'text-slate-900'}`}>
                    {currentNav?.label || 'Dashboard'}
                  </span>
                </div>
                <div className="flex items-center gap-2.5">
                  <h1 className={`text-base font-bold truncate ${effectiveTheme.isDarkSurface ? 'text-white' : 'text-slate-900'}`}>
                    {currentNav?.label || 'Dashboard'}
                  </h1>
                  {selectedProject ? (
                    <span className={`hidden sm:inline-block text-[11px] font-mono font-semibold px-2 py-0.5 rounded-md border ${
                      effectiveTheme.isDarkSurface
                        ? 'text-cyan-200 bg-cyan-500/15 border-cyan-400/35'
                        : 'text-blue-800 bg-blue-50 border-blue-200'
                    }`}>
                      {selectedProject.projectCode}
                    </span>
                  ) : (
                    canViewAllProjects && (
                      <span className={`hidden sm:inline-block text-[11px] font-semibold px-2 py-0.5 rounded-md border ${
                        effectiveTheme.isDarkSurface
                          ? 'text-lime-200 bg-lime-500/15 border-lime-400/35'
                          : 'text-teal-800 bg-teal-50 border-teal-200'
                      }`}>
                        All Projects
                      </span>
                    )
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              {/* Super Admin Live Password Reset Notification Bell */}
              {isSuperAdmin && (
                <div className="relative" ref={notifRef}>
                  <button
                    type="button"
                    onClick={() => setNotifOpen((o) => !o)}
                    className={`relative inline-flex items-center justify-center w-9 h-9 rounded-xl border transition-colors cursor-pointer ${
                      pendingPasswordRequests.length > 0
                        ? 'bg-amber-50 border-amber-300 text-amber-800 hover:bg-amber-100'
                        : 'bg-slate-50 border-slate-300 text-slate-600 hover:bg-slate-100'
                    }`}
                    title="Password Reset Requests"
                    aria-label="Password Reset Notifications"
                  >
                    <Bell className="w-4 h-4" />
                    {pendingPasswordRequests.length > 0 && (
                      <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-md bg-rose-600 text-white text-[10px] font-mono font-bold flex items-center justify-center shadow-sm">
                        {pendingPasswordRequests.length}
                      </span>
                    )}
                  </button>

                  {notifOpen && (
                    <div className="absolute right-0 mt-2 w-80 sm:w-96 bg-white border border-slate-200 rounded-xl shadow-2xl overflow-hidden z-50">
                      <div className="h-1 w-full bg-gradient-to-r from-amber-500 via-rose-500 to-blue-600" />
                      <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <KeyRound className="w-4 h-4 text-amber-600" />
                          <span className="text-xs font-bold text-slate-900">
                            Password Reset Alerts ({pendingPasswordRequests.length})
                          </span>
                        </div>
                        {hasModuleAccess('userManagement') && (
                          <button
                            type="button"
                            onClick={() => {
                              setNotifOpen(false);
                              handleNavClick('userManagement');
                            }}
                            className="text-[11px] font-semibold text-blue-700 hover:underline cursor-pointer"
                          >
                            Open User Management
                          </button>
                        )}
                      </div>

                      <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
                        {pendingPasswordRequests.length === 0 ? (
                          <div className="p-6 text-center text-xs text-slate-500">
                            No pending password reset requests from users.
                          </div>
                        ) : (
                          pendingPasswordRequests.map((req) => {
                            const matched = findMatchedUser(req.loginId, req.loginKey);
                            return (
                              <div key={req.id} className="p-3.5 space-y-2 hover:bg-amber-50/40">
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <p className="text-xs font-semibold text-slate-900">
                                      User ID <span className="font-mono text-rose-700">"{req.loginId}"</span> is asking for password
                                    </p>
                                    {matched && (
                                      <p className="text-[11px] text-slate-600 mt-0.5">
                                        {matched.displayName} · {matched.role.replace('_', ' ')}
                                      </p>
                                    )}
                                    {req.note && (
                                      <p className="text-[11px] text-slate-500 italic mt-0.5 break-words">
                                        Note: {req.note}
                                      </p>
                                    )}
                                    <p className="text-[10px] font-mono text-slate-400 mt-1">
                                      {req.requestedAt ? formatDateTimeDMY(req.requestedAt, 'Just now') : 'Just now'}
                                    </p>
                                  </div>
                                </div>
                                <div className="flex items-center gap-2 pt-1">
                                  <button
                                    type="button"
                                    disabled={busyReqId === req.id}
                                    onClick={() => handleRequestAction(req.id, 'Resolved')}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 cursor-pointer disabled:opacity-50"
                                  >
                                    <Check className="w-3 h-3" />
                                    Mark Resolved
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busyReqId === req.id}
                                    onClick={() => handleRequestAction(req.id, 'Dismissed')}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-600 bg-slate-50 border border-slate-200 rounded-lg hover:bg-slate-100 cursor-pointer disabled:opacity-50"
                                  >
                                    <XCircle className="w-3 h-3" />
                                    Dismiss
                                  </button>
                                </div>
                              </div>
                            );
                          })
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {activeModule !== 'dashboard' && hasModuleAccess('dashboard') && (
                <button
                  type="button"
                  onClick={() => handleNavClick('dashboard')}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-xl hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                  title="Back to Dashboard"
                >
                  <ArrowLeft className="w-3.5 h-3.5 text-teal-600" />
                  <span className="hidden md:inline">Back to Dashboard</span>
                </button>
              )}

              {hasModuleAccess('globalSearch') && activeModule !== 'globalSearch' && (
                <button
                  type="button"
                  onClick={() => onSelectModule('globalSearch')}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-xl cursor-pointer whitespace-nowrap ${effectiveTheme.secondaryAccentBtnClass}`}
                  title="Advanced Global Search"
                >
                  <Search className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Search ERP</span>
                </button>
              )}

              <div className="relative">
                <select
                  value={selectedProjectId}
                  onChange={(e) => setSelectedProjectId(e.target.value)}
                  aria-label="Active Project Scope"
                  className="appearance-none bg-slate-50 border border-slate-300 rounded-xl pl-3 pr-8 py-2 text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600 max-w-[200px] sm:max-w-[260px] truncate cursor-pointer"
                >
                  {canViewAllProjects && <option value="ALL">All Projects (Consolidated)</option>}
                  {accessibleProjects.length === 0 && !canViewAllProjects && (
                    <option value="">No Assigned Projects</option>
                  )}
                  {accessibleProjects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.projectCode} — {p.projectName}
                    </option>
                  ))}
                </select>
                <ChevronDown className="w-3.5 h-3.5 text-slate-500 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              </div>

              {selectedProject && (
                <span className={`hidden xl:inline-block text-xs whitespace-nowrap ${effectiveTheme.isDarkSurface ? 'text-slate-300' : 'text-slate-500'}`}>
                  PM: {selectedProject.projectManager}
                </span>
              )}
            </div>
          </div>

          {/* SuperAdmin-Exclusive Live Theme Preview Banner */}
          {isSuperAdmin && (previewThemeId !== null || hasPendingChanges) && (
            <div
              style={effectiveTheme.hasCustomColors ? { background: effectiveTheme.headerPrismStyle } : undefined}
              className={`px-4 lg:px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-xs ${effectiveTheme.previewBannerClass}`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <Palette className="w-4 h-4 shrink-0" />
                <span className="font-semibold">
                  SuperAdmin Live Preview: {ERP_THEMES[previewThemeId || savedThemeId]?.name}
                  {effectiveTheme.hasCustomColors ? ' (Custom Colors)' : ''}
                </span>
                <span className="hidden sm:inline opacity-90">
                  (Saved global theme: {ERP_THEMES[savedThemeId]?.name} — not yet applied to other users)
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {activeModule !== 'settings' && hasModuleAccess('settings') && (
                  <button
                    type="button"
                    onClick={() => handleNavClick('settings')}
                    className="px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-white font-medium cursor-pointer"
                  >
                    Theme Studio
                  </button>
                )}
                <button
                  type="button"
                  onClick={cancelPreview}
                  disabled={applyingTheme}
                  className="px-3 py-1 rounded-lg bg-black/25 hover:bg-black/40 text-white font-medium cursor-pointer disabled:opacity-50"
                >
                  Cancel Preview
                </button>
                <button
                  type="button"
                  onClick={handleApplyPreview}
                  disabled={applyingTheme}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-white text-slate-900 hover:bg-slate-100 font-semibold shadow-sm cursor-pointer disabled:opacity-50"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {applyingTheme ? 'Applying...' : 'Apply Theme Permanently'}
                </button>
              </div>
            </div>
          )}
        </header>

        <main className="flex-1 p-4 lg:p-6 max-w-[1600px] w-full mx-auto">{children}</main>

        <footer
          className={`mt-auto px-4 lg:px-6 py-3 border-t flex flex-wrap items-center justify-between gap-3 text-xs no-print ${
            effectiveTheme.isDarkSurface
              ? 'border-white/10 text-slate-400 bg-black/15'
              : 'border-slate-200/80 text-slate-500 bg-white/50'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="erp-logo-plate inline-flex items-center bg-white rounded-md px-2 py-0.5 border border-slate-200/80 shrink-0">
              <img
                src={applicationLogo}
                alt={effectiveSettings.companyName}
                className="h-5 w-auto object-contain"
              />
            </span>
            <span className="font-medium truncate">
              {effectiveSettings.companyName} · {APP_SHORT_TITLE}
            </span>
          </div>
          <span className="text-[11px]">
            © {new Date().getFullYear()} {effectiveSettings.companyName}. All rights reserved.
          </span>
        </footer>
      </div>
    </div>
  );
};
