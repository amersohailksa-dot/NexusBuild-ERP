import React, { useEffect, useState } from 'react';
import { ShieldAlert, LogOut, KeyRound } from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ToastProvider, useToast } from './components/ui/Toast';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ThemeProvider, useTheme } from './context/ThemeContext';
import { DateFormatProvider } from './context/DateFormatContext';
import { ErpDataProvider } from './context/ErpDataContext';
import { Layout } from './components/Layout';
import { LoginPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { StockUpdatePage } from './pages/StockUpdatePage';
import { StockOutPage } from './pages/StockOutPage';
import { InventoryListPage } from './pages/InventoryListPage';
import { GlobalSearchPage } from './pages/GlobalSearchPage';
import { DocumentsPage } from './pages/DocumentsPage';
import { ReportsPage } from './pages/ReportsPage';
import { AuditLogPage } from './pages/AuditLogPage';
import { UserManagementPage } from './pages/UserManagementPage';
import { SettingsPage } from './pages/SettingsPage';
import { SuppliersPage } from './pages/SuppliersPage';
import { ALL_MODULES, ModuleKey, NavFilterState } from './types/erp';
import { APP_TITLE, COMPANY_NAME, applicationLogo } from './config/branding';

const ForcePasswordChangeScreen: React.FC = () => {
  const { profile, completeOwnPasswordChange, logout } = useAuth();
  const { effectiveTheme } = useTheme();
  const { showToast } = useToast();
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (newPassword.length < 6) {
      setError('New password must be at least 6 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Password confirmation does not match.');
      return;
    }
    setSubmitting(true);
    try {
      await completeOwnPasswordChange(newPassword);
      showToast('success', 'Password Updated', 'Your permanent ERP password has been saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update password.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen erp-studio-canvas flex items-center justify-center p-6">
      <div className={`max-w-md w-full rounded-xl shadow-xl overflow-hidden ${effectiveTheme.cardClass}`}>
        <div className="h-1.5 w-full" style={{ background: effectiveTheme.headerPrismStyle }} />
        <div className="p-8 space-y-5">
          <div className="erp-logo-plate bg-white rounded-xl px-3 py-2 border border-slate-200 inline-flex items-center justify-center">
            <img src={applicationLogo} alt={COMPANY_NAME} className="h-9 w-auto object-contain" />
          </div>
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-gradient-to-br from-teal-500 to-blue-600 flex items-center justify-center shadow-sm">
              <KeyRound className="w-5 h-5 text-white" />
            </div>
            <div>
              <h1 className="text-base font-bold text-slate-900">Set Your New ERP Password</h1>
              <p className="text-xs text-slate-500">Login ID: {profile?.username || profile?.email}</p>
            </div>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            For security, please replace your temporary initial password before accessing {APP_TITLE} modules.
          </p>
          {error && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-800">
              {error}
            </div>
          )}
          <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
            <div>
              <label className="block font-medium text-slate-700 mb-1">New Password (min 6 characters)</label>
              <input
                type="password"
                required
                minLength={6}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full px-3 py-2.5 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Confirm New Password</label>
              <input
                type="password"
                required
                minLength={6}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-full px-3 py-2.5 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>
            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                onClick={logout}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>
              <button
                type="submit"
                disabled={submitting}
                className={`px-4 py-2.5 text-xs font-semibold rounded-lg cursor-pointer disabled:opacity-50 ${effectiveTheme.primaryBtnClass}`}
              >
                {submitting ? 'Updating...' : 'Update Password & Enter ERP'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};

const ErpShell: React.FC = () => {
  const { firebaseUser, profile, authLoading, logout, hasModuleAccess } = useAuth();
  const { effectiveTheme } = useTheme();
  const [activeModule, setActiveModule] = useState<ModuleKey>('dashboard');
  const [navFilter, setNavFilter] = useState<NavFilterState | undefined>(undefined);
  const [navCounter, setNavCounter] = useState(0);

  const handleNavigate = (module: ModuleKey, filterOrQuery?: NavFilterState | string) => {
    if (typeof filterOrQuery === 'string') {
      setNavFilter({ searchQuery: filterOrQuery });
    } else {
      setNavFilter(filterOrQuery);
    }
    setNavCounter((c) => c + 1);
    setActiveModule(module);
  };

  useEffect(() => {
    if (profile && profile.isActive && !hasModuleAccess(activeModule)) {
      const firstPermitted = ALL_MODULES.find((m) => hasModuleAccess(m.key));
      if (firstPermitted) setActiveModule(firstPermitted.key);
    }
  }, [profile, activeModule]);

  if (authLoading) {
    return (
      <div className="min-h-screen erp-studio-canvas flex items-center justify-center p-6">
        <div className="text-center space-y-3">
          <div className="erp-logo-plate bg-white rounded-xl px-4 py-2 shadow-sm border border-slate-200 inline-flex items-center justify-center">
            <img src={applicationLogo} alt={COMPANY_NAME} className="h-10 w-auto object-contain" />
          </div>
          <div className="w-8 h-8 border-2 border-cyan-200 border-t-blue-600 rounded-full animate-spin mx-auto" />
          <p className={`text-xs font-medium ${effectiveTheme.isDarkSurface ? 'text-slate-200' : 'text-slate-600'}`}>
            Connecting to {APP_TITLE}...
          </p>
        </div>
      </div>
    );
  }

  if (!firebaseUser || !profile) {
    return <LoginPage />;
  }

  if (!profile.isActive) {
    return (
      <div className="min-h-screen erp-studio-canvas flex items-center justify-center p-6">
        <div className={`max-w-md w-full rounded-xl shadow-lg overflow-hidden ${effectiveTheme.cardClass}`}>
          <div className="h-1.5 w-full" style={{ background: effectiveTheme.headerPrismStyle }} />
          <div className="p-8 text-center space-y-4">
            <ShieldAlert className="w-10 h-10 text-rose-600 mx-auto" />
            <h1 className={`text-lg font-bold ${effectiveTheme.isDarkSurface ? 'text-white' : 'text-slate-900'}`}>Account Deactivated</h1>
            <p className={`text-sm ${effectiveTheme.isDarkSurface ? 'text-slate-300' : 'text-slate-600'}`}>
              Your ERP account ({profile.username || profile.email}) is currently inactive. Contact your Super Admin to restore access.
            </p>
            <button
              type="button"
              onClick={logout}
              className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg cursor-pointer ${effectiveTheme.primaryBtnClass}`}
            >
              <LogOut className="w-4 h-4" />
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (profile.mustChangePassword) {
    return <ForcePasswordChangeScreen />;
  }

  return (
    <ErpDataProvider>
      <Layout activeModule={activeModule} onSelectModule={(mod) => handleNavigate(mod)}>
        {activeModule === 'dashboard' && <DashboardPage onNavigate={handleNavigate} />}
        {activeModule === 'stockUpdate' && (
          <StockUpdatePage initialFilter={navFilter} filterKey={navCounter} />
        )}
        {activeModule === 'stockOut' && (
          <StockOutPage initialFilter={navFilter} filterKey={navCounter} />
        )}
        {activeModule === 'inventoryList' && (
          <InventoryListPage initialFilter={navFilter} filterKey={navCounter} />
        )}
        {activeModule === 'suppliers' && (
          <SuppliersPage onNavigate={(mod, filter) => handleNavigate(mod, filter)} />
        )}
        {activeModule === 'globalSearch' && (
          <GlobalSearchPage
            initialQuery={navFilter?.searchQuery || ''}
            onNavigate={(mod, filter) => handleNavigate(mod, filter)}
          />
        )}
        {activeModule === 'documents' && (
          <DocumentsPage
            initialFilter={navFilter}
            filterKey={navCounter}
            onNavigate={(mod, filter) => handleNavigate(mod, filter)}
          />
        )}
        {activeModule === 'reports' && (
          <ReportsPage initialFilter={navFilter} filterKey={navCounter} />
        )}
        {activeModule === 'auditLog' && (
          <AuditLogPage initialFilter={navFilter} filterKey={navCounter} />
        )}
        {activeModule === 'userManagement' && <UserManagementPage />}
        {activeModule === 'settings' && <SettingsPage />}
      </Layout>
    </ErpDataProvider>
  );
};

export default function App() {
  return (
    <ErrorBoundary>
      <ToastProvider>
        <AuthProvider>
          <DateFormatProvider>
            <ThemeProvider>
              <ErpShell />
            </ThemeProvider>
          </DateFormatProvider>
        </AuthProvider>
      </ToastProvider>
    </ErrorBoundary>
  );
}
