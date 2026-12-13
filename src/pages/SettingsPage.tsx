import React, { useEffect, useMemo, useState } from 'react';
import {
  Plus,
  Pencil,
  Save,
  X,
  Database,
  Building2,
  Trash2,
  Sliders,
  HardDrive,
  Palette,
  Eye,
  CheckCircle2,
  Sparkles,
  RotateCcw,
  Calendar,
  Lock,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useErpData } from '../context/ErpDataContext';
import { useTheme } from '../context/ThemeContext';
import { useDateFormat } from '../context/DateFormatContext';
import {
  ERP_THEMES,
  THEME_COLOR_FIELDS,
  isValidHexColor,
} from '../config/themes';
import { resolveCompanyName } from '../config/branding';
import { ErpDateFormat, ErpThemeId, Project, ProjectStatus, ThemeCustomColors } from '../types/erp';
import {
  createProject,
  updateProject,
  updateProjectStatus,
  deleteProject,
  getDefaultProjectSetting,
  saveProjectSettings,
  saveSystemSettings,
  seedSampleMepOperationalData,
  syncSuppliersFromSettingsNames,
} from '../services/erpService';
import { Modal } from '../components/ui/Modal';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { formatFileSize } from '../components/ui/DocumentPreviewModal';
import { useToast } from '../components/ui/Toast';
import { computeDocumentStorageSummary } from '../utils/documentStats';
import { getSequentialSerialNumber } from '../utils/sequentialNumbering';
import {
  DATE_FORMAT_OPTIONS,
  DEFAULT_ERP_DATE_FORMAT,
  formatDateDMY,
  getTodayISO,
} from '../utils/formatters';

