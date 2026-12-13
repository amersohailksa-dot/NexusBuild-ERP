import React from 'react';
import { ErpThemeId, ThemeCustomColors } from '../types/erp';

export type KpiTone =
  | 'default'
  | 'teal'
  | 'navy'
  | 'cobalt'
  | 'emerald'
  | 'amber'
  | 'crimson'
  | 'indigo'
  | 'violet';

export interface KpiToneStyle {
  bar: string;
  value: string;
  iconBg: string;
  hoverBorder: string;
}

export type ResolvedThemeColors = Required<ThemeCustomColors>;

export interface ThemeColorFieldMeta {
  key: keyof ThemeCustomColors;
  label: string;
  description: string;
}

export const THEME_COLOR_FIELDS: ThemeColorFieldMeta[] = [
  { key: 'primaryColor', label: 'Primary Accent', description: 'Buttons, active links & primary bars' },
  { key: 'secondaryColor', label: 'Secondary Gradient', description: 'Gradient blend & highlight accents' },
  { key: 'accentColor', label: 'Prism & Spark', description: 'Header prism, borders & indicator lines' },
  { key: 'sidebarBg', label: 'Sidebar Base', description: 'Left navigation panel background' },
  { key: 'canvasBg', label: 'Workspace Canvas', description: 'Main app backdrop color' },
  { key: 'cardBg', label: 'Card Surface', description: 'Cards, panels & modal background' },
  { key: 'chartInColor', label: 'Chart Stock IN', description: 'Inbound bars & positive status' },
  { key: 'chartOutColor', label: 'Chart Stock OUT', description: 'Outbound bars & alert status' },
];

export interface ErpThemeDefinition {
  id: ErpThemeId;
  name: string;
  tagline: string;
  description: string;
  isDarkSurface: boolean;
  swatches: [string, string, string, string, string, string];
  defaultColors: ResolvedThemeColors;
  resolvedColors?: ResolvedThemeColors;
  hasCustomColors?: boolean;
  hasCustomCardBg?: boolean;
  badgeText: string;
  // Shell & chrome classes
  sidebarBgClass: string;
  sidebarBorderClass: string;
  sidebarLogoBadgeClass: string;
  sidebarSubtitleClass: string;
  sidebarPatternOpacity: number;
  headerBgClass: string;
  headerPrismStyle: string;
  prismGradientClass: string;
  primaryBtnClass: string;
  secondaryAccentBtnClass: string;
  cardClass: string;
  panelHeaderClass: string;
  previewBannerClass: string;
  // Runtime optional custom styles when colors are edited
  sidebarInlineStyle?: React.CSSProperties;
  navActiveInlineStyle?: React.CSSProperties;
  primaryBtnInlineStyle?: React.CSSProperties;
  cardInlineStyle?: React.CSSProperties;
  panelHeaderInlineStyle?: React.CSSProperties;
  kpiBarInlineStyle?: React.CSSProperties;
  canvasBgImage?: string;
  // Nav module gradients (all modules)
  navActiveBg: Record<string, string>;
  navIconColor: Record<string, string>;
  // Login styling
  loginLeftStyle: string;
  loginTitleAccentGradient: string;
  loginBadgeClass: string;
  // Dashboard KPI + Recharts palettes
  kpiStyles: Record<KpiTone, KpiToneStyle>;
  chartPalette: [string, string, string, string, string, string];
  chartBarIn: string;
  chartBarOut: string;
  chartLineStroke: string;
  chartLineDot: string;
  chartAreaStroke: string;
  chartAreaStart: string;
  chartAreaEnd: string;
  chartGridStroke: string;
  chartAxisFill: string;
  poStatusColors: {
    pending: string;
    partial: string;
    full: string;
  };
  // Mini preview artwork tokens
  miniPreview: {
    bgStyle: string;
    sidebarStyle: string;
    headerBarStyle: string;
    cardStyle: string;
    textColor: string;
    mutedColor: string;
    accentPillColors: [string, string, string, string];
    barColors: [string, string, string, string, string];
  };
}

export const DEFAULT_ERP_THEME_ID: ErpThemeId = 'aurora_rainbow';

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function isValidHexColor(value: unknown): value is string {
  return typeof value === 'string' && HEX_COLOR_RE.test(value.trim());
}

export function normalizeHexColor(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim().toLowerCase();
  return HEX_COLOR_RE.test(trimmed) ? trimmed : fallback;
}

export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = normalizeHexColor(hex, '#2563eb').slice(1);
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

export function hexToRgba(hex: string, alpha: number): string {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha))})`;
}

export function getHexLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

export function isDarkHexColor(hex: string): boolean {
  return getHexLuminance(hex) < 0.34;
}

export function adjustHexColor(hex: string, amount: number): string {
  const { r, g, b } = hexToRgb(hex);
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  const toHex = (n: number) => clamp(n).toString(16).padStart(2, '0');
  return `#${toHex(r + amount)}${toHex(g + amount)}${toHex(b + amount)}`;
}

