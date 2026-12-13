export const COMPANY_NAME = 'MEP Specialized Systems';
export const COMPANY_SUBTITLE = 'Mechanical · Electrical · Plumbing';
export const APP_TITLE = 'MEP Specialized Systems — Project Inventory ERP';
export const APP_SHORT_TITLE = 'Project Inventory ERP';

/**
 * Option 2 – Hex Badge: Exclusive logo asset for the main Login page.
 */
export const loginLogo = '/assets/aistudio/Option_2___Hex_Badge_fe1728e4.png';

/**
 * Option 4 – Layers Logo: Primary company logo for all application pages,
 * header, sidebar, dashboard, reports, printable documents, and exports.
 */
export const applicationLogo = '/assets/aistudio/Option_4___Layers_871284b3.png';

const LEGACY_COMPANY_PATTERN =
  /kabbani|emcc|electro[-\s]?mechanical|\bkcg\b|nexusbuild|nexuserp/i;

export function isLegacyCompanyName(name?: string | null): boolean {
  const trimmed = (name || '').trim();
  if (!trimmed) return true;
  return LEGACY_COMPANY_PATTERN.test(trimmed);
}

export function resolveCompanyName(name?: string | null): string {
  const trimmed = (name || '').trim();
  if (!trimmed || LEGACY_COMPANY_PATTERN.test(trimmed)) {
    return COMPANY_NAME;
  }
  return trimmed;
}