export const SettingsPage: React.FC = () => {
  const { actorInfo, isSuperAdmin, isAdmin, canEditInModule, canManageInModule } = useAuth();
  const {
    savedThemeId,
    previewThemeId,
    effectiveTheme,
    resolvedThemeList,
    hasPendingChanges,
    appearanceMeta,
    applyingTheme,
    startPreview,
    updatePreviewColor,
    resetThemeColors,
    cancelPreview,
    applyTheme,
  } = useTheme();
  const {
    dateFormat,
    dateFormatMeta,
    dateFormatMetaDoc,
    savingDateFormat,
    updateDateFormat,
  } = useDateFormat();
  const [selectedDateFormatDraft, setSelectedDateFormatDraft] = useState<ErpDateFormat>(dateFormat);
  const [hexDrafts, setHexDrafts] = useState<Partial<Record<keyof ThemeCustomColors, string>>>({});
  const {
    projects,
    accessibleProjects,
    selectedProjectId,
    systemSettings,
    activeProjectSetting,
    documents,
    scopedAuditLogs,
    suppliers,
  } = useErpData();
  const { showToast } = useToast();
  const canModifySettings = isSuperAdmin || (isAdmin && (canEditInModule('settings') || canManageInModule('settings')));

  const storageSummary = useMemo(() => {
    const map = new Map(accessibleProjects.map((p) => [p.id, p.projectName]));
    return computeDocumentStorageSummary(documents, scopedAuditLogs, selectedProjectId, map);
  }, [documents, scopedAuditLogs, selectedProjectId, accessibleProjects]);

  const visibleProjects = useMemo(
    () =>
      selectedProjectId === 'ALL'
        ? accessibleProjects
        : accessibleProjects.filter((p) => p.id === selectedProjectId),
    [accessibleProjects, selectedProjectId]
  );

  const activeProject = useMemo(
    () => (selectedProjectId !== 'ALL' ? accessibleProjects.find((p) => p.id === selectedProjectId) || null : null),
    [accessibleProjects, selectedProjectId]
  );

  const [projectModalOpen, setProjectModalOpen] = useState(false);
  const [editProjectTarget, setEditProjectTarget] = useState<Project | null>(null);
  const [deleteProjectTarget, setDeleteProjectTarget] = useState<Project | null>(null);
  const [deletingProject, setDeletingProject] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [seeding, setSeeding] = useState(false);

  const [prjForm, setPrjForm] = useState({
    projectCode: '',
    projectName: '',
    location: '',
    clientName: '',
    projectManager: '',
    status: 'Active' as ProjectStatus,
  });

  const [cfg, setCfg] = useState({
    companyName: resolveCompanyName(systemSettings.companyName),
    companyAddress: systemSettings.companyAddress || '',
    currencySymbol: systemSettings.currencySymbol,
    defaultVatPercent: String(systemSettings.defaultVatPercent),
    expiryWarningDays: String(systemSettings.expiryWarningDays),
    departments: [...systemSettings.departments],
    uoms: [...systemSettings.uoms],
    manufacturers: [...systemSettings.manufacturers],
    suppliers: [...systemSettings.suppliers],
  });

  const [savingProjectSettings, setSavingProjectSettings] = useState(false);

  const [projCfg, setProjCfg] = useState({
    defaultVatPercent: String(systemSettings.defaultVatPercent ?? 15),
    expiryWarningDays: String(systemSettings.expiryWarningDays ?? 30),
    lowStockAlertsEnabled: true,
    poNumberPrefix: '',
    dnNumberPrefix: '',
    sirNumberPrefix: '',
    warehouseLocation: '',
    projectNotes: '',
  });

  useEffect(() => {
    setProjectModalOpen(false);
    setEditProjectTarget(null);
    setDeleteProjectTarget(null);
  }, [selectedProjectId]);

  useEffect(() => {
    if (!activeProject) return;
    const source = activeProjectSetting || getDefaultProjectSetting(activeProject, systemSettings);
    setProjCfg({
      defaultVatPercent: String(source.defaultVatPercent ?? systemSettings.defaultVatPercent ?? 15),
      expiryWarningDays: String(source.expiryWarningDays ?? systemSettings.expiryWarningDays ?? 30),
      lowStockAlertsEnabled: source.lowStockAlertsEnabled ?? true,
      poNumberPrefix: source.poNumberPrefix || '',
      dnNumberPrefix: source.dnNumberPrefix || '',
      sirNumberPrefix: source.sirNumberPrefix || '',
      warehouseLocation: source.warehouseLocation || '',
      projectNotes: source.projectNotes || '',
    });
  }, [activeProject, activeProjectSetting, systemSettings]);

  useEffect(() => {
    setCfg({
      companyName: resolveCompanyName(systemSettings.companyName),
      companyAddress: systemSettings.companyAddress || '',
      currencySymbol: systemSettings.currencySymbol,
      defaultVatPercent: String(systemSettings.defaultVatPercent),
      expiryWarningDays: String(systemSettings.expiryWarningDays),
      departments: [...systemSettings.departments],
      uoms: [...systemSettings.uoms],
      manufacturers: [...systemSettings.manufacturers],
      suppliers: [...systemSettings.suppliers],
    });
  }, [systemSettings]);

  const openNewProject = () => {
    setEditProjectTarget(null);
    setPrjForm({
      projectCode: `PRJ-MEP-0${projects.length + 1}`,
      projectName: '',
      location: '',
      clientName: '',
      projectManager: '',
      status: 'Active',
    });
    setProjectModalOpen(true);
  };

  const openEditProject = (p: Project) => {
    setEditProjectTarget(p);
    setPrjForm({
      projectCode: p.projectCode,
      projectName: p.projectName,
      location: p.location,
      clientName: p.clientName,
      projectManager: p.projectManager,
      status: p.status,
    });
    setProjectModalOpen(true);
  };

  const handleSaveProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actorInfo) return;
    setSubmitting(true);
    try {
      if (editProjectTarget) {
        await updateProject(actorInfo, editProjectTarget, prjForm);
        showToast('success', 'Project Updated', `${prjForm.projectCode} updated.`);
      } else {
        await createProject(actorInfo, prjForm);
        showToast('success', 'Project Created', `${prjForm.projectCode} added to Firestore.`);
      }
      setProjectModalOpen(false);
    } catch (err) {
      showToast('error', 'Project Save Failed', err instanceof Error ? err.message : 'Unable to save project');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmDeleteProject = async () => {
    if (!actorInfo || !isSuperAdmin || !deleteProjectTarget) return;
    setDeletingProject(true);
    try {
      await deleteProject(actorInfo, deleteProjectTarget, `Deleted project ${deleteProjectTarget.projectCode}`);
      showToast('success', 'Project Deleted', `${deleteProjectTarget.projectCode} removed from Firestore.`);
      setDeleteProjectTarget(null);
    } catch (err) {
      showToast('error', 'Delete Failed', err instanceof Error ? err.message : 'Unable to delete project');
    } finally {
      setDeletingProject(false);
    }
  };

  const handleSaveGlobalSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actorInfo) return;
    setSubmitting(true);
    try {
      await saveSystemSettings(
        actorInfo,
        {
          companyName: cfg.companyName,
          companyAddress: cfg.companyAddress,
          currencySymbol: cfg.currencySymbol,
          defaultVatPercent: Number(cfg.defaultVatPercent) || 15,
          expiryWarningDays: Number(cfg.expiryWarningDays) || 30,
          departments: cfg.departments,
          uoms: cfg.uoms,
          manufacturers: cfg.manufacturers,
          suppliers: cfg.suppliers,
        },
        systemSettings
      );
      await syncSuppliersFromSettingsNames(actorInfo, cfg.suppliers, suppliers);
      showToast('success', 'Settings Saved', 'Global VAT, alerts, and master dropdown lists updated.');
    } catch (err) {
      showToast('error', 'Save Failed', err instanceof Error ? err.message : 'Unable to save settings');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveProjectSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actorInfo || !activeProject) return;
    setSavingProjectSettings(true);
    try {
      await saveProjectSettings(
        actorInfo,
        activeProject,
        {
          defaultVatPercent: Number(projCfg.defaultVatPercent) || 15,
          expiryWarningDays: Number(projCfg.expiryWarningDays) || 30,
          lowStockAlertsEnabled: projCfg.lowStockAlertsEnabled,
          poNumberPrefix: projCfg.poNumberPrefix,
          dnNumberPrefix: projCfg.dnNumberPrefix,
          sirNumberPrefix: projCfg.sirNumberPrefix,
          warehouseLocation: projCfg.warehouseLocation,
          projectNotes: projCfg.projectNotes,
        },
        activeProjectSetting
      );
      showToast(
        'success',
        'Project Settings Saved',
        `Saved project-specific parameters for ${activeProject.projectCode}.`
      );
    } catch (err) {
      showToast('error', 'Save Failed', err instanceof Error ? err.message : 'Unable to save project settings');
    } finally {
      setSavingProjectSettings(false);
    }
  };

  const handleSeedSample = async () => {
    if (!actorInfo) return;
    setSeeding(true);
    try {
      await seedSampleMepOperationalData(actorInfo);
      showToast('success', 'Sample MEP Data Loaded', 'Created 2 projects, 4 materials, POs, receipts, and a stock issue.');
    } catch (err) {
      showToast('error', 'Seed Failed', err instanceof Error ? err.message : 'Unable to seed sample data');
    } finally {
      setSeeding(false);
    }
  };

  const editingThemeId: ErpThemeId = previewThemeId || savedThemeId;
  const editingTheme =
    resolvedThemeList.find((t) => t.id === editingThemeId) || effectiveTheme;

  useEffect(() => {
    setHexDrafts({});
  }, [editingThemeId]);

  const handleHexInputChange = (key: keyof ThemeCustomColors, raw: string) => {
    setHexDrafts((prev) => ({ ...prev, [key]: raw }));
    const normalized = raw.startsWith('#') ? raw : `#${raw}`;
    if (isValidHexColor(normalized)) {
      updatePreviewColor(editingThemeId, key, normalized);
    }
  };

  const handleApplyThemeChoice = async (themeId: ErpThemeId) => {
    if (!isSuperAdmin) return;
    try {
      await applyTheme(themeId);
      setHexDrafts({});
      showToast(
        'success',
        'Global Theme Applied',
        `${ERP_THEMES[themeId].name} is now active globally across all users and sessions.`
      );
    } catch (err) {
      showToast('error', 'Theme Update Failed', err instanceof Error ? err.message : 'Unable to save theme');
    }
  };

  useEffect(() => {
    setSelectedDateFormatDraft(dateFormat);
  }, [dateFormat]);

  const handleSaveDateFormat = async (targetFormat: ErpDateFormat = selectedDateFormatDraft) => {
    if (!isSuperAdmin) return;
    try {
      await updateDateFormat(targetFormat);
      showToast(
        'success',
        'Global Date Format Updated',
        `All dates across tables, forms, reports, and vouchers now display in ${targetFormat} format.`
      );
    } catch (err) {
      showToast(
        'error',
        'Date Format Update Failed',
        err instanceof Error ? err.message : 'Unable to save global date format'
      );
    }
  };

  return (
    <div className="space-y-6">
      {!canModifySettings && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 text-xs text-amber-900">
          Read-only mode: Only authorized Administrators and Super Administrators can create/edit projects, departments, suppliers, UOMs, or system settings.
        </div>
      )}

      {/* Section 0 (SuperAdmin Exclusive): Multi-Colour Graphical Theme Studio + Live Color Editor */}
      {isSuperAdmin && (
        <section
          style={effectiveTheme.cardInlineStyle}
          className={`rounded-2xl overflow-hidden ${effectiveTheme.cardClass}`}
        >
          <div className="h-1.5 w-full" style={{ background: effectiveTheme.headerPrismStyle }} />
          <div
            style={effectiveTheme.panelHeaderInlineStyle}
            className={`px-6 py-4 flex flex-wrap items-center justify-between gap-3 ${effectiveTheme.panelHeaderClass}`}
          >
            <div className="flex items-center gap-3">
              <div
                className="w-9 h-9 rounded-xl flex items-center justify-center text-white shadow-sm shrink-0"
                style={{ background: effectiveTheme.headerPrismStyle }}
              >
                <Palette className="w-4 h-4" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-bold text-slate-900">
                    Appearance &amp; Theme Studio
                  </h2>
                  <span className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200">
                    SuperAdmin Exclusive
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  Preview any of the {resolvedThemeList.length} curated themes and customize their live colors before applying globally for all users.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-slate-700 font-medium">
                Saved: <strong>{ERP_THEMES[savedThemeId]?.name}</strong>
                {appearanceMeta?.updatedByName ? ` · by ${appearanceMeta.updatedByName}` : ''}
              </span>
              {(previewThemeId !== null || hasPendingChanges) && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      cancelPreview();
                      setHexDrafts({});
                    }}
                    disabled={applyingTheme}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 font-medium cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Cancel Preview
                  </button>
                  <button
                    type="button"
                    onClick={() => handleApplyThemeChoice(editingThemeId)}
                    disabled={applyingTheme}
                    style={effectiveTheme.primaryBtnInlineStyle}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap ${effectiveTheme.primaryBtnClass}`}
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    {applyingTheme ? 'Applying...' : `Save ${editingTheme.name}`}
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Interactive Color Editor for the Selected / Active Theme */}
          <div className="px-6 pt-5 pb-2">
            <div className="rounded-2xl border border-slate-200/90 bg-slate-50/60 p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 pb-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                      Editable Color Palette — {editingTheme.name}
                    </h3>
                    {editingTheme.hasCustomColors ? (
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                        Custom Colors Active
                      </span>
                    ) : (
                      <span className="text-[10px] font-medium px-2 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200">
                        Default Palette
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Pick any color or enter a hex code to update the sidebar, canvas, cards, prism accents, and charts in real time.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      resetThemeColors(editingThemeId);
                      setHexDrafts({});
                    }}
                    disabled={applyingTheme || !editingTheme.hasCustomColors}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-45 whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Reset Theme Colors
                  </button>
                  <button
                    type="button"
                    onClick={() => handleApplyThemeChoice(editingThemeId)}
                    disabled={applyingTheme || !hasPendingChanges}
                    style={effectiveTheme.primaryBtnInlineStyle}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg cursor-pointer disabled:opacity-45 whitespace-nowrap ${effectiveTheme.primaryBtnClass}`}
                  >
                    <Save className="w-3.5 h-3.5" />
                    {applyingTheme ? 'Saving...' : 'Save Palette Globally'}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {THEME_COLOR_FIELDS.map((field) => {
                  const resolvedHex =
                    editingTheme.resolvedColors?.[field.key] || editingTheme.defaultColors[field.key];
                  const isModified = resolvedHex !== editingTheme.defaultColors[field.key];
                  const inputText = hexDrafts[field.key] ?? resolvedHex;
                  return (
                    <div
                      key={field.key}
                      className={`rounded-xl border p-2.5 bg-white flex items-center gap-2.5 ${
                        isModified ? 'border-blue-400 ring-1 ring-blue-400/20' : 'border-slate-200'
                      }`}
                    >
                      <label className="relative shrink-0 cursor-pointer" title={`Pick ${field.label}`}>
                        <input
                          type="color"
                          value={resolvedHex}
                          onChange={(e) => {
                            const val = e.target.value.toLowerCase();
                            setHexDrafts((prev) => ({ ...prev, [field.key]: val }));
                            updatePreviewColor(editingThemeId, field.key, val);
                          }}
                          aria-label={`${field.label} color picker`}
                          className="w-9 h-9 rounded-lg border border-slate-300 cursor-pointer p-0.5 bg-transparent"
                        />
                      </label>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-[11px] font-semibold text-slate-800 truncate">
                            {field.label}
                          </span>
                          {isModified && (
                            <span className="text-[9px] font-semibold text-blue-700 shrink-0">
                              Edited
                            </span>
                          )}
                        </div>
                        <input
                          type="text"
                          value={inputText}
                          onChange={(e) => handleHexInputChange(field.key, e.target.value)}
                          onBlur={() =>
                            setHexDrafts((prev) => {
                              const next = { ...prev };
                              delete next[field.key];
                              return next;
                            })
                          }
                          maxLength={7}
                          aria-label={`${field.label} hex value`}
                          className="mt-1 w-full px-2 py-0.5 text-[11px] font-mono uppercase border border-slate-200 rounded bg-slate-50 text-slate-700 focus:outline-none focus:ring-1 focus:ring-blue-500"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="p-6 grid grid-cols-1 md:grid-cols-2 gap-5">
            {resolvedThemeList.map((theme) => {
              const isSaved = savedThemeId === theme.id;
              const isPreviewing = previewThemeId === theme.id;
              const canApplyCard = !isSaved || (hasPendingChanges && editingThemeId === theme.id);
              return (
                <div
                  key={theme.id}
                  className={`rounded-2xl border p-4 flex flex-col justify-between gap-4 transition-all ${
                    isPreviewing
                      ? 'border-fuchsia-500 ring-2 ring-fuchsia-500/30 shadow-md'
                      : isSaved
                      ? 'border-blue-500 ring-2 ring-blue-500/20 shadow-sm'
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  {/* Mini Live UI Graphic Artwork */}
                  <div className="space-y-3">
                    <div
                      className="erp-keep-light rounded-xl overflow-hidden border border-slate-300/60 shadow-inner h-32 flex"
                      style={{ background: theme.miniPreview.bgStyle }}
                    >
                      {/* Mini Sidebar */}
                      <div
                        className="w-16 h-full p-2 flex flex-col justify-between shrink-0"
                        style={{ background: theme.miniPreview.sidebarStyle }}
                      >
                        <div className="h-3 w-full rounded bg-white/90" />
                        <div className="space-y-1.5">
                          {theme.miniPreview.accentPillColors.map((col, i) => (
                            <div
                              key={col + i}
                              className="h-2 rounded-sm"
                              style={{
                                backgroundColor: col,
                                opacity: i === 0 ? 1 : 0.65,
                                width: i === 0 ? '100%' : '80%',
                              }}
                            />
                          ))}
                        </div>
                        <div className="h-2 w-10 rounded bg-white/25" />
                      </div>

                      {/* Mini Main Content */}
                      <div className="flex-1 flex flex-col min-w-0">
                        <div
                          className="h-1.5 w-full shrink-0"
                          style={{ background: theme.miniPreview.headerBarStyle }}
                        />
                        <div className="p-2.5 flex-1 flex flex-col justify-between gap-2">
                          <div className="grid grid-cols-3 gap-1.5">
                            {theme.miniPreview.accentPillColors.slice(0, 3).map((col, idx) => (
                              <div
                                key={col + idx}
                                className="rounded-md p-1.5 shadow-sm"
                                style={{ backgroundColor: theme.miniPreview.cardStyle }}
                              >
                                <div className="h-1 w-full rounded-full mb-1" style={{ backgroundColor: col }} />
                                <div className="h-1.5 w-8 rounded" style={{ backgroundColor: theme.miniPreview.mutedColor, opacity: 0.45 }} />
                                <div className="h-2 w-10 rounded mt-1" style={{ backgroundColor: theme.miniPreview.textColor, opacity: 0.8 }} />
                              </div>
                            ))}
                          </div>

                          <div
                            className="rounded-md px-2.5 py-2 flex items-end justify-between gap-1.5 flex-1 shadow-sm"
                            style={{ backgroundColor: theme.miniPreview.cardStyle }}
                          >
                            {theme.miniPreview.barColors.map((barColor, idx) => (
                              <div
                                key={barColor + idx}
                                className="flex-1 rounded-t-sm"
                                style={{
                                  backgroundColor: barColor,
                                  height: `${[55, 85, 65, 95, 72][idx]}%`,
                                }}
                              />
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Title + Status Labels */}
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-bold text-slate-900">{theme.name}</h3>
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200">
                            {theme.badgeText}
                          </span>
                          {theme.hasCustomColors && (
                            <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                              Customized
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] font-medium text-slate-500 mt-0.5">{theme.tagline}</p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {isSaved && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                            <CheckCircle2 className="w-3 h-3" />
                            Active Theme
                          </span>
                        )}
                        {isPreviewing && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded bg-fuchsia-50 text-fuchsia-700 border border-fuchsia-200">
                            <Eye className="w-3 h-3" />
                            Previewing
                          </span>
                        )}
                      </div>
                    </div>

                    <p className="text-xs text-slate-600 leading-relaxed">{theme.description}</p>

                    {/* 6 Swatch Dots */}
                    <div className="flex items-center gap-1.5">
                      {theme.swatches.map((hex, sIdx) => (
                        <span
                          key={`${hex}-${sIdx}`}
                          className="w-5 h-5 rounded-md border border-black/10 shadow-xs"
                          style={{ backgroundColor: hex }}
                          title={hex}
                        />
                      ))}
                    </div>
                  </div>

                  {/* Theme Actions */}
                  <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-200/80">
                    <button
                      type="button"
                      onClick={() => startPreview(theme.id)}
                      disabled={applyingTheme}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      <Palette className="w-3.5 h-3.5" />
                      Edit Colors
                    </button>

                    {isPreviewing ? (
                      <button
                        type="button"
                        onClick={() => {
                          cancelPreview();
                          setHexDrafts({});
                        }}
                        disabled={applyingTheme}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Exit Preview
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => startPreview(theme.id)}
                        disabled={applyingTheme || (isSaved && previewThemeId === null)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        Live Preview
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleApplyThemeChoice(theme.id)}
                      disabled={applyingTheme || !canApplyCard}
                      style={canApplyCard ? effectiveTheme.primaryBtnInlineStyle : undefined}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg cursor-pointer disabled:opacity-50 whitespace-nowrap ${
                        !canApplyCard
                          ? 'bg-emerald-600 text-white cursor-default'
                          : effectiveTheme.primaryBtnClass
                      }`}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {!canApplyCard ? 'Saved Globally' : applyingTheme ? 'Applying...' : 'Apply Theme'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Section 0B: Global Date Display Format (SuperAdmin Exclusive Control) */}
      <section
        style={effectiveTheme.cardInlineStyle}
        className={`rounded-2xl overflow-hidden ${effectiveTheme.cardClass}`}
      >
        <div
          style={effectiveTheme.panelHeaderInlineStyle}
          className={`px-6 py-4 flex flex-wrap items-center justify-between gap-3 ${effectiveTheme.panelHeaderClass}`}
        >
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-teal-50 border border-teal-200 flex items-center justify-center text-teal-700 shrink-0">
              <Calendar className="w-4 h-4" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-bold text-slate-900">
                  Global Date Display Format
                </h2>
                <span className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200">
                  SuperAdmin Controlled
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Controls date formatting across all tables, forms, search, print vouchers, PDF/Excel exports, and reports.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-slate-700 font-medium">
              Active: <strong className="font-mono">{dateFormat}</strong> (Today:{' '}
              <span className="font-mono">{formatDateDMY(getTodayISO())}</span>)
              {dateFormatMetaDoc?.updatedByName ? ` · by ${dateFormatMetaDoc.updatedByName}` : ''}
            </span>
          </div>
        </div>

        <div className="p-6 space-y-4">
          {!isSuperAdmin ? (
            <div className="flex items-center gap-2.5 px-4 py-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700">
              <Lock className="w-4 h-4 text-slate-500 shrink-0" />
              <span>
                Global date display format is currently set to{' '}
                <strong className="font-mono text-slate-900">{dateFormat}</strong>{' '}
                (example: <span className="font-mono">{dateFormatMeta.example}</span>). Only a SuperAdmin can modify this setting.
              </span>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {DATE_FORMAT_OPTIONS.map((opt) => {
                  const isSelected = selectedDateFormatDraft === opt.id;
                  const isSaved = dateFormat === opt.id;
                  const liveSample = formatDateDMY(getTodayISO(), opt.example, opt.id);
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={savingDateFormat}
                      onClick={() => setSelectedDateFormatDraft(opt.id)}
                      className={`text-left rounded-xl border p-3.5 transition-all cursor-pointer disabled:opacity-60 ${
                        isSelected
                          ? 'border-teal-600 bg-teal-50/60 ring-2 ring-teal-600/20'
                          : 'border-slate-200 bg-white hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold font-mono text-slate-900">
                          {opt.id}
                        </span>
                        <div className="flex items-center gap-1">
                          {opt.id === DEFAULT_ERP_DATE_FORMAT && (
                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200">
                              Default
                            </span>
                          )}
                          {isSaved && (
                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                              Active
                            </span>
                          )}
                        </div>
                      </div>
                      <p className="text-sm font-mono font-semibold text-teal-800 mt-1.5">
                        {liveSample}
                      </p>
                      <p className="text-[11px] text-slate-500 mt-1">{opt.hint}</p>
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200">
                <p className="text-[11px] text-slate-500">
                  Selected preview:{' '}
                  <strong className="font-mono text-slate-800">{selectedDateFormatDraft}</strong> →{' '}
                  <span className="font-mono font-semibold text-teal-700">
                    {formatDateDMY(getTodayISO(), '', selectedDateFormatDraft)}
                  </span>
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  {dateFormat !== DEFAULT_ERP_DATE_FORMAT && (
                    <button
                      type="button"
                      disabled={savingDateFormat}
                      onClick={() => {
                        setSelectedDateFormatDraft(DEFAULT_ERP_DATE_FORMAT);
                        void handleSaveDateFormat(DEFAULT_ERP_DATE_FORMAT);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Reset to {DEFAULT_ERP_DATE_FORMAT}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={savingDateFormat || selectedDateFormatDraft === dateFormat}
                    onClick={() => void handleSaveDateFormat(selectedDateFormatDraft)}
                    style={
                      selectedDateFormatDraft !== dateFormat
                        ? effectiveTheme.primaryBtnInlineStyle
                        : undefined
                    }
                    className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg cursor-pointer disabled:opacity-45 ${
                      selectedDateFormatDraft === dateFormat
                        ? 'bg-emerald-600 text-white'
                        : effectiveTheme.primaryBtnClass
                    }`}
                  >
                    <Save className="w-3.5 h-3.5" />
                    {savingDateFormat
                      ? 'Saving...'
                      : selectedDateFormatDraft === dateFormat
                      ? 'Saved Globally'
                      : 'Apply Date Format Globally'}
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </section>

      {/* Section 1: Project Management */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50">
          <div className="flex items-center gap-2.5">
            <Building2 className="w-4 h-4 text-teal-700" />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-slate-900">
                  Project Management ({visibleProjects.length})
                </h2>
                <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-teal-50 text-teal-800 border border-teal-200">
                  {activeProject ? `Selected: ${activeProject.projectCode}` : 'All Accessible Projects'}
                </span>
              </div>
              <p className="text-xs text-slate-500">Segregate procurement and inventory balances across construction &amp; MEP projects.</p>
            </div>
          </div>
          {canModifySettings && (
            <div className="flex items-center gap-2">
              {projects.length === 0 && (
                <button
                  type="button"
                  onClick={handleSeedSample}
                  disabled={seeding}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded-lg hover:bg-teal-100 cursor-pointer whitespace-nowrap disabled:opacity-50"
                >
                  <Database className="w-3.5 h-3.5" />
                  {seeding ? 'Loading...' : 'Load Sample MEP Data'}
                </button>
              )}
              <button
                type="button"
                onClick={openNewProject}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                New Project
              </button>
            </div>
          )}
        </div>

        <div className="erp-table-scroll erp-scroll">
          <table className="w-full text-xs text-left border-collapse">
            <thead className="bg-slate-900 text-slate-100 sticky top-0 z-20">
              <tr>
                <th className="px-4 py-3 font-semibold whitespace-nowrap">Serial No.</th>
                <th className="px-4 py-3 font-semibold whitespace-nowrap">Project Code</th>
                <th className="px-4 py-3 font-semibold whitespace-nowrap">Project Name</th>
                <th className="px-4 py-3 font-semibold whitespace-nowrap">Location</th>
                <th className="px-4 py-3 font-semibold whitespace-nowrap">Client Name</th>
                <th className="px-4 py-3 font-semibold whitespace-nowrap">Project Manager</th>
                <th className="px-4 py-3 font-semibold whitespace-nowrap">Status</th>
                <th className="px-4 py-3 font-semibold text-right whitespace-nowrap">Edit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {visibleProjects.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                    {projects.length === 0
                      ? 'No projects created yet. Click "New Project" to begin.'
                      : 'No project matches your current selector scope.'}
                  </td>
                </tr>
              ) : (
                visibleProjects.map((p, idx) => (
                  <tr key={p.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {getSequentialSerialNumber(idx)}
                    </td>
                    <td className="px-4 py-2.5 font-mono font-semibold text-slate-900 whitespace-nowrap">{p.projectCode}</td>
                    <td className="px-4 py-2.5 font-medium text-slate-900">{p.projectName}</td>
                    <td className="px-4 py-2.5 whitespace-nowrap">{p.location}</td>
                    <td className="px-4 py-2.5 whitespace-nowrap">{p.clientName}</td>
                    <td className="px-4 py-2.5 whitespace-nowrap">{p.projectManager}</td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <span
                        className={`font-medium ${
                          p.status === 'Active'
                            ? 'text-emerald-700'
                            : p.status === 'Inactive'
                            ? 'text-rose-700'
                            : 'text-amber-700'
                        }`}
                      >
                        {p.status}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      {canModifySettings && (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={async () => {
                              if (!actorInfo) return;
                              const nextStatus: ProjectStatus = p.status === 'Active' ? 'Inactive' : 'Active';
                              try {
                                await updateProjectStatus(actorInfo, p, nextStatus);
                                showToast('success', 'Status Updated', `${p.projectCode} marked ${nextStatus}.`);
                              } catch (err) {
                                showToast('error', 'Failed', err instanceof Error ? err.message : 'Unable to update status');
                              }
                            }}
                            className={`px-2.5 py-1 text-[11px] font-medium border rounded cursor-pointer ${
                              p.status === 'Active'
                                ? 'text-rose-700 border-rose-300 hover:bg-rose-50'
                                : 'text-emerald-700 border-emerald-300 hover:bg-emerald-50'
                            }`}
                          >
                            {p.status === 'Active' ? 'Deactivate' : 'Activate'}
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditProject(p)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" />
                            Edit
                          </button>
                          {isSuperAdmin && (
                            <button
                              type="button"
                              onClick={() => setDeleteProjectTarget(p)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-rose-700 border border-rose-200 rounded hover:bg-rose-50 cursor-pointer"
                              title="Delete Project (Super Admin)"
                            >
                              <Trash2 className="w-3 h-3" />
                              Delete
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Section 1B: Project-Specific Settings */}
      {activeProject ? (
        <form onSubmit={handleSaveProjectSettings} className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
            <div className="flex items-center gap-2.5">
              <Sliders className="w-4 h-4 text-teal-700" />
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Project-Specific Settings — {activeProject.projectCode} ({activeProject.projectName})
                </h2>
                <p className="text-xs text-slate-500">
                  Override VAT %, expiry alert threshold, store location, and numbering prefixes exclusively for this project.
                </p>
              </div>
            </div>
            {canModifySettings && (
              <button
                type="submit"
                disabled={savingProjectSettings}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer whitespace-nowrap disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                {savingProjectSettings ? 'Saving...' : 'Save Project Settings'}
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Project VAT %</label>
              <input
                type="number"
                required
                min={0}
                max={100}
                step="0.01"
                disabled={!canModifySettings}
                value={projCfg.defaultVatPercent}
                onChange={(e) => setProjCfg({ ...projCfg, defaultVatPercent: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono disabled:bg-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Expiry Alert Window (Days)</label>
              <input
                type="number"
                required
                min={1}
                max={365}
                disabled={!canModifySettings}
                value={projCfg.expiryWarningDays}
                onChange={(e) => setProjCfg({ ...projCfg, expiryWarningDays: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono disabled:bg-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Site Warehouse / Store Location</label>
              <input
                type="text"
                disabled={!canModifySettings}
                value={projCfg.warehouseLocation}
                onChange={(e) => setProjCfg({ ...projCfg, warehouseLocation: e.target.value })}
                placeholder="e.g., Main Site Store A"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg disabled:bg-slate-100"
              />
            </div>
            <div className="flex items-end pb-2">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!canModifySettings}
                  checked={projCfg.lowStockAlertsEnabled}
                  onChange={(e) => setProjCfg({ ...projCfg, lowStockAlertsEnabled: e.target.checked })}
                />
                Enable Low-Stock Alerts
              </label>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">PO Number Prefix</label>
              <input
                type="text"
                disabled={!canModifySettings}
                value={projCfg.poNumberPrefix}
                onChange={(e) => setProjCfg({ ...projCfg, poNumberPrefix: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono disabled:bg-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">DN Number Prefix</label>
              <input
                type="text"
                disabled={!canModifySettings}
                value={projCfg.dnNumberPrefix}
                onChange={(e) => setProjCfg({ ...projCfg, dnNumberPrefix: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono disabled:bg-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">SIR Number Prefix</label>
              <input
                type="text"
                disabled={!canModifySettings}
                value={projCfg.sirNumberPrefix}
                onChange={(e) => setProjCfg({ ...projCfg, sirNumberPrefix: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono disabled:bg-slate-100"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Project Inventory Notes / Store Instructions</label>
            <input
              type="text"
              disabled={!canModifySettings}
              value={projCfg.projectNotes}
              onChange={(e) => setProjCfg({ ...projCfg, projectNotes: e.target.value })}
              placeholder="Optional site-specific store handling or approval notes..."
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg disabled:bg-slate-100"
            />
          </div>
        </form>
      ) : (
        <div className="bg-slate-50 border border-slate-200 rounded-xl px-5 py-4 flex items-center gap-3 text-xs text-slate-700">
          <Sliders className="w-4 h-4 text-teal-700 shrink-0" />
          <span>
            Select a specific project from the top Project Selector to view or configure project-specific VAT %, expiry thresholds, warehouse location, and numbering prefixes.
          </span>
        </div>
      )}

      {/* Section 2: Global ERP Parameters & Configurable Lists */}
      <form onSubmit={handleSaveGlobalSettings} className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
        <div className="flex items-center justify-between border-b border-slate-200 pb-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Global ERP Parameters &amp; Master Lists</h2>
            <p className="text-xs text-slate-500">Configure global company details, fallback VAT percentage (default 15%), expiry alert window, and dropdown catalogs.</p>
          </div>
          {canModifySettings && (
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 cursor-pointer whitespace-nowrap disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              {submitting ? 'Saving...' : 'Save Configuration'}
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          <div className="lg:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1">Company Name</label>
            <input
              type="text"
              required
              disabled={!canModifySettings}
              value={cfg.companyName}
              onChange={(e) => setCfg({ ...cfg, companyName: e.target.value })}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg disabled:bg-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Currency Symbol</label>
            <input
              type="text"
              required
              disabled={!canModifySettings}
              value={cfg.currencySymbol}
              onChange={(e) => setCfg({ ...cfg, currencySymbol: e.target.value })}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono disabled:bg-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Default VAT %</label>
            <input
              type="number"
              required
              min={0}
              max={100}
              step="0.01"
              disabled={!canModifySettings}
              value={cfg.defaultVatPercent}
              onChange={(e) => setCfg({ ...cfg, defaultVatPercent: e.target.value })}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono disabled:bg-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Expiry Alert Window (Days)</label>
            <input
              type="number"
              required
              min={1}
              max={365}
              disabled={!canModifySettings}
              value={cfg.expiryWarningDays}
              onChange={(e) => setCfg({ ...cfg, expiryWarningDays: e.target.value })}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono disabled:bg-slate-100"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Company Address (Printed on Vouchers &amp; Reports)</label>
          <input
            type="text"
            disabled={!canModifySettings}
            value={cfg.companyAddress}
            onChange={(e) => setCfg({ ...cfg, companyAddress: e.target.value })}
            className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg disabled:bg-slate-100"
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <ListEditor
            title="Configurable Departments"
            items={cfg.departments}
            disabled={!canModifySettings}
            placeholder="Add department (e.g., HVAC)"
            onChange={(departments) => setCfg({ ...cfg, departments })}
          />
          <ListEditor
            title="Configurable Units of Measure (UOM)"
            items={cfg.uoms}
            disabled={!canModifySettings}
            placeholder="Add UOM (e.g., PCS, MTR)"
            onChange={(uoms) => setCfg({ ...cfg, uoms })}
          />
          <ListEditor
            title="Configurable Manufacturers"
            items={cfg.manufacturers}
            disabled={!canModifySettings}
            placeholder="Add manufacturer"
            onChange={(manufacturers) => setCfg({ ...cfg, manufacturers })}
          />
          <ListEditor
            title="Configurable Suppliers"
            items={cfg.suppliers}
            disabled={!canModifySettings}
            placeholder="Add supplier"
            onChange={(suppliers) => setCfg({ ...cfg, suppliers })}
          />
        </div>
      </form>

      {/* Section 3: Document Storage Optimization & Quota Monitoring */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
          <div className="flex items-center gap-2.5">
            <HardDrive className="w-4 h-4 text-teal-700" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Document Compression &amp; Storage Telemetry ({activeProject ? activeProject.projectCode : 'All Accessible Projects'})
              </h2>
              <p className="text-xs text-slate-500">
                Live storage usage computed from Document Center records (max upload 25 MB/file, automatic compression &amp; SHA-256 deduplication).
              </p>
            </div>
          </div>
          <span className="text-[11px] font-mono text-slate-600 bg-slate-100 border border-slate-200 px-2.5 py-1 rounded">
            {storageSummary.currentRecords} active · {storageSummary.totalRecords} versions
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
            <p className="text-slate-500">Original Upload Size</p>
            <p className="text-base font-bold font-mono text-slate-900 mt-0.5">
              {formatFileSize(storageSummary.totalOriginalBytes)}
            </p>
          </div>
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
            <p className="text-slate-500">Actual Storage Used</p>
            <p className="text-base font-bold font-mono text-teal-800 mt-0.5">
              {formatFileSize(storageSummary.totalActualStoredBytes)}
            </p>
          </div>
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
            <p className="text-slate-500">Storage Saved</p>
            <p className="text-base font-bold font-mono text-emerald-700 mt-0.5">
              {formatFileSize(storageSummary.totalSpaceSavedBytes)} ({storageSummary.overallSavingsPercent}%)
            </p>
          </div>
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
            <p className="text-slate-500">Failed Uploads Logged</p>
            <p className={`text-base font-bold font-mono mt-0.5 ${storageSummary.failedUploadsCount > 0 ? 'text-rose-700' : 'text-slate-900'}`}>
              {storageSummary.failedUploadsCount}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2 text-[11px] text-slate-600">
          {storageSummary.formatBreakdown
            .filter((b) => b.count > 0)
            .map((b) => (
              <span key={b.bucket} className="px-2.5 py-1 bg-slate-50 border border-slate-200 rounded font-mono">
                {b.bucket}: {b.count} file(s) · {formatFileSize(b.actualBytes)}
              </span>
            ))}
        </div>
      </div>

      {/* PROJECT MODAL */}
      <Modal
        open={projectModalOpen}
        onClose={() => setProjectModalOpen(false)}
        title={editProjectTarget ? 'Edit Project' : 'Create Construction / MEP Project'}
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleSaveProject} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Project Code *</label>
              <input
                type="text"
                required
                value={prjForm.projectCode}
                onChange={(e) => setPrjForm({ ...prjForm, projectCode: e.target.value.toUpperCase() })}
                placeholder="PRJ-MEP-01"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono uppercase"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Project Status *</label>
              <select
                value={prjForm.status}
                onChange={(e) => setPrjForm({ ...prjForm, status: e.target.value as ProjectStatus })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="Active">Active</option>
                <option value="Inactive">Inactive</option>
                <option value="On Hold">On Hold</option>
                <option value="Completed">Completed</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Project Name *</label>
            <input
              type="text"
              required
              value={prjForm.projectName}
              onChange={(e) => setPrjForm({ ...prjForm, projectName: e.target.value })}
              placeholder="e.g., Central Hospital MEP Package"
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Location *</label>
              <input
                type="text"
                required
                value={prjForm.location}
                onChange={(e) => setPrjForm({ ...prjForm, location: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Client Name *</label>
              <input
                type="text"
                required
                value={prjForm.clientName}
                onChange={(e) => setPrjForm({ ...prjForm, clientName: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Project Manager *</label>
            <input
              type="text"
              required
              value={prjForm.projectManager}
              onChange={(e) => setPrjForm({ ...prjForm, projectManager: e.target.value })}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setProjectModalOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer disabled:opacity-50"
            >
              {submitting ? 'Saving...' : 'Save Project'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteProjectTarget)}
        onClose={() => setDeleteProjectTarget(null)}
        onConfirm={handleConfirmDeleteProject}
        title="Delete Project (Super Admin)"
        message={`Permanently delete project ${deleteProjectTarget?.projectCode} — ${deleteProjectTarget?.projectName}? Note: projects with existing POs, receipts, issues, or documents must have those records cleared first.`}
        confirmLabel="Delete Project"
        danger
        loading={deletingProject}
      />
    </div>
  );
};

const ListEditor: React.FC<{
  title: string;
  items: string[];
  disabled: boolean;
  placeholder: string;
  onChange: (next: string[]) => void;
}> = ({ title, items, disabled, placeholder, onChange }) => {
  const [draft, setDraft] = useState('');

  const add = () => {
    const clean = draft.trim();
    if (!clean || items.includes(clean)) return;
    onChange([...items, clean]);
    setDraft('');
  };

  return (
    <div className="border border-slate-200 rounded-lg p-4 space-y-3 bg-slate-50/60">
      <h3 className="text-xs font-semibold text-slate-800">{title}</h3>
      {!disabled && (
        <div className="flex gap-2">
          <input
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                add();
              }
            }}
            placeholder={placeholder}
            className="flex-1 px-3 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
          />
          <button
            type="button"
            onClick={add}
            className="px-3 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer"
          >
            Add
          </button>
        </div>
      )}
      <div className="flex flex-wrap gap-x-3 gap-y-1.5 max-h-36 overflow-y-auto text-xs text-slate-700">
        {items.map((item) => (
          <span
            key={item}
            className="inline-flex items-center gap-1 px-2 py-1 bg-white border border-slate-200 rounded text-xs"
          >
            <span>{item}</span>
            {!disabled && (
              <button
                type="button"
                onClick={() => onChange(items.filter((i) => i !== item))}
                className="text-slate-400 hover:text-rose-600 cursor-pointer"
                aria-label={`Remove ${item}`}
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </span>
        ))}
      </div>
    </div>
  );
};
