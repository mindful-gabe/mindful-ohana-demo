// Platform phase 3: a studio's colors become the app's CSS variables. MiMA's own values are already the defaults in
// src/styles/app.css, so for MiMA nothing is set (its look stays exactly as it is); another studio overrides only
// the colors that differ.
import { STUDIO_EXTRAS, studio, type StudioProfile } from '../config/studio';

const VARS: Record<string, string[]> = {
  brand: ['--brand-blue'],
  logoFill: ['--brand-gold'],
  background: ['--bg', '--present-card'],
  surface: ['--surface'],
  ink: ['--ink', '--navy'],
};

/** The CSS variables to set for this studio (empty for MiMA). */
export function themeVars(s: StudioProfile = studio): Record<string, string> {
  const base = STUDIO_EXTRAS.mima.branding.colors as Record<string, string>;
  const mine = s.branding.colors as Record<string, string>;
  const out: Record<string, string> = {};
  for (const [k, vars] of Object.entries(VARS)) if (mine[k] && mine[k].toLowerCase() !== String(base[k]).toLowerCase()) for (const v of vars) out[v] = mine[k];
  return out;
}

export function applyStudioTheme(doc: Document = document, s: StudioProfile = studio): void {
  const vars = themeVars(s);
  for (const [k, v] of Object.entries(vars)) doc.documentElement.style.setProperty(k, v);
  if (s.id !== 'mima') {
    doc.documentElement.dataset.studio = s.id;
    if (s.branding.appName) doc.title = s.branding.appName;
  }
}
