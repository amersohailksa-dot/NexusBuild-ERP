import React, { useState } from 'react';
import {
  ShieldCheck,
  Layers,
  BarChart3,
  ArrowRight,
  Lock,
  UserCheck,
  Eye,
  EyeOff,
  CheckCircle2,
  BellRing,
  ArrowLeft,
  KeyRound,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { COMPANY_NAME, COMPANY_SUBTITLE, loginLogo } from '../config/branding';

export const LoginPage: React.FC = () => {
  const { signInWithCredentials, requestPasswordAssistance, authError, authLoading } = useAuth();
  const { effectiveTheme } = useTheme();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [resetNote, setResetNote] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [resetMode, setResetMode] = useState(false);
  const [resetSubmitting, setResetSubmitting] = useState(false);
  const [resetMessage, setResetMessage] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const handleCredentialLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setResetMessage(null);
    if (!identifier.trim() || !password) {
      setLocalError('Enter your Super Admin-provided Login ID and password.');
      return;
    }
    try {
      await signInWithCredentials(identifier.trim(), password);
    } catch {
      // authError is already populated in AuthContext
    }
  };

  const handlePasswordResetRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setResetMessage(null);
    if (!identifier.trim()) {
      setLocalError('Enter your Login ID provided by your Super Admin.');
      return;
    }
    setResetSubmitting(true);
    try {
      const res = await requestPasswordAssistance(identifier.trim(), resetNote.trim());
      setResetMessage(
        `Notification sent to Super Admin! Your Super Admin has been alerted that Login ID "${res.loginId}" is requesting a password reset.`
      );
      setResetNote('');
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to send password reset notification.');
    } finally {
      setResetSubmitting(false);
    }
  };

  const activeError = localError || authError;

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-[#081329]">
      {/* Left Architectural Blueprint & Brand Showcase */}
      <div
        className="relative lg:w-[52%] p-8 lg:p-14 flex flex-col justify-between text-white overflow-hidden border-b lg:border-b-0 lg:border-r border-white/15"
        style={{ background: effectiveTheme.loginLeftStyle }}
      >
        {/* Subtle Architectural Blueprint Grid + Radial Illumination */}
        <div className="absolute inset-0 erp-blueprint-grid pointer-events-none" />
        <div
          className="absolute -top-28 -left-24 w-96 h-96 rounded-full pointer-events-none opacity-35 blur-3xl"
          style={{ background: `radial-gradient(circle, ${effectiveTheme.swatches[1]} 0%, transparent 70%)` }}
        />
        <div
          className="absolute bottom-0 right-0 w-[420px] h-[420px] rounded-full pointer-events-none opacity-30 blur-3xl"
          style={{ background: `radial-gradient(circle, ${effectiveTheme.swatches[0]} 0%, transparent 70%)` }}
        />
        <div
          className="absolute top-1/2 left-1/2 w-64 h-64 rounded-full pointer-events-none opacity-20 blur-3xl"
          style={{ background: `radial-gradient(circle, ${effectiveTheme.swatches[4]} 0%, transparent 70%)` }}
        />

        {/* Brand Header — Option 2: Hex Badge (Exclusive to Main Login Page) */}
        <div className="relative z-10 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="erp-logo-plate bg-[#f3f7fc] rounded-2xl px-4 py-3 sm:px-5 sm:py-3.5 shadow-xl shadow-slate-950/35 border border-white/85 inline-flex items-center justify-center max-w-full">
              <img
                src={loginLogo}
                alt={`${COMPANY_NAME} — ${COMPANY_SUBTITLE}`}
                className="w-[240px] sm:w-[310px] lg:w-[340px] h-auto max-w-full object-contain"
              />
            </div>

            <div className={`hidden sm:flex items-center gap-2 text-[11px] font-mono pt-1 shrink-0 ${effectiveTheme.loginBadgeClass}`}>
              <span
                className="w-2 h-2 rounded-sm inline-block"
                style={{ backgroundColor: effectiveTheme.swatches[2] }}
              />
              <span>CLOUD SYNC ACTIVE</span>
            </div>
          </div>

          <div>
            <span className="text-xl font-bold tracking-tight text-white block">
              {COMPANY_NAME}
            </span>
            <span className="text-[11px] font-mono text-sky-200/90 uppercase">
              {COMPANY_SUBTITLE} · PROJECT INVENTORY ERP
            </span>
          </div>
        </div>

        {/* Hero Copy + Isometric Architectural Vector Illustration */}
        <div className="relative z-10 my-10 max-w-xl">
          <div className={`inline-flex items-center gap-2 text-xs font-semibold tracking-wider uppercase mb-3 ${effectiveTheme.loginBadgeClass}`}>
            <span
              className="w-6 h-[2px] inline-block"
              style={{ background: effectiveTheme.headerPrismStyle }}
            />
            Construction &amp; MEP Materials Control
          </div>
          <h1 className="text-3xl lg:text-[38px] font-bold tracking-tight text-white leading-[1.15] [text-wrap:balance]">
            Real-time project inventory,{' '}
            <span className={`text-transparent bg-clip-text bg-gradient-to-r ${effectiveTheme.loginTitleAccentGradient}`}>
              procurement &amp; site control.
            </span>
          </h1>
          <p className="text-sm text-slate-300 mt-4 leading-relaxed max-w-lg">
            Segregated PO-wise and project-wise stock ledgers with automated 15% VAT financials,
            site issue validation, return approvals, document vault, and full audit governance.
          </p>

          {/* Compact Isometric Engineering Wireframe Accent */}
          <div className="mt-7 p-4 rounded-xl bg-white/[0.04] border border-sky-400/20 backdrop-blur-sm flex items-center justify-between gap-4">
            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-white">Authorized Team Access Only</p>
              <p className="text-[11px] text-slate-300 leading-relaxed">
                Sign in strictly with the Login ID and password issued by your Super Admin.
              </p>
            </div>
            <svg
              viewBox="0 0 120 76"
              className="w-24 h-16 shrink-0 hidden sm:block"
              aria-hidden="true"
            >
              <polygon points="60,6 110,24 60,42 10,24" fill="rgba(20,184,166,0.18)" stroke="#2dd4bf" strokeWidth="1.5" />
              <polygon points="10,24 60,42 60,68 10,50" fill="rgba(59,130,246,0.16)" stroke="#60a5fa" strokeWidth="1.5" />
              <polygon points="110,24 60,42 60,68 110,50" fill="rgba(245,158,11,0.16)" stroke="#fbbf24" strokeWidth="1.5" />
              <circle cx="60" cy="42" r="3" fill="#ffffff" />
            </svg>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-5 mt-8 pt-7 border-t border-white/10">
            <div className="space-y-2">
              <div className="w-9 h-9 rounded-lg bg-teal-500/20 border border-teal-400/30 flex items-center justify-center">
                <Layers className="w-4 h-4 text-teal-300" />
              </div>
              <p className="text-sm font-semibold text-white">Multi-Project Ledger</p>
              <p className="text-xs text-slate-300/80 leading-relaxed">
                Isolated inventory per project, PO number, and unit cost.
              </p>
            </div>
            <div className="space-y-2">
              <div className="w-9 h-9 rounded-lg bg-blue-500/20 border border-blue-400/30 flex items-center justify-center">
                <ShieldCheck className="w-4 h-4 text-sky-300" />
              </div>
              <p className="text-sm font-semibold text-white">Strict Role Control</p>
              <p className="text-xs text-slate-300/80 leading-relaxed">
                Super Admin credential control and zero negative stock.
              </p>
            </div>
            <div className="space-y-2">
              <div className="w-9 h-9 rounded-lg bg-amber-500/20 border border-amber-400/30 flex items-center justify-center">
                <BarChart3 className="w-4 h-4 text-amber-300" />
              </div>
              <p className="text-sm font-semibold text-white">15 Live ERP Reports</p>
              <p className="text-xs text-slate-300/80 leading-relaxed">
                One-click Excel exports &amp; cloud PO/DN document vault.
              </p>
            </div>
          </div>
        </div>

        <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400 pt-4 border-t border-white/10">
          <span>{COMPANY_NAME} · Project Inventory ERP</span>
          <span className="font-mono text-[11px] text-sky-300/80">Cloud Firestore · Real-Time Ledger</span>
        </div>
      </div>

      {/* Right Sign-In Panel */}
      <div className="lg:w-[48%] erp-studio-canvas flex items-center justify-center p-6 sm:p-10 lg:p-16">
        <div className={`w-full max-w-md rounded-2xl shadow-xl overflow-hidden ${effectiveTheme.cardClass}`}>
          <div className="h-1.5 w-full" style={{ background: effectiveTheme.headerPrismStyle }} />

          <div className="p-8">
            <div className="flex items-center gap-3 mb-5">
              <div
                className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 text-white shadow-sm"
                style={{
                  background: resetMode
                    ? 'linear-gradient(135deg, #f59e0b, #ea580c)'
                    : effectiveTheme.headerPrismStyle,
                }}
              >
                {resetMode ? <BellRing className="w-5 h-5" /> : <KeyRound className="w-5 h-5" />}
              </div>
              <div>
                <h2 className="text-xl font-bold text-slate-900">
                  {resetMode ? 'Request Password Reset' : `Sign in to ${COMPANY_NAME}`}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {resetMode
                    ? 'Notify your Super Admin to reset your account password.'
                    : 'Enter your Super Admin-provided Login ID and password.'}
                </p>
              </div>
            </div>

            {activeError && (
              <div className="mb-4 p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 leading-relaxed">
                {activeError}
              </div>
            )}

            {resetMessage && (
              <div className="mb-4 p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-start gap-2.5 leading-relaxed">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <span>{resetMessage}</span>
              </div>
            )}

            {resetMode ? (
              <form onSubmit={handlePasswordResetRequest} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Assigned Login ID *
                  </label>
                  <div className="relative">
                    <UserCheck className="w-4 h-4 text-amber-600 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      required
                      autoComplete="username"
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                      placeholder="e.g., tajuddin or user@company.com"
                      className="w-full pl-9 pr-3 py-2.5 text-xs border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-amber-500"
                    />
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Only verified active Login IDs can trigger a Super Admin notification.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Optional Message for Super Admin
                  </label>
                  <textarea
                    rows={2}
                    maxLength={250}
                    value={resetNote}
                    onChange={(e) => setResetNote(e.target.value)}
                    placeholder="Optional: e.g., Site store laptop reset, call ext 204"
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-amber-500 resize-none"
                  />
                </div>

                <button
                  type="submit"
                  disabled={resetSubmitting}
                  className="w-full flex items-center justify-center gap-2 px-5 py-2.5 bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-600 hover:to-orange-700 text-white text-sm font-semibold rounded-xl shadow-sm transition-all cursor-pointer disabled:opacity-60"
                >
                  <BellRing className="w-4 h-4" />
                  <span>{resetSubmitting ? 'Verifying & Notifying...' : 'Notify Super Admin'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setResetMode(false);
                    setLocalError(null);
                    setResetMessage(null);
                  }}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2 text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Back to Sign In
                </button>
              </form>
            ) : (
              <form onSubmit={handleCredentialLogin} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Login ID
                  </label>
                  <div className="relative">
                    <UserCheck className="w-4 h-4 text-teal-600 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      autoComplete="username"
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                      placeholder="Enter your Super Admin-issued Login ID"
                      className="w-full pl-9 pr-3 py-2.5 text-xs border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-600 focus:border-teal-600"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-xs font-semibold text-slate-700">Password</label>
                    <button
                      type="button"
                      onClick={() => {
                        setResetMode(true);
                        setLocalError(null);
                        setResetMessage(null);
                      }}
                      className="text-[11px] font-semibold text-blue-700 hover:text-teal-700 hover:underline cursor-pointer"
                    >
                      Forgot password?
                    </button>
                  </div>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-blue-600 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter your password"
                      className="w-full pl-9 pr-9 py-2.5 text-xs border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-600 focus:border-teal-600"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((s) => !s)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={authLoading}
                  className={`w-full flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-xl transition-all cursor-pointer disabled:opacity-60 ${effectiveTheme.primaryBtnClass}`}
                >
                  <span>{authLoading ? 'Authenticating...' : 'Sign In to Workspace'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>
            )}

            <div className="mt-6 pt-5 border-t border-slate-200/80 text-[11px] text-slate-500 space-y-1.5">
              <p className="font-medium text-slate-700">
                Private Internal ERP · Credential-Only Access
              </p>
              <p>
                Accounts are provisioned exclusively by your Super Admin. Use Forgot Password above to send an instant reset alert.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
