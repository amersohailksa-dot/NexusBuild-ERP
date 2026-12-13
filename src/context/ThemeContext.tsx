import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase/config';
import { useAuth } from './AuthContext';
import { AppearanceSettings, ErpThemeId, ThemeCustomColors } from '../types/erp';
import {
  DEFAULT_ERP_THEME_ID,
  ERP_THEMES,
  ERP_THEME_LIST,
  ErpThemeDefinition,
  isValidErpThemeId,
  resolveThemeWithOverrides,
  sanitizeCustomColorsMap,
  sanitizeThemeColorOverrides,
} from '../config/themes';
import { saveAppearanceSettings } from '../services/erpService';

const THEME_STORAGE_CACHE_KEY = 'erp_saved_theme_cache';
const THEME_COLORS_STORAGE_CACHE_KEY = 'erp_saved_theme_colors_cache';

type CustomColorsMap = Partial<Record<ErpThemeId, ThemeCustomColors>>;

interface ThemeContextValue {
  savedThemeId: ErpThemeId;
  savedCustomColors: CustomColorsMap;
  previewThemeId: ErpThemeId | null;
  previewCustomColors: CustomColorsMap | null;
  effectiveThemeId: ErpThemeId;
  effectiveCustomColors: CustomColorsMap;
  effectiveTheme: ErpThemeDefinition;
  resolvedThemeList: ErpThemeDefinition[];
  hasPendingChanges: boolean;
  appearanceMeta: AppearanceSettings | null;
  appearanceLoading: boolean;
  applyingTheme: boolean;
  startPreview: (themeId: ErpThemeId) => void;
  updatePreviewColor: (
    themeId: ErpThemeId,
    colorKey: keyof ThemeCustomColors,
    hexValue: string
  ) => void;
  resetThemeColors: (themeId: ErpThemeId) => void;
  cancelPreview: () => void;
  applyTheme: (themeId: ErpThemeId, overrideColorsMap?: CustomColorsMap) => Promise<void>;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function readCachedThemeId(): ErpThemeId {
  try {
    const cached = localStorage.getItem(THEME_STORAGE_CACHE_KEY);
    if (isValidErpThemeId(cached)) return cached;
  } catch {
    // ignore storage errors
  }
  return DEFAULT_ERP_THEME_ID;
}

function readCachedCustomColors(): CustomColorsMap {
  try {
    const raw = localStorage.getItem(THEME_COLORS_STORAGE_CACHE_KEY);
    if (!raw) return {};
    return sanitizeCustomColorsMap(JSON.parse(raw));
  } catch {
    return {};
  }
}

function areCustomColorsEqual(a: CustomColorsMap, b: CustomColorsMap): boolean {
  return JSON.stringify(sanitizeCustomColorsMap(a)) === JSON.stringify(sanitizeCustomColorsMap(b));
}

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isSuperAdmin, actorInfo, profile } = useAuth();
  const [savedThemeId, setSavedThemeId] = useState<ErpThemeId>(readCachedThemeId);
  const [savedCustomColors, setSavedCustomColors] = useState<CustomColorsMap>(readCachedCustomColors);
  const [previewThemeId, setPreviewThemeId] = useState<ErpThemeId | null>(null);
  const [previewCustomColors, setPreviewCustomColors] = useState<CustomColorsMap | null>(null);
  const [appearanceMeta, setAppearanceMeta] = useState<AppearanceSettings | null>(null);
  const [appearanceLoading, setAppearanceLoading] = useState<boolean>(true);
  const [applyingTheme, setApplyingTheme] = useState<boolean>(false);

  // Real-time subscription to global saved theme (/systemSettings/appearance)
  useEffect(() => {
    const ref = doc(db, 'systemSettings', 'appearance');
    const unsub = onSnapshot(
      ref,
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as Omit<AppearanceSettings, 'id'>;
          if (isValidErpThemeId(data.themeId)) {
            const cleanColors = sanitizeCustomColorsMap(data.customColors);
            setSavedThemeId(data.themeId);
            setSavedCustomColors(cleanColors);
            setAppearanceMeta({ id: snap.id, ...data, customColors: cleanColors });
            try {
              localStorage.setItem(THEME_STORAGE_CACHE_KEY, data.themeId);
              localStorage.setItem(THEME_COLORS_STORAGE_CACHE_KEY, JSON.stringify(cleanColors));
            } catch {
              // ignore
            }
          }
        }
        setAppearanceLoading(false);
      },
      () => {
        setAppearanceLoading(false);
      }
    );

    return () => unsub();
  }, []);

  // Strict security guard: only SuperAdmin may ever hold a live preview state
  useEffect(() => {
    if (!isSuperAdmin && (previewThemeId !== null || previewCustomColors !== null)) {
      setPreviewThemeId(null);
      setPreviewCustomColors(null);
    }
  }, [isSuperAdmin, previewThemeId, previewCustomColors]);

  const effectiveThemeId: ErpThemeId =
    isSuperAdmin && previewThemeId ? previewThemeId : savedThemeId;

  const effectiveCustomColors: CustomColorsMap = useMemo(() => {
    if (isSuperAdmin && previewCustomColors !== null) {
      return previewCustomColors;
    }
    return savedCustomColors;
  }, [isSuperAdmin, previewCustomColors, savedCustomColors]);

  const effectiveTheme = useMemo(() => {
    const base = ERP_THEMES[effectiveThemeId] || ERP_THEMES[DEFAULT_ERP_THEME_ID];
    return resolveThemeWithOverrides(base, effectiveCustomColors[base.id]);
  }, [effectiveThemeId, effectiveCustomColors]);

  const resolvedThemeList = useMemo(
    () =>
      ERP_THEME_LIST.map((base) =>
        resolveThemeWithOverrides(base, effectiveCustomColors[base.id])
      ),
    [effectiveCustomColors]
  );

  const hasPendingChanges = useMemo(() => {
    if (!isSuperAdmin) return false;
    const themeChanged = previewThemeId !== null && previewThemeId !== savedThemeId;
    const colorsChanged =
      previewCustomColors !== null && !areCustomColorsEqual(previewCustomColors, savedCustomColors);
    return themeChanged || colorsChanged;
  }, [isSuperAdmin, previewThemeId, savedThemeId, previewCustomColors, savedCustomColors]);

  // Sync HTML attributes & CSS variables so global styles react instantaneously
  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-erp-theme', effectiveThemeId);
    root.setAttribute('data-erp-surface', effectiveTheme.isDarkSurface ? 'dark' : 'light');

    const resolved = effectiveTheme.resolvedColors;
    if (effectiveTheme.hasCustomColors && resolved) {
      const base = ERP_THEMES[effectiveThemeId] || ERP_THEMES[DEFAULT_ERP_THEME_ID];
      const hasCustomCanvas =
        resolved.canvasBg !== base.defaultColors.canvasBg ||
        resolved.primaryColor !== base.defaultColors.primaryColor ||
        resolved.secondaryColor !== base.defaultColors.secondaryColor ||
        resolved.accentColor !== base.defaultColors.accentColor;

      root.setAttribute('data-erp-custom-canvas', hasCustomCanvas ? 'true' : 'false');
      root.setAttribute('data-erp-custom-card', effectiveTheme.hasCustomCardBg ? 'true' : 'false');

      root.style.setProperty('--erp-prism', effectiveTheme.headerPrismStyle);
      root.style.setProperty('--erp-accent', resolved.primaryColor);
      root.style.setProperty('--erp-canvas-bg', resolved.canvasBg);
      root.style.setProperty('--erp-canvas-bg-image', effectiveTheme.canvasBgImage || 'none');
      root.style.setProperty('--erp-card-bg', resolved.cardBg);
      root.style.setProperty('--erp-scroll-thumb', resolved.primaryColor);
      root.style.setProperty('--erp-scroll-hover', resolved.secondaryColor);
      root.style.setProperty('--erp-dark-border', `${resolved.primaryColor}48`);
    } else {
      root.removeAttribute('data-erp-custom-canvas');
      root.removeAttribute('data-erp-custom-card');
      root.style.removeProperty('--erp-prism');
      root.style.removeProperty('--erp-accent');
      root.style.removeProperty('--erp-canvas-bg');
      root.style.removeProperty('--erp-canvas-bg-image');
      root.style.removeProperty('--erp-card-bg');
      root.style.removeProperty('--erp-scroll-thumb');
      root.style.removeProperty('--erp-scroll-hover');
      root.style.removeProperty('--erp-dark-border');
    }
  }, [effectiveThemeId, effectiveTheme]);

  const startPreview = useCallback(
    (themeId: ErpThemeId) => {
      if (!isSuperAdmin) return;
      setPreviewThemeId(themeId);
      setPreviewCustomColors((prev) => prev ?? savedCustomColors);
    },
    [isSuperAdmin, savedCustomColors]
  );

  const updatePreviewColor = useCallback(
    (themeId: ErpThemeId, colorKey: keyof ThemeCustomColors, hexValue: string) => {
      if (!isSuperAdmin) return;
      const base = ERP_THEMES[themeId];
      if (!base) return;
      setPreviewThemeId(themeId);
      setPreviewCustomColors((prev) => {
        const currentMap = prev ?? savedCustomColors;
        const currentForTheme = { ...(currentMap[themeId] || {}) };
        const cleanVal = hexValue.trim().toLowerCase();
        if (cleanVal === base.defaultColors[colorKey]) {
          delete currentForTheme[colorKey];
        } else {
          currentForTheme[colorKey] = cleanVal;
        }
        const cleanedTheme = sanitizeThemeColorOverrides(currentForTheme);
        const nextMap: CustomColorsMap = { ...currentMap };
        if (Object.keys(cleanedTheme).length > 0) {
          nextMap[themeId] = cleanedTheme;
        } else {
          delete nextMap[themeId];
        }
        return nextMap;
      });
    },
    [isSuperAdmin, savedCustomColors]
  );

  const resetThemeColors = useCallback(
    (themeId: ErpThemeId) => {
      if (!isSuperAdmin) return;
      setPreviewThemeId(themeId);
      setPreviewCustomColors((prev) => {
        const currentMap = prev ?? savedCustomColors;
        const nextMap: CustomColorsMap = { ...currentMap };
        delete nextMap[themeId];
        return nextMap;
      });
    },
    [isSuperAdmin, savedCustomColors]
  );

  const cancelPreview = useCallback(() => {
    setPreviewThemeId(null);
    setPreviewCustomColors(null);
  }, []);

  const applyTheme = useCallback(
    async (themeId: ErpThemeId, overrideColorsMap?: CustomColorsMap) => {
      if (!isSuperAdmin) {
        throw new Error('Only SuperAdmin can permanently change the application theme.');
      }
      const actor =
        actorInfo ||
        (profile
          ? {
              uid: profile.uid,
              displayName: profile.displayName,
              email: profile.email,
              role: profile.role,
            }
          : null);
      if (!actor) {
        throw new Error('Authentication required to save theme changes.');
      }

      const mapToSave = sanitizeCustomColorsMap(
        overrideColorsMap ?? previewCustomColors ?? savedCustomColors
      );

      setApplyingTheme(true);
      try {
        await saveAppearanceSettings(actor, themeId, savedThemeId, mapToSave);
        setSavedThemeId(themeId);
        setSavedCustomColors(mapToSave);
        setPreviewThemeId(null);
        setPreviewCustomColors(null);
        try {
          localStorage.setItem(THEME_STORAGE_CACHE_KEY, themeId);
          localStorage.setItem(THEME_COLORS_STORAGE_CACHE_KEY, JSON.stringify(mapToSave));
        } catch {
          // ignore
        }
      } finally {
        setApplyingTheme(false);
      }
    },
    [isSuperAdmin, actorInfo, profile, savedThemeId, previewCustomColors, savedCustomColors]
  );

  return (
    <ThemeContext.Provider
      value={{
        savedThemeId,
        savedCustomColors,
        previewThemeId: isSuperAdmin ? previewThemeId : null,
        previewCustomColors: isSuperAdmin ? previewCustomColors : null,
        effectiveThemeId,
        effectiveCustomColors,
        effectiveTheme,
        resolvedThemeList,
        hasPendingChanges,
        appearanceMeta,
        appearanceLoading,
        applyingTheme,
        startPreview,
        updatePreviewColor,
        resetThemeColors,
        cancelPreview,
        applyTheme,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
};

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used within ThemeProvider');
  return ctx;
}