export const ERP_THEMES: Record<ErpThemeId, ErpThemeDefinition> = {
  aurora_rainbow: {
    id: 'aurora_rainbow',
    name: 'Aurora Rainbow',
    tagline: 'Electric Blue · Turquoise · Violet · Magenta · Cyan · Emerald',
    description:
      'Luminous northern-lights spectrum pairing electric blue, cyan, violet, magenta, and emerald across glassmorphic cards and prism gradients.',
    isDarkSurface: false,
    swatches: ['#2563eb', '#06b6d4', '#14b8a6', '#10b981', '#7c3aed', '#d946ef'],
    defaultColors: {
      primaryColor: '#2563eb',
      secondaryColor: '#7c3aed',
      accentColor: '#06b6d4',
      sidebarBg: '#0b1538',
      canvasBg: '#eff6ff',
      cardBg: '#ffffff',
      chartInColor: '#10b981',
      chartOutColor: '#7c3aed',
    },
    badgeText: 'Luminous Glassmorphic',
    sidebarBgClass: 'bg-gradient-to-b from-[#0b1538] via-[#131d4c] to-[#0c354c]',
    sidebarBorderClass: 'border-cyan-400/25',
    sidebarLogoBadgeClass: 'bg-white shadow-md shadow-cyan-950/40',
    sidebarSubtitleClass: 'text-cyan-300',
    sidebarPatternOpacity: 0.16,
    headerBgClass: 'bg-white/90 backdrop-blur-md border-b border-indigo-200/70',
    headerPrismStyle: 'linear-gradient(90deg, #2563eb 0%, #06b6d4 24%, #10b981 48%, #7c3aed 74%, #d946ef 100%)',
    prismGradientClass: 'bg-gradient-to-r from-blue-600 via-cyan-500 via-emerald-500 to-fuchsia-500',
    primaryBtnClass: 'bg-gradient-to-r from-blue-600 via-cyan-600 to-violet-600 hover:from-blue-700 hover:via-cyan-700 hover:to-violet-700 text-white shadow-sm',
    secondaryAccentBtnClass: 'bg-gradient-to-r from-cyan-50 to-violet-50 border border-cyan-300/80 text-indigo-800 hover:from-cyan-100 hover:to-violet-100',
    cardClass: 'bg-white/90 backdrop-blur-sm border border-indigo-200/70 shadow-sm shadow-indigo-950/[0.04]',
    panelHeaderClass: 'bg-gradient-to-r from-blue-50/75 via-cyan-50/55 to-fuchsia-50/65 border-b border-indigo-100',
    previewBannerClass: 'bg-gradient-to-r from-blue-700 via-violet-700 to-fuchsia-600 text-white',
    navActiveBg: {
      dashboard: 'from-blue-600 via-cyan-500 to-teal-500',
      stockUpdate: 'from-emerald-500 via-teal-500 to-cyan-500',
      stockOut: 'from-violet-600 via-fuchsia-500 to-pink-500',
      inventoryList: 'from-sky-500 via-blue-600 to-indigo-600',
      suppliers: 'from-indigo-500 via-blue-600 to-cyan-500',
      globalSearch: 'from-cyan-500 via-sky-500 to-violet-600',
      documents: 'from-indigo-600 via-violet-600 to-fuchsia-600',
      reports: 'from-teal-500 via-emerald-500 to-blue-600',
      auditLog: 'from-fuchsia-600 via-purple-600 to-indigo-600',
      userManagement: 'from-blue-600 via-indigo-600 to-purple-600',
      settings: 'from-cyan-600 via-blue-600 to-fuchsia-600',
    },
    navIconColor: {
      dashboard: 'text-cyan-300',
      stockUpdate: 'text-emerald-300',
      stockOut: 'text-fuchsia-300',
      inventoryList: 'text-sky-300',
      suppliers: 'text-indigo-300',
      globalSearch: 'text-teal-300',
      documents: 'text-violet-300',
      reports: 'text-emerald-300',
      auditLog: 'text-pink-300',
      userManagement: 'text-blue-300',
      settings: 'text-cyan-200',
    },
    loginLeftStyle: 'linear-gradient(135deg, #091334 0%, #162259 38%, #0f3a5c 72%, #2b1557 100%)',
    loginTitleAccentGradient: 'from-cyan-300 via-emerald-300 to-fuchsia-300',
    loginBadgeClass: 'text-cyan-300',
    kpiStyles: {
      default: { bar: 'from-blue-500 via-cyan-500 to-violet-500', value: 'text-slate-900', iconBg: 'bg-sky-50 text-blue-700', hoverBorder: 'hover:border-cyan-400' },
      navy: { bar: 'from-blue-600 via-indigo-600 to-violet-600', value: 'text-indigo-900', iconBg: 'bg-indigo-50 text-indigo-700', hoverBorder: 'hover:border-indigo-400' },
      cobalt: { bar: 'from-blue-600 via-cyan-500 to-teal-400', value: 'text-blue-700', iconBg: 'bg-blue-50 text-blue-700', hoverBorder: 'hover:border-blue-400' },
      teal: { bar: 'from-teal-400 via-cyan-500 to-blue-500', value: 'text-teal-700', iconBg: 'bg-teal-50 text-teal-700', hoverBorder: 'hover:border-teal-400' },
      emerald: { bar: 'from-emerald-400 via-teal-500 to-cyan-500', value: 'text-emerald-700', iconBg: 'bg-emerald-50 text-emerald-700', hoverBorder: 'hover:border-emerald-400' },
      amber: { bar: 'from-fuchsia-500 via-violet-500 to-cyan-500', value: 'text-fuchsia-700', iconBg: 'bg-fuchsia-50 text-fuchsia-700', hoverBorder: 'hover:border-fuchsia-400' },
      crimson: { bar: 'from-rose-500 via-fuchsia-500 to-violet-600', value: 'text-rose-700', iconBg: 'bg-rose-50 text-rose-700', hoverBorder: 'hover:border-rose-400' },
      indigo: { bar: 'from-indigo-500 via-violet-500 to-fuchsia-500', value: 'text-indigo-700', iconBg: 'bg-indigo-50 text-indigo-700', hoverBorder: 'hover:border-violet-400' },
      violet: { bar: 'from-violet-600 via-fuchsia-500 to-cyan-500', value: 'text-violet-700', iconBg: 'bg-violet-50 text-violet-700', hoverBorder: 'hover:border-fuchsia-400' },
    },
    chartPalette: ['#2563eb', '#06b6d4', '#10b981', '#7c3aed', '#d946ef', '#14b8a6'],
    chartBarIn: '#10b981',
    chartBarOut: '#7c3aed',
    chartLineStroke: '#2563eb',
    chartLineDot: '#d946ef',
    chartAreaStroke: '#06b6d4',
    chartAreaStart: '#06b6d4',
    chartAreaEnd: '#7c3aed',
    chartGridStroke: '#dbeafe',
    chartAxisFill: '#475569',
    poStatusColors: { pending: '#d946ef', partial: '#06b6d4', full: '#10b981' },
    miniPreview: {
      bgStyle: 'linear-gradient(135deg, #e0f2fe 0%, #ecfeff 36%, #f3e8ff 72%, #fae8ff 100%)',
      sidebarStyle: 'linear-gradient(180deg, #0b1538 0%, #18215c 55%, #0c354c 100%)',
      headerBarStyle: 'linear-gradient(90deg, #2563eb, #06b6d4, #10b981, #7c3aed, #d946ef)',
      cardStyle: 'rgba(255,255,255,0.92)',
      textColor: '#0f172a',
      mutedColor: '#475569',
      accentPillColors: ['#2563eb', '#06b6d4', '#10b981', '#d946ef'],
      barColors: ['#2563eb', '#06b6d4', '#10b981', '#7c3aed', '#d946ef'],
    },
  },

  ocean_fusion: {
    id: 'ocean_fusion',
    name: 'Ocean Fusion',
    tagline: 'Deep Blue · Aqua · Teal · Coral · Lime · Purple · Emerald',
    description:
      'Coastal wave-patterned fusion blending abyssal deep blue, sparkling aqua, tropical coral, fresh lime green, and amethyst purple.',
    isDarkSurface: false,
    swatches: ['#0369a1', '#06b6d4', '#10b981', '#84cc16', '#f97316', '#7c3aed'],
    defaultColors: {
      primaryColor: '#0369a1',
      secondaryColor: '#0d9488',
      accentColor: '#f97316',
      sidebarBg: '#05263b',
      canvasBg: '#ecfeff',
      cardBg: '#ffffff',
      chartInColor: '#06b6d4',
      chartOutColor: '#f97316',
    },
    badgeText: 'Oceanic Wave Layering',
    sidebarBgClass: 'bg-gradient-to-b from-[#05263b] via-[#073f59] to-[#0b525b]',
    sidebarBorderClass: 'border-teal-400/25',
    sidebarLogoBadgeClass: 'bg-white shadow-md shadow-sky-950/40',
    sidebarSubtitleClass: 'text-emerald-300',
    sidebarPatternOpacity: 0.18,
    headerBgClass: 'bg-white/90 backdrop-blur-md border-b border-cyan-200/80',
    headerPrismStyle: 'linear-gradient(90deg, #0369a1 0%, #06b6d4 22%, #10b981 44%, #84cc16 64%, #f97316 82%, #7c3aed 100%)',
    prismGradientClass: 'bg-gradient-to-r from-sky-700 via-teal-500 via-lime-500 to-orange-500',
    primaryBtnClass: 'bg-gradient-to-r from-sky-700 via-teal-600 to-emerald-600 hover:from-sky-800 hover:via-teal-700 hover:to-emerald-700 text-white shadow-sm',
    secondaryAccentBtnClass: 'bg-gradient-to-r from-cyan-50 to-orange-50 border border-teal-300 text-sky-900 hover:from-cyan-100 hover:to-orange-100',
    cardClass: 'bg-white/92 backdrop-blur-sm border border-cyan-200/80 shadow-sm shadow-sky-950/[0.04]',
    panelHeaderClass: 'bg-gradient-to-r from-cyan-50/80 via-emerald-50/55 to-orange-50/60 border-b border-cyan-100',
    previewBannerClass: 'bg-gradient-to-r from-sky-700 via-teal-600 to-orange-500 text-white',
    navActiveBg: {
      dashboard: 'from-cyan-500 via-teal-500 to-emerald-500',
      stockUpdate: 'from-emerald-500 via-lime-500 to-teal-600',
      stockOut: 'from-orange-500 via-rose-500 to-amber-500',
      inventoryList: 'from-sky-600 via-cyan-500 to-teal-500',
      suppliers: 'from-emerald-500 via-cyan-600 to-sky-600',
      globalSearch: 'from-teal-500 via-sky-500 to-purple-600',
      documents: 'from-purple-600 via-indigo-600 to-sky-600',
      reports: 'from-lime-600 via-emerald-500 to-cyan-600',
      auditLog: 'from-orange-500 via-purple-600 to-indigo-600',
      userManagement: 'from-sky-600 via-blue-600 to-purple-600',
      settings: 'from-teal-600 via-emerald-600 to-lime-600',
    },
    navIconColor: {
      dashboard: 'text-cyan-300',
      stockUpdate: 'text-lime-300',
      stockOut: 'text-orange-300',
      inventoryList: 'text-sky-300',
      suppliers: 'text-emerald-300',
      globalSearch: 'text-teal-300',
      documents: 'text-purple-300',
      reports: 'text-emerald-300',
      auditLog: 'text-amber-300',
      userManagement: 'text-cyan-200',
      settings: 'text-lime-200',
    },
    loginLeftStyle: 'linear-gradient(135deg, #042236 0%, #074463 40%, #095961 75%, #242159 100%)',
    loginTitleAccentGradient: 'from-cyan-300 via-lime-300 to-orange-300',
    loginBadgeClass: 'text-lime-300',
    kpiStyles: {
      default: { bar: 'from-sky-600 via-cyan-500 to-emerald-500', value: 'text-slate-900', iconBg: 'bg-cyan-50 text-sky-800', hoverBorder: 'hover:border-cyan-400' },
      navy: { bar: 'from-sky-800 via-cyan-600 to-teal-500', value: 'text-sky-900', iconBg: 'bg-sky-50 text-sky-800', hoverBorder: 'hover:border-sky-400' },
      cobalt: { bar: 'from-sky-600 via-cyan-500 to-lime-500', value: 'text-sky-700', iconBg: 'bg-cyan-50 text-cyan-700', hoverBorder: 'hover:border-cyan-400' },
      teal: { bar: 'from-teal-500 via-emerald-500 to-lime-500', value: 'text-teal-700', iconBg: 'bg-teal-50 text-teal-700', hoverBorder: 'hover:border-teal-400' },
      emerald: { bar: 'from-emerald-500 via-lime-500 to-cyan-500', value: 'text-emerald-700', iconBg: 'bg-lime-50 text-emerald-700', hoverBorder: 'hover:border-lime-500' },
      amber: { bar: 'from-orange-500 via-amber-500 to-rose-500', value: 'text-orange-700', iconBg: 'bg-orange-50 text-orange-700', hoverBorder: 'hover:border-orange-400' },
      crimson: { bar: 'from-rose-500 via-orange-500 to-purple-600', value: 'text-rose-700', iconBg: 'bg-rose-50 text-rose-700', hoverBorder: 'hover:border-rose-400' },
      indigo: { bar: 'from-purple-600 via-sky-600 to-cyan-500', value: 'text-purple-700', iconBg: 'bg-purple-50 text-purple-700', hoverBorder: 'hover:border-purple-400' },
      violet: { bar: 'from-purple-600 via-cyan-500 to-emerald-500', value: 'text-purple-700', iconBg: 'bg-purple-50 text-purple-700', hoverBorder: 'hover:border-purple-400' },
    },
    chartPalette: ['#0284c7', '#06b6d4', '#f97316', '#65a30d', '#7c3aed', '#10b981'],
    chartBarIn: '#06b6d4',
    chartBarOut: '#f97316',
    chartLineStroke: '#0369a1',
    chartLineDot: '#84cc16',
    chartAreaStroke: '#0d9488',
    chartAreaStart: '#06b6d4',
    chartAreaEnd: '#84cc16',
    chartGridStroke: '#cffafe',
    chartAxisFill: '#475569',
    poStatusColors: { pending: '#f97316', partial: '#06b6d4', full: '#65a30d' },
    miniPreview: {
      bgStyle: 'linear-gradient(135deg, #cffafe 0%, #ecfdf5 40%, #eff6ff 72%, #ffedd5 100%)',
      sidebarStyle: 'linear-gradient(180deg, #05263b 0%, #074463 55%, #0b525b 100%)',
      headerBarStyle: 'linear-gradient(90deg, #0369a1, #06b6d4, #10b981, #84cc16, #f97316, #7c3aed)',
      cardStyle: 'rgba(255,255,255,0.94)',
      textColor: '#0f172a',
      mutedColor: '#475569',
      accentPillColors: ['#0284c7', '#10b981', '#f97316', '#7c3aed'],
      barColors: ['#0284c7', '#06b6d4', '#65a30d', '#f97316', '#7c3aed'],
    },
  },

  neon_spectrum: {
    id: 'neon_spectrum',
    name: 'Neon Spectrum',
    tagline: 'Neon Purple · Electric Pink · Cyan · Royal Blue · Bright Orange · Lime',
    description:
      'High-contrast dark command canvas with crisp geometric lattice graphics, neon purple, electric pink, cyan, bright orange, and lime spectrum accents.',
    isDarkSurface: true,
    swatches: ['#a855f7', '#ec4899', '#22d3ee', '#3b82f6', '#fb923c', '#84cc16'],
    defaultColors: {
      primaryColor: '#a855f7',
      secondaryColor: '#ec4899',
      accentColor: '#22d3ee',
      sidebarBg: '#060914',
      canvasBg: '#070b18',
      cardBg: '#111931',
      chartInColor: '#22d3ee',
      chartOutColor: '#ec4899',
    },
    badgeText: 'Dark Neon Command',
    sidebarBgClass: 'bg-gradient-to-b from-[#060914] via-[#130f2e] to-[#0a1b30]',
    sidebarBorderClass: 'border-fuchsia-500/30',
    sidebarLogoBadgeClass: 'bg-white shadow-md shadow-fuchsia-950/60',
    sidebarSubtitleClass: 'text-cyan-300',
    sidebarPatternOpacity: 0.22,
    headerBgClass: 'bg-[#0e1529]/95 backdrop-blur-md border-b border-purple-500/35 text-slate-100',
    headerPrismStyle: 'linear-gradient(90deg, #a855f7 0%, #ec4899 24%, #22d3ee 50%, #84cc16 76%, #fb923c 100%)',
    prismGradientClass: 'bg-gradient-to-r from-purple-500 via-pink-500 via-cyan-400 to-orange-400',
    primaryBtnClass: 'bg-gradient-to-r from-purple-600 via-pink-600 to-cyan-500 hover:from-purple-500 hover:via-pink-500 hover:to-cyan-400 text-white shadow-md shadow-purple-950/50',
    secondaryAccentBtnClass: 'bg-[#17203d] border border-cyan-400/50 text-cyan-200 hover:bg-[#1e2a4f]',
    cardClass: 'bg-[#111931]/95 border border-purple-500/30 shadow-lg shadow-black/30',
    panelHeaderClass: 'bg-gradient-to-r from-[#1a1338] via-[#12203f] to-[#112438] border-b border-purple-500/30',
    previewBannerClass: 'bg-gradient-to-r from-purple-700 via-pink-600 to-cyan-600 text-white',
    navActiveBg: {
      dashboard: 'from-cyan-500 via-blue-600 to-purple-600',
      stockUpdate: 'from-lime-500 via-emerald-500 to-cyan-500',
      stockOut: 'from-orange-500 via-pink-600 to-purple-600',
      inventoryList: 'from-blue-600 via-cyan-500 to-teal-500',
      suppliers: 'from-violet-600 via-indigo-600 to-cyan-500',
      globalSearch: 'from-purple-600 via-fuchsia-500 to-cyan-500',
      documents: 'from-pink-600 via-purple-600 to-indigo-600',
      reports: 'from-cyan-500 via-lime-500 to-emerald-500',
      auditLog: 'from-orange-500 via-rose-500 to-pink-600',
      userManagement: 'from-indigo-600 via-purple-600 to-pink-600',
      settings: 'from-fuchsia-600 via-cyan-600 to-blue-600',
    },
    navIconColor: {
      dashboard: 'text-cyan-400',
      stockUpdate: 'text-lime-400',
      stockOut: 'text-orange-400',
      inventoryList: 'text-sky-400',
      suppliers: 'text-indigo-400',
      globalSearch: 'text-fuchsia-400',
      documents: 'text-pink-400',
      reports: 'text-emerald-400',
      auditLog: 'text-amber-400',
      userManagement: 'text-purple-400',
      settings: 'text-cyan-300',
    },
    loginLeftStyle: 'linear-gradient(135deg, #060915 0%, #190e38 38%, #0a1f3d 75%, #2b0d30 100%)',
    loginTitleAccentGradient: 'from-cyan-300 via-pink-400 to-lime-300',
    loginBadgeClass: 'text-pink-300',
    kpiStyles: {
      default: { bar: 'from-purple-500 via-pink-500 to-cyan-400', value: 'text-slate-100', iconBg: 'bg-purple-500/20 text-cyan-300 border border-cyan-400/30', hoverBorder: 'hover:border-cyan-400' },
      navy: { bar: 'from-blue-500 via-purple-500 to-pink-500', value: 'text-sky-300', iconBg: 'bg-blue-500/20 text-sky-300 border border-blue-400/30', hoverBorder: 'hover:border-blue-400' },
      cobalt: { bar: 'from-cyan-400 via-blue-500 to-purple-500', value: 'text-cyan-300', iconBg: 'bg-cyan-500/20 text-cyan-300 border border-cyan-400/30', hoverBorder: 'hover:border-cyan-400' },
      teal: { bar: 'from-cyan-400 via-teal-400 to-lime-400', value: 'text-teal-300', iconBg: 'bg-teal-500/20 text-teal-300 border border-teal-400/30', hoverBorder: 'hover:border-teal-400' },
      emerald: { bar: 'from-lime-400 via-emerald-400 to-cyan-400', value: 'text-lime-300', iconBg: 'bg-lime-500/20 text-lime-300 border border-lime-400/30', hoverBorder: 'hover:border-lime-400' },
      amber: { bar: 'from-orange-400 via-pink-500 to-purple-500', value: 'text-orange-300', iconBg: 'bg-orange-500/20 text-orange-300 border border-orange-400/30', hoverBorder: 'hover:border-orange-400' },
      crimson: { bar: 'from-pink-500 via-rose-500 to-orange-400', value: 'text-pink-300', iconBg: 'bg-pink-500/20 text-pink-300 border border-pink-400/30', hoverBorder: 'hover:border-pink-400' },
      indigo: { bar: 'from-purple-500 via-indigo-500 to-cyan-400', value: 'text-purple-300', iconBg: 'bg-purple-500/20 text-purple-300 border border-purple-400/30', hoverBorder: 'hover:border-purple-400' },
      violet: { bar: 'from-fuchsia-500 via-purple-500 to-cyan-400', value: 'text-fuchsia-300', iconBg: 'bg-fuchsia-500/20 text-fuchsia-300 border border-fuchsia-400/30', hoverBorder: 'hover:border-fuchsia-400' },
    },
    chartPalette: ['#22d3ee', '#ec4899', '#a855f7', '#84cc16', '#fb923c', '#3b82f6'],
    chartBarIn: '#22d3ee',
    chartBarOut: '#ec4899',
    chartLineStroke: '#a855f7',
    chartLineDot: '#84cc16',
    chartAreaStroke: '#22d3ee',
    chartAreaStart: '#ec4899',
    chartAreaEnd: '#3b82f6',
    chartGridStroke: '#283457',
    chartAxisFill: '#cbd5e1',
    poStatusColors: { pending: '#fb923c', partial: '#22d3ee', full: '#84cc16' },
    miniPreview: {
      bgStyle: 'linear-gradient(135deg, #070b18 0%, #150e2e 45%, #091d36 100%)',
      sidebarStyle: 'linear-gradient(180deg, #050812 0%, #170e36 55%, #081e30 100%)',
      headerBarStyle: 'linear-gradient(90deg, #a855f7, #ec4899, #22d3ee, #84cc16, #fb923c)',
      cardStyle: '#131c38',
      textColor: '#f8fafc',
      mutedColor: '#94a3b8',
      accentPillColors: ['#a855f7', '#ec4899', '#22d3ee', '#84cc16'],
      barColors: ['#22d3ee', '#ec4899', '#a855f7', '#84cc16', '#fb923c'],
    },
  },

  sunset_carnival: {
    id: 'sunset_carnival',
    name: 'Sunset Carnival',
    tagline: 'Orange · Coral · Hot Pink · Violet · Gold · Indigo · Turquoise',
    description:
      'Festive warm-spectrum canvas uniting sunlit orange, coral, hot pink, royal violet, golden amber, and turquoise with sweeping sunset ribbon graphics.',
    isDarkSurface: false,
    swatches: ['#f97316', '#e11d48', '#7c3aed', '#eab308', '#4338ca', '#0d9488'],
    defaultColors: {
      primaryColor: '#f97316',
      secondaryColor: '#e11d48',
      accentColor: '#7c3aed',
      sidebarBg: '#1e113a',
      canvasBg: '#fff7ed',
      cardBg: '#ffffff',
      chartInColor: '#0d9488',
      chartOutColor: '#e11d48',
    },
    badgeText: 'Festive Warm Spectrum',
    sidebarBgClass: 'bg-gradient-to-b from-[#1e113a] via-[#381444] to-[#4d1b2d]',
    sidebarBorderClass: 'border-amber-400/25',
    sidebarLogoBadgeClass: 'bg-white shadow-md shadow-rose-950/40',
    sidebarSubtitleClass: 'text-amber-300',
    sidebarPatternOpacity: 0.16,
    headerBgClass: 'bg-white/92 backdrop-blur-md border-b border-orange-200/80',
    headerPrismStyle: 'linear-gradient(90deg, #f97316 0%, #e11d48 25%, #7c3aed 50%, #eab308 75%, #0d9488 100%)',
    prismGradientClass: 'bg-gradient-to-r from-orange-500 via-rose-500 via-violet-600 to-teal-500',
    primaryBtnClass: 'bg-gradient-to-r from-orange-600 via-rose-600 to-violet-600 hover:from-orange-700 hover:via-rose-700 hover:to-violet-700 text-white shadow-sm',
    secondaryAccentBtnClass: 'bg-gradient-to-r from-amber-50 to-rose-50 border border-orange-300 text-rose-900 hover:from-amber-100 hover:to-rose-100',
    cardClass: 'bg-white/92 backdrop-blur-sm border border-orange-200/80 shadow-sm shadow-orange-950/[0.04]',
    panelHeaderClass: 'bg-gradient-to-r from-orange-50/80 via-rose-50/55 to-violet-50/65 border-b border-orange-100',
    previewBannerClass: 'bg-gradient-to-r from-orange-600 via-rose-600 to-violet-700 text-white',
    navActiveBg: {
      dashboard: 'from-orange-500 via-rose-500 to-pink-600',
      stockUpdate: 'from-teal-500 via-emerald-500 to-amber-500',
      stockOut: 'from-rose-600 via-orange-500 to-amber-500',
      inventoryList: 'from-violet-600 via-purple-600 to-rose-500',
      suppliers: 'from-indigo-600 via-amber-500 to-orange-500',
      globalSearch: 'from-amber-500 via-orange-500 to-rose-600',
      documents: 'from-indigo-600 via-violet-600 to-pink-500',
      reports: 'from-pink-600 via-violet-600 to-indigo-600',
      auditLog: 'from-rose-600 via-red-500 to-amber-500',
      userManagement: 'from-violet-600 via-indigo-600 to-teal-500',
      settings: 'from-amber-500 via-rose-500 to-violet-600',
    },
    navIconColor: {
      dashboard: 'text-amber-300',
      stockUpdate: 'text-teal-300',
      stockOut: 'text-orange-300',
      inventoryList: 'text-violet-300',
      suppliers: 'text-amber-200',
      globalSearch: 'text-yellow-300',
      documents: 'text-pink-300',
      reports: 'text-rose-300',
      auditLog: 'text-orange-200',
      userManagement: 'text-indigo-300',
      settings: 'text-amber-200',
    },
    loginLeftStyle: 'linear-gradient(135deg, #1b0e36 0%, #3d1245 40%, #5c192d 72%, #133945 100%)',
    loginTitleAccentGradient: 'from-amber-300 via-rose-300 to-teal-300',
    loginBadgeClass: 'text-amber-300',
    kpiStyles: {
      default: { bar: 'from-orange-500 via-rose-500 to-violet-600', value: 'text-slate-900', iconBg: 'bg-orange-50 text-orange-700', hoverBorder: 'hover:border-orange-400' },
      navy: { bar: 'from-indigo-600 via-violet-600 to-rose-500', value: 'text-indigo-900', iconBg: 'bg-indigo-50 text-indigo-700', hoverBorder: 'hover:border-indigo-400' },
      cobalt: { bar: 'from-violet-600 via-indigo-600 to-teal-500', value: 'text-indigo-700', iconBg: 'bg-indigo-50 text-indigo-700', hoverBorder: 'hover:border-violet-400' },
      teal: { bar: 'from-teal-500 via-emerald-500 to-amber-500', value: 'text-teal-700', iconBg: 'bg-teal-50 text-teal-700', hoverBorder: 'hover:border-teal-400' },
      emerald: { bar: 'from-teal-500 via-amber-400 to-orange-500', value: 'text-teal-700', iconBg: 'bg-teal-50 text-teal-700', hoverBorder: 'hover:border-teal-400' },
      amber: { bar: 'from-amber-400 via-orange-500 to-rose-500', value: 'text-orange-700', iconBg: 'bg-amber-50 text-amber-700', hoverBorder: 'hover:border-amber-400' },
      crimson: { bar: 'from-rose-500 via-pink-600 to-violet-600', value: 'text-rose-700', iconBg: 'bg-rose-50 text-rose-700', hoverBorder: 'hover:border-rose-400' },
      indigo: { bar: 'from-indigo-600 via-violet-600 to-pink-500', value: 'text-violet-700', iconBg: 'bg-violet-50 text-violet-700', hoverBorder: 'hover:border-violet-400' },
      violet: { bar: 'from-orange-500 via-rose-500 to-violet-600', value: 'text-rose-700', iconBg: 'bg-rose-50 text-rose-700', hoverBorder: 'hover:border-rose-400' },
    },
    chartPalette: ['#f97316', '#e11d48', '#7c3aed', '#eab308', '#0d9488', '#4338ca'],
    chartBarIn: '#0d9488',
    chartBarOut: '#e11d48',
    chartLineStroke: '#7c3aed',
    chartLineDot: '#f97316',
    chartAreaStroke: '#f97316',
    chartAreaStart: '#f97316',
    chartAreaEnd: '#7c3aed',
    chartGridStroke: '#fed7aa',
    chartAxisFill: '#475569',
    poStatusColors: { pending: '#eab308', partial: '#f97316', full: '#0d9488' },
    miniPreview: {
      bgStyle: 'linear-gradient(135deg, #ffedd5 0%, #ffe4e6 36%, #f3e8ff 72%, #ccfbf1 100%)',
      sidebarStyle: 'linear-gradient(180deg, #1e113a 0%, #3b1444 55%, #4d1b2d 100%)',
      headerBarStyle: 'linear-gradient(90deg, #f97316, #e11d48, #7c3aed, #eab308, #0d9488)',
      cardStyle: 'rgba(255,255,255,0.94)',
      textColor: '#0f172a',
      mutedColor: '#475569',
      accentPillColors: ['#f97316', '#e11d48', '#7c3aed', '#0d9488'],
      barColors: ['#f97316', '#e11d48', '#7c3aed', '#eab308', '#0d9488'],
    },
  },

  emerald_executive: {
    id: 'emerald_executive',
    name: 'Emerald Sovereign',
    tagline: 'Forest Emerald · Deep Teal · Champagne Gold · Slate · Ivory',
    description:
      'Refined botanical & architectural palette pairing deep forest emerald, brushed champagne gold, and crisp slate-ivory surfaces.',
    isDarkSurface: false,
    swatches: ['#059669', '#0f766e', '#d97706', '#047857', '#0284c7', '#1e293b'],
    defaultColors: {
      primaryColor: '#059669',
      secondaryColor: '#0f766e',
      accentColor: '#d97706',
      sidebarBg: '#062c24',
      canvasBg: '#f3f7f4',
      cardBg: '#ffffff',
      chartInColor: '#10b981',
      chartOutColor: '#d97706',
    },
    badgeText: 'Architectural Botanical',
    sidebarBgClass: 'bg-gradient-to-b from-[#062c24] via-[#093d33] to-[#0a2f2f]',
    sidebarBorderClass: 'border-emerald-400/25',
    sidebarLogoBadgeClass: 'bg-white shadow-md shadow-emerald-950/40',
    sidebarSubtitleClass: 'text-amber-300',
    sidebarPatternOpacity: 0.14,
    headerBgClass: 'bg-white/92 backdrop-blur-md border-b border-emerald-200/80',
    headerPrismStyle: 'linear-gradient(90deg, #059669 0%, #10b981 35%, #d97706 70%, #0f766e 100%)',
    prismGradientClass: 'bg-gradient-to-r from-emerald-600 via-teal-500 to-amber-500',
    primaryBtnClass: 'bg-gradient-to-r from-emerald-600 to-teal-700 hover:from-emerald-700 hover:to-teal-800 text-white shadow-sm',
    secondaryAccentBtnClass: 'bg-emerald-50 border border-emerald-300 text-emerald-900 hover:bg-emerald-100',
    cardClass: 'bg-white/95 border border-emerald-200/75 shadow-sm shadow-emerald-950/[0.04]',
    panelHeaderClass: 'bg-gradient-to-r from-emerald-50/80 via-teal-50/50 to-amber-50/50 border-b border-emerald-100',
    previewBannerClass: 'bg-gradient-to-r from-emerald-700 via-teal-700 to-amber-600 text-white',
    navActiveBg: {
      dashboard: 'from-emerald-600 to-teal-600',
      stockUpdate: 'from-teal-600 to-emerald-500',
      stockOut: 'from-amber-600 to-orange-600',
      inventoryList: 'from-emerald-700 to-cyan-600',
      suppliers: 'from-teal-700 to-emerald-600',
      globalSearch: 'from-sky-600 to-teal-600',
      documents: 'from-emerald-600 to-sky-700',
      reports: 'from-amber-600 to-teal-600',
      auditLog: 'from-slate-700 to-emerald-700',
      userManagement: 'from-emerald-700 to-indigo-700',
      settings: 'from-teal-700 to-amber-600',
    },
    navIconColor: {
      dashboard: 'text-emerald-300',
      stockUpdate: 'text-teal-300',
      stockOut: 'text-amber-300',
      inventoryList: 'text-cyan-300',
      suppliers: 'text-lime-300',
      globalSearch: 'text-sky-300',
      documents: 'text-emerald-200',
      reports: 'text-amber-200',
      auditLog: 'text-rose-300',
      userManagement: 'text-teal-200',
      settings: 'text-yellow-300',
    },
    loginLeftStyle: 'linear-gradient(135deg, #042019 0%, #094034 45%, #0b4a42 75%, #2b2713 100%)',
    loginTitleAccentGradient: 'from-emerald-300 via-teal-200 to-amber-300',
    loginBadgeClass: 'text-emerald-300',
    kpiStyles: {
      default: { bar: 'from-emerald-500 to-teal-600', value: 'text-slate-900', iconBg: 'bg-emerald-50 text-emerald-700', hoverBorder: 'hover:border-emerald-400' },
      navy: { bar: 'from-slate-700 to-emerald-700', value: 'text-slate-900', iconBg: 'bg-slate-100 text-slate-700', hoverBorder: 'hover:border-slate-400' },
      cobalt: { bar: 'from-teal-600 to-sky-600', value: 'text-teal-800', iconBg: 'bg-teal-50 text-teal-700', hoverBorder: 'hover:border-teal-400' },
      teal: { bar: 'from-emerald-500 to-cyan-500', value: 'text-teal-700', iconBg: 'bg-teal-50 text-teal-700', hoverBorder: 'hover:border-teal-400' },
      emerald: { bar: 'from-emerald-500 to-lime-500', value: 'text-emerald-700', iconBg: 'bg-emerald-50 text-emerald-700', hoverBorder: 'hover:border-emerald-400' },
      amber: { bar: 'from-amber-500 to-orange-500', value: 'text-amber-700', iconBg: 'bg-amber-50 text-amber-700', hoverBorder: 'hover:border-amber-400' },
      crimson: { bar: 'from-rose-500 to-amber-600', value: 'text-rose-700', iconBg: 'bg-rose-50 text-rose-700', hoverBorder: 'hover:border-rose-400' },
      indigo: { bar: 'from-teal-700 to-slate-700', value: 'text-teal-800', iconBg: 'bg-teal-50 text-teal-800', hoverBorder: 'hover:border-teal-400' },
      violet: { bar: 'from-emerald-600 to-amber-500', value: 'text-emerald-800', iconBg: 'bg-emerald-50 text-emerald-700', hoverBorder: 'hover:border-emerald-400' },
    },
    chartPalette: ['#059669', '#0f766e', '#d97706', '#0284c7', '#65a30d', '#334155'],
    chartBarIn: '#10b981',
    chartBarOut: '#d97706',
    chartLineStroke: '#059669',
    chartLineDot: '#d97706',
    chartAreaStroke: '#0f766e',
    chartAreaStart: '#10b981',
    chartAreaEnd: '#d97706',
    chartGridStroke: '#d1fae5',
    chartAxisFill: '#475569',
    poStatusColors: { pending: '#d97706', partial: '#0284c7', full: '#059669' },
    miniPreview: {
      bgStyle: 'linear-gradient(135deg, #ecfdf5 0%, #f0fdfa 55%, #fef3c7 100%)',
      sidebarStyle: 'linear-gradient(180deg, #062c24 0%, #093d33 60%, #0a2f2f 100%)',
      headerBarStyle: 'linear-gradient(90deg, #059669, #10b981, #d97706, #0f766e)',
      cardStyle: 'rgba(255,255,255,0.95)',
      textColor: '#0f172a',
      mutedColor: '#475569',
      accentPillColors: ['#059669', '#0f766e', '#d97706', '#0284c7'],
      barColors: ['#059669', '#10b981', '#d97706', '#0f766e', '#0284c7'],
    },
  },

  royal_sapphire: {
    id: 'royal_sapphire',
    name: 'Royal Sapphire',
    tagline: 'Imperial Navy · Cobalt · Sky Azure · Crisp Mint · Slate',
    description:
      'High-precision corporate engineering palette with deep imperial navy navigation, sapphire cobalt accents, and crisp sky-mint contrasts.',
    isDarkSurface: false,
    swatches: ['#1d4ed8', '#0284c7', '#0d9488', '#4f46e5', '#0ea5e9', '#1e3a8a'],
    defaultColors: {
      primaryColor: '#1d4ed8',
      secondaryColor: '#0284c7',
      accentColor: '#0d9488',
      sidebarBg: '#0b193d',
      canvasBg: '#f1f5fb',
      cardBg: '#ffffff',
      chartInColor: '#0284c7',
      chartOutColor: '#4f46e5',
    },
    badgeText: 'Precision Enterprise',
    sidebarBgClass: 'bg-gradient-to-b from-[#0b193d] via-[#102559] to-[#0d2f52]',
    sidebarBorderClass: 'border-sky-400/25',
    sidebarLogoBadgeClass: 'bg-white shadow-md shadow-blue-950/40',
    sidebarSubtitleClass: 'text-sky-300',
    sidebarPatternOpacity: 0.15,
    headerBgClass: 'bg-white/94 backdrop-blur-md border-b border-blue-200/80',
    headerPrismStyle: 'linear-gradient(90deg, #1e3a8a 0%, #1d4ed8 32%, #0284c7 68%, #0d9488 100%)',
    prismGradientClass: 'bg-gradient-to-r from-blue-800 via-blue-600 to-teal-500',
    primaryBtnClass: 'bg-gradient-to-r from-blue-700 to-sky-600 hover:from-blue-800 hover:to-sky-700 text-white shadow-sm',
    secondaryAccentBtnClass: 'bg-blue-50 border border-blue-200 text-blue-900 hover:bg-blue-100',
    cardClass: 'bg-white border border-blue-200/75 shadow-sm shadow-blue-950/[0.04]',
    panelHeaderClass: 'bg-gradient-to-r from-blue-50/85 via-sky-50/60 to-teal-50/50 border-b border-blue-100',
    previewBannerClass: 'bg-gradient-to-r from-blue-800 via-sky-600 to-teal-600 text-white',
    navActiveBg: {
      dashboard: 'from-blue-700 to-sky-600',
      stockUpdate: 'from-sky-600 to-teal-600',
      stockOut: 'from-indigo-600 to-blue-600',
      inventoryList: 'from-blue-600 to-cyan-600',
      suppliers: 'from-indigo-700 to-sky-600',
      globalSearch: 'from-cyan-600 to-blue-700',
      documents: 'from-blue-800 to-indigo-600',
      reports: 'from-teal-600 to-blue-600',
      auditLog: 'from-slate-700 to-blue-700',
      userManagement: 'from-blue-700 to-indigo-700',
      settings: 'from-sky-700 to-blue-800',
    },
    navIconColor: {
      dashboard: 'text-sky-300',
      stockUpdate: 'text-teal-300',
      stockOut: 'text-indigo-300',
      inventoryList: 'text-cyan-300',
      suppliers: 'text-blue-200',
      globalSearch: 'text-sky-200',
      documents: 'text-indigo-200',
      reports: 'text-teal-200',
      auditLog: 'text-amber-300',
      userManagement: 'text-blue-300',
      settings: 'text-cyan-200',
    },
    loginLeftStyle: 'linear-gradient(135deg, #07122e 0%, #0f2459 45%, #103b66 80%, #0a3442 100%)',
    loginTitleAccentGradient: 'from-sky-300 via-cyan-200 to-teal-300',
    loginBadgeClass: 'text-sky-300',
    kpiStyles: {
      default: { bar: 'from-blue-700 to-sky-500', value: 'text-slate-900', iconBg: 'bg-blue-50 text-blue-700', hoverBorder: 'hover:border-blue-400' },
      navy: { bar: 'from-blue-900 to-blue-600', value: 'text-blue-900', iconBg: 'bg-blue-50 text-blue-900', hoverBorder: 'hover:border-blue-500' },
      cobalt: { bar: 'from-blue-600 to-cyan-500', value: 'text-blue-700', iconBg: 'bg-blue-50 text-blue-700', hoverBorder: 'hover:border-blue-400' },
      teal: { bar: 'from-teal-600 to-sky-500', value: 'text-teal-700', iconBg: 'bg-teal-50 text-teal-700', hoverBorder: 'hover:border-teal-400' },
      emerald: { bar: 'from-emerald-600 to-teal-500', value: 'text-emerald-700', iconBg: 'bg-emerald-50 text-emerald-700', hoverBorder: 'hover:border-emerald-400' },
      amber: { bar: 'from-amber-500 to-orange-500', value: 'text-amber-700', iconBg: 'bg-amber-50 text-amber-700', hoverBorder: 'hover:border-amber-400' },
      crimson: { bar: 'from-rose-600 to-red-500', value: 'text-rose-700', iconBg: 'bg-rose-50 text-rose-700', hoverBorder: 'hover:border-rose-400' },
      indigo: { bar: 'from-indigo-600 to-blue-600', value: 'text-indigo-700', iconBg: 'bg-indigo-50 text-indigo-700', hoverBorder: 'hover:border-indigo-400' },
      violet: { bar: 'from-blue-700 to-indigo-600', value: 'text-blue-800', iconBg: 'bg-blue-50 text-blue-700', hoverBorder: 'hover:border-blue-400' },
    },
    chartPalette: ['#1d4ed8', '#0284c7', '#0d9488', '#4f46e5', '#0ea5e9', '#1e3a8a'],
    chartBarIn: '#0284c7',
    chartBarOut: '#4f46e5',
    chartLineStroke: '#1d4ed8',
    chartLineDot: '#0d9488',
    chartAreaStroke: '#0284c7',
    chartAreaStart: '#0284c7',
    chartAreaEnd: '#1d4ed8',
    chartGridStroke: '#dbeafe',
    chartAxisFill: '#475569',
    poStatusColors: { pending: '#f59e0b', partial: '#0284c7', full: '#0d9488' },
    miniPreview: {
      bgStyle: 'linear-gradient(135deg, #eff6ff 0%, #f0f9ff 55%, #f0fdfa 100%)',
      sidebarStyle: 'linear-gradient(180deg, #0b193d 0%, #102559 55%, #0d2f52 100%)',
      headerBarStyle: 'linear-gradient(90deg, #1e3a8a, #1d4ed8, #0284c7, #0d9488)',
      cardStyle: '#ffffff',
      textColor: '#0f172a',
      mutedColor: '#475569',
      accentPillColors: ['#1d4ed8', '#0284c7', '#0d9488', '#4f46e5'],
      barColors: ['#1e3a8a', '#1d4ed8', '#0284c7', '#0d9488', '#4f46e5'],
    },
  },

  midnight_carbon: {
    id: 'midnight_carbon',
    name: 'Midnight Obsidian',
    tagline: 'Obsidian Slate · Electric Teal · Amber Gold · Sky · Steel',
    description:
      'Industrial night-shift command console crafted in deep obsidian charcoal with electric teal telemetry, amber gold warnings, and high-contrast slate surfaces.',
    isDarkSurface: true,
    swatches: ['#14b8a6', '#3b82f6', '#f59e0b', '#06b6d4', '#f43f5e', '#94a3b8'],
    defaultColors: {
      primaryColor: '#14b8a6',
      secondaryColor: '#3b82f6',
      accentColor: '#f59e0b',
      sidebarBg: '#090d14',
      canvasBg: '#0b1019',
      cardBg: '#131b29',
      chartInColor: '#14b8a6',
      chartOutColor: '#f59e0b',
    },
    badgeText: 'Dark Obsidian Console',
    sidebarBgClass: 'bg-gradient-to-b from-[#090d14] via-[#0e1522] to-[#111c2b]',
    sidebarBorderClass: 'border-teal-500/25',
    sidebarLogoBadgeClass: 'bg-white shadow-md shadow-black/60',
    sidebarSubtitleClass: 'text-teal-300',
    sidebarPatternOpacity: 0.18,
    headerBgClass: 'bg-[#0f1624]/95 backdrop-blur-md border-b border-teal-500/25 text-slate-100',
    headerPrismStyle: 'linear-gradient(90deg, #14b8a6 0%, #3b82f6 40%, #f59e0b 75%, #06b6d4 100%)',
    prismGradientClass: 'bg-gradient-to-r from-teal-500 via-blue-500 to-amber-500',
    primaryBtnClass: 'bg-gradient-to-r from-teal-600 to-blue-600 hover:from-teal-500 hover:to-blue-500 text-white shadow-md shadow-black/40',
    secondaryAccentBtnClass: 'bg-[#172235] border border-teal-400/40 text-teal-200 hover:bg-[#1e2d45]',
    cardClass: 'bg-[#131b29]/95 border border-slate-700/70 shadow-lg shadow-black/35',
    panelHeaderClass: 'bg-gradient-to-r from-[#142030] via-[#152136] to-[#1d1c29] border-b border-slate-700/70',
    previewBannerClass: 'bg-gradient-to-r from-teal-700 via-blue-700 to-amber-600 text-white',
    navActiveBg: {
      dashboard: 'from-teal-600 to-cyan-600',
      stockUpdate: 'from-emerald-600 to-teal-600',
      stockOut: 'from-amber-600 to-orange-600',
      inventoryList: 'from-sky-600 to-blue-600',
      suppliers: 'from-teal-600 to-blue-700',
      globalSearch: 'from-cyan-600 to-indigo-600',
      documents: 'from-blue-600 to-teal-600',
      reports: 'from-amber-600 to-teal-600',
      auditLog: 'from-rose-600 to-amber-600',
      userManagement: 'from-indigo-600 to-blue-600',
      settings: 'from-slate-700 to-teal-700',
    },
    navIconColor: {
      dashboard: 'text-teal-400',
      stockUpdate: 'text-emerald-400',
      stockOut: 'text-amber-400',
      inventoryList: 'text-sky-400',
      suppliers: 'text-cyan-400',
      globalSearch: 'text-blue-400',
      documents: 'text-indigo-400',
      reports: 'text-teal-300',
      auditLog: 'text-rose-400',
      userManagement: 'text-sky-300',
      settings: 'text-amber-300',
    },
    loginLeftStyle: 'linear-gradient(135deg, #070a10 0%, #0d1624 45%, #0f252e 80%, #1c1914 100%)',
    loginTitleAccentGradient: 'from-teal-300 via-sky-300 to-amber-300',
    loginBadgeClass: 'text-teal-300',
    kpiStyles: {
      default: { bar: 'from-teal-400 to-blue-500', value: 'text-slate-100', iconBg: 'bg-teal-500/20 text-teal-300 border border-teal-400/30', hoverBorder: 'hover:border-teal-400' },
      navy: { bar: 'from-blue-500 to-cyan-400', value: 'text-sky-300', iconBg: 'bg-blue-500/20 text-sky-300 border border-blue-400/30', hoverBorder: 'hover:border-blue-400' },
      cobalt: { bar: 'from-sky-400 to-teal-400', value: 'text-sky-300', iconBg: 'bg-sky-500/20 text-sky-300 border border-sky-400/30', hoverBorder: 'hover:border-sky-400' },
      teal: { bar: 'from-teal-400 to-emerald-400', value: 'text-teal-300', iconBg: 'bg-teal-500/20 text-teal-300 border border-teal-400/30', hoverBorder: 'hover:border-teal-400' },
      emerald: { bar: 'from-emerald-400 to-teal-400', value: 'text-emerald-300', iconBg: 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30', hoverBorder: 'hover:border-emerald-400' },
      amber: { bar: 'from-amber-400 to-orange-500', value: 'text-amber-300', iconBg: 'bg-amber-500/20 text-amber-300 border border-amber-400/30', hoverBorder: 'hover:border-amber-400' },
      crimson: { bar: 'from-rose-500 to-amber-400', value: 'text-rose-300', iconBg: 'bg-rose-500/20 text-rose-300 border border-rose-400/30', hoverBorder: 'hover:border-rose-400' },
      indigo: { bar: 'from-blue-500 to-teal-400', value: 'text-sky-300', iconBg: 'bg-blue-500/20 text-sky-300 border border-blue-400/30', hoverBorder: 'hover:border-sky-400' },
      violet: { bar: 'from-teal-400 to-amber-400', value: 'text-teal-300', iconBg: 'bg-teal-500/20 text-teal-300 border border-teal-400/30', hoverBorder: 'hover:border-teal-400' },
    },
    chartPalette: ['#14b8a6', '#3b82f6', '#f59e0b', '#06b6d4', '#f43f5e', '#94a3b8'],
    chartBarIn: '#14b8a6',
    chartBarOut: '#f59e0b',
    chartLineStroke: '#3b82f6',
    chartLineDot: '#f59e0b',
    chartAreaStroke: '#14b8a6',
    chartAreaStart: '#14b8a6',
    chartAreaEnd: '#3b82f6',
    chartGridStroke: '#243047',
    chartAxisFill: '#cbd5e1',
    poStatusColors: { pending: '#f59e0b', partial: '#3b82f6', full: '#14b8a6' },
    miniPreview: {
      bgStyle: 'linear-gradient(135deg, #090d14 0%, #0f1826 50%, #112228 100%)',
      sidebarStyle: 'linear-gradient(180deg, #06090f 0%, #0e1522 60%, #111c2b 100%)',
      headerBarStyle: 'linear-gradient(90deg, #14b8a6, #3b82f6, #f59e0b, #06b6d4)',
      cardStyle: '#151f30',
      textColor: '#f8fafc',
      mutedColor: '#94a3b8',
      accentPillColors: ['#14b8a6', '#3b82f6', '#f59e0b', '#06b6d4'],
      barColors: ['#14b8a6', '#3b82f6', '#f59e0b', '#06b6d4', '#f43f5e'],
    },
  },

  crimson_terracotta: {
    id: 'crimson_terracotta',
    name: 'Desert Terracotta',
    tagline: 'Terracotta · Warm Ochre · Deep Plum · Sage Teal · Sand Cream',
    description:
      'Sun-baked architectural aesthetic combining warm terracotta clay, deep burgundy plum, ochre gold, and grounding sage teal.',
    isDarkSurface: false,
    swatches: ['#c2410c', '#9f1239', '#b45309', '#0f766e', '#7c2d12', '#57534e'],
    defaultColors: {
      primaryColor: '#c2410c',
      secondaryColor: '#9f1239',
      accentColor: '#b45309',
      sidebarBg: '#2b1318',
      canvasBg: '#fbf6f2',
      cardBg: '#ffffff',
      chartInColor: '#0f766e',
      chartOutColor: '#c2410c',
    },
    badgeText: 'Warm Architectural Clay',
    sidebarBgClass: 'bg-gradient-to-b from-[#2b1318] via-[#3f1920] to-[#4a2117]',
    sidebarBorderClass: 'border-amber-400/25',
    sidebarLogoBadgeClass: 'bg-white shadow-md shadow-rose-950/40',
    sidebarSubtitleClass: 'text-amber-300',
    sidebarPatternOpacity: 0.14,
    headerBgClass: 'bg-white/94 backdrop-blur-md border-b border-orange-200/80',
    headerPrismStyle: 'linear-gradient(90deg, #c2410c 0%, #9f1239 35%, #b45309 68%, #0f766e 100%)',
    prismGradientClass: 'bg-gradient-to-r from-orange-700 via-rose-700 to-amber-600',
    primaryBtnClass: 'bg-gradient-to-r from-orange-700 to-rose-700 hover:from-orange-800 hover:to-rose-800 text-white shadow-sm',
    secondaryAccentBtnClass: 'bg-orange-50 border border-orange-300 text-orange-950 hover:bg-orange-100',
    cardClass: 'bg-white border border-stone-200/90 shadow-sm shadow-stone-950/[0.04]',
    panelHeaderClass: 'bg-gradient-to-r from-orange-50/75 via-amber-50/60 to-rose-50/55 border-b border-orange-100',
    previewBannerClass: 'bg-gradient-to-r from-orange-700 via-rose-700 to-amber-600 text-white',
    navActiveBg: {
      dashboard: 'from-orange-700 to-rose-700',
      stockUpdate: 'from-teal-700 to-emerald-600',
      stockOut: 'from-rose-700 to-orange-600',
      inventoryList: 'from-amber-700 to-orange-600',
      suppliers: 'from-rose-800 to-amber-700',
      globalSearch: 'from-orange-600 to-amber-600',
      documents: 'from-rose-700 to-stone-700',
      reports: 'from-teal-700 to-amber-700',
      auditLog: 'from-stone-700 to-rose-700',
      userManagement: 'from-rose-800 to-orange-700',
      settings: 'from-amber-700 to-rose-700',
    },
    navIconColor: {
      dashboard: 'text-amber-300',
      stockUpdate: 'text-teal-300',
      stockOut: 'text-orange-300',
      inventoryList: 'text-yellow-300',
      suppliers: 'text-rose-300',
      globalSearch: 'text-amber-200',
      documents: 'text-orange-200',
      reports: 'text-emerald-300',
      auditLog: 'text-rose-200',
      userManagement: 'text-amber-300',
      settings: 'text-orange-200',
    },
    loginLeftStyle: 'linear-gradient(135deg, #240f14 0%, #451820 45%, #592517 78%, #1d3834 100%)',
    loginTitleAccentGradient: 'from-amber-300 via-orange-300 to-rose-300',
    loginBadgeClass: 'text-amber-300',
    kpiStyles: {
      default: { bar: 'from-orange-600 to-rose-700', value: 'text-stone-900', iconBg: 'bg-orange-50 text-orange-800', hoverBorder: 'hover:border-orange-400' },
      navy: { bar: 'from-stone-700 to-orange-700', value: 'text-stone-900', iconBg: 'bg-stone-100 text-stone-700', hoverBorder: 'hover:border-stone-400' },
      cobalt: { bar: 'from-amber-700 to-orange-600', value: 'text-amber-800', iconBg: 'bg-amber-50 text-amber-800', hoverBorder: 'hover:border-amber-400' },
      teal: { bar: 'from-teal-700 to-emerald-600', value: 'text-teal-700', iconBg: 'bg-teal-50 text-teal-700', hoverBorder: 'hover:border-teal-400' },
      emerald: { bar: 'from-emerald-700 to-teal-600', value: 'text-emerald-700', iconBg: 'bg-emerald-50 text-emerald-700', hoverBorder: 'hover:border-emerald-400' },
      amber: { bar: 'from-amber-600 to-orange-600', value: 'text-orange-700', iconBg: 'bg-orange-50 text-orange-700', hoverBorder: 'hover:border-orange-400' },
      crimson: { bar: 'from-rose-700 to-red-600', value: 'text-rose-700', iconBg: 'bg-rose-50 text-rose-700', hoverBorder: 'hover:border-rose-400' },
      indigo: { bar: 'from-rose-800 to-stone-700', value: 'text-rose-800', iconBg: 'bg-rose-50 text-rose-800', hoverBorder: 'hover:border-rose-400' },
      violet: { bar: 'from-orange-700 to-rose-700', value: 'text-orange-800', iconBg: 'bg-orange-50 text-orange-800', hoverBorder: 'hover:border-orange-400' },
    },
    chartPalette: ['#c2410c', '#0f766e', '#b45309', '#9f1239', '#059669', '#57534e'],
    chartBarIn: '#0f766e',
    chartBarOut: '#c2410c',
    chartLineStroke: '#9f1239',
    chartLineDot: '#b45309',
    chartAreaStroke: '#c2410c',
    chartAreaStart: '#c2410c',
    chartAreaEnd: '#9f1239',
    chartGridStroke: '#fed7aa',
    chartAxisFill: '#57534e',
    poStatusColors: { pending: '#b45309', partial: '#c2410c', full: '#0f766e' },
    miniPreview: {
      bgStyle: 'linear-gradient(135deg, #fbf6f2 0%, #ffedd5 50%, #ffe4e6 100%)',
      sidebarStyle: 'linear-gradient(180deg, #2b1318 0%, #3f1920 55%, #4a2117 100%)',
      headerBarStyle: 'linear-gradient(90deg, #c2410c, #9f1239, #b45309, #0f766e)',
      cardStyle: '#ffffff',
      textColor: '#1c1917',
      mutedColor: '#57534e',
      accentPillColors: ['#c2410c', '#9f1239', '#b45309', '#0f766e'],
      barColors: ['#c2410c', '#9f1239', '#b45309', '#0f766e', '#57534e'],
    },
  },
};

export const ERP_THEME_LIST: ErpThemeDefinition[] = [
  ERP_THEMES.aurora_rainbow,
  ERP_THEMES.ocean_fusion,
  ERP_THEMES.neon_spectrum,
  ERP_THEMES.sunset_carnival,
  ERP_THEMES.emerald_executive,
  ERP_THEMES.royal_sapphire,
  ERP_THEMES.midnight_carbon,
  ERP_THEMES.crimson_terracotta,
];

export function isValidErpThemeId(value: unknown): value is ErpThemeId {
  return typeof value === 'string' && value in ERP_THEMES;
}

export function sanitizeThemeColorOverrides(raw: unknown): ThemeCustomColors {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const input = raw as Record<string, unknown>;
  const cleaned: ThemeCustomColors = {};
  for (const field of THEME_COLOR_FIELDS) {
    const val = input[field.key];
    if (isValidHexColor(val)) {
      cleaned[field.key] = val.trim().toLowerCase();
    }
  }
  return cleaned;
}

export function sanitizeCustomColorsMap(
  raw: unknown
): Partial<Record<ErpThemeId, ThemeCustomColors>> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Partial<Record<ErpThemeId, ThemeCustomColors>> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!isValidErpThemeId(k)) continue;
    const cleanPalette = sanitizeThemeColorOverrides(v);
    if (Object.keys(cleanPalette).length > 0) {
      out[k] = cleanPalette;
    }
  }
  return out;
}

export function resolveThemeWithOverrides(
  baseTheme: ErpThemeDefinition,
  overrides?: ThemeCustomColors
): ErpThemeDefinition {
  const clean = sanitizeThemeColorOverrides(overrides);
  const resolved: ResolvedThemeColors = {
    primaryColor: clean.primaryColor ?? baseTheme.defaultColors.primaryColor,
    secondaryColor: clean.secondaryColor ?? baseTheme.defaultColors.secondaryColor,
    accentColor: clean.accentColor ?? baseTheme.defaultColors.accentColor,
    sidebarBg: clean.sidebarBg ?? baseTheme.defaultColors.sidebarBg,
    canvasBg: clean.canvasBg ?? baseTheme.defaultColors.canvasBg,
    cardBg: clean.cardBg ?? baseTheme.defaultColors.cardBg,
    chartInColor: clean.chartInColor ?? baseTheme.defaultColors.chartInColor,
    chartOutColor: clean.chartOutColor ?? baseTheme.defaultColors.chartOutColor,
  };

  const changedKeys = (Object.keys(resolved) as (keyof ThemeCustomColors)[]).filter(
    (k) => resolved[k] !== baseTheme.defaultColors[k]
  );
  const hasCustomColors = changedKeys.length > 0;
  const hasCustomCardBg = resolved.cardBg !== baseTheme.defaultColors.cardBg;

  if (!hasCustomColors) {
    return {
      ...baseTheme,
      resolvedColors: resolved,
      hasCustomColors: false,
      hasCustomCardBg: false,
    };
  }

  const darkSurface =
    isDarkHexColor(resolved.cardBg) || (resolved.canvasBg !== baseTheme.defaultColors.canvasBg && isDarkHexColor(resolved.canvasBg));

  const prism = `linear-gradient(90deg, ${resolved.primaryColor} 0%, ${resolved.accentColor} 35%, ${resolved.secondaryColor} 70%, ${resolved.chartInColor} 100%)`;
  const sidebarGradient = `linear-gradient(180deg, ${resolved.sidebarBg} 0%, ${adjustHexColor(resolved.sidebarBg, 14)} 55%, ${adjustHexColor(resolved.sidebarBg, -8)} 100%)`;
  const canvasImage = [
    `radial-gradient(circle at 10% 6%, ${hexToRgba(resolved.primaryColor, darkSurface ? 0.22 : 0.13)}, transparent 36%)`,
    `radial-gradient(circle at 88% 8%, ${hexToRgba(resolved.accentColor, darkSurface ? 0.18 : 0.11)}, transparent 34%)`,
    `radial-gradient(circle at 75% 88%, ${hexToRgba(resolved.secondaryColor, darkSurface ? 0.15 : 0.09)}, transparent 36%)`,
  ].join(', ');

  return {
    ...baseTheme,
    isDarkSurface: darkSurface,
    resolvedColors: resolved,
    hasCustomColors: true,
    hasCustomCardBg,
    swatches: [
      resolved.primaryColor,
      resolved.accentColor,
      resolved.chartInColor,
      resolved.secondaryColor,
      resolved.chartOutColor,
      resolved.sidebarBg,
    ],
    headerPrismStyle: prism,
    loginLeftStyle: `linear-gradient(135deg, ${resolved.sidebarBg} 0%, ${adjustHexColor(resolved.sidebarBg, 22)} 50%, ${adjustHexColor(resolved.primaryColor, -40)} 100%)`,
    sidebarInlineStyle: { background: sidebarGradient },
    navActiveInlineStyle: {
      background: `linear-gradient(90deg, ${resolved.primaryColor}, ${resolved.secondaryColor})`,
      color: '#ffffff',
    },
    primaryBtnInlineStyle: {
      background: `linear-gradient(135deg, ${resolved.primaryColor}, ${resolved.secondaryColor})`,
      color: '#ffffff',
    },
    cardInlineStyle: {
      backgroundColor: resolved.cardBg,
      borderColor: hexToRgba(resolved.primaryColor, darkSurface ? 0.35 : 0.22),
    },
    panelHeaderInlineStyle: {
      background: `linear-gradient(90deg, ${hexToRgba(resolved.primaryColor, darkSurface ? 0.18 : 0.08)}, ${hexToRgba(resolved.accentColor, darkSurface ? 0.14 : 0.06)})`,
    },
    kpiBarInlineStyle: {
      background: prism,
    },
    canvasBgImage: canvasImage,
    chartPalette: [
      resolved.primaryColor,
      resolved.accentColor,
      resolved.chartInColor,
      resolved.secondaryColor,
      resolved.chartOutColor,
      baseTheme.chartPalette[5],
    ],
    chartBarIn: resolved.chartInColor,
    chartBarOut: resolved.chartOutColor,
    chartLineStroke: resolved.primaryColor,
    chartLineDot: resolved.accentColor,
    chartAreaStroke: resolved.accentColor,
    chartAreaStart: resolved.accentColor,
    chartAreaEnd: resolved.secondaryColor,
    chartGridStroke: darkSurface ? '#283457' : hexToRgba(resolved.primaryColor, 0.16),
    chartAxisFill: darkSurface ? '#cbd5e1' : '#475569',
    poStatusColors: {
      pending: resolved.chartOutColor,
      partial: resolved.accentColor,
      full: resolved.chartInColor,
    },
    miniPreview: {
      bgStyle: `linear-gradient(135deg, ${resolved.canvasBg} 0%, ${adjustHexColor(resolved.canvasBg, darkSurface ? 12 : -8)} 100%)`,
      sidebarStyle: sidebarGradient,
      headerBarStyle: prism,
      cardStyle: resolved.cardBg,
      textColor: darkSurface ? '#f8fafc' : '#0f172a',
      mutedColor: darkSurface ? '#94a3b8' : '#475569',
      accentPillColors: [
        resolved.primaryColor,
        resolved.accentColor,
        resolved.chartInColor,
        resolved.secondaryColor,
      ],
      barColors: [
        resolved.primaryColor,
        resolved.accentColor,
        resolved.chartInColor,
        resolved.secondaryColor,
        resolved.chartOutColor,
      ],
    },
  };
}
