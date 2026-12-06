// Build-time settings (see .env.example). Nothing here is secret.
import { gymConfig } from './config/gymConfig';

const env = import.meta.env;

function int(v: unknown, fallback: number): number {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

/** Visible app / TEST label. Bump on each preview release so the iPad can show it got the update. */
export const APP_VERSION = '1.14.152';

/** Coach resources link, configurable at build time. */
export const LINKS_PAGE_URL =
  (import.meta.env.VITE_LINKS_URL as string | undefined)?.trim() || 'https://www.mindfulmartialarts.com/';

export const OFFICE_ARCHIVE_URL = (env.VITE_OFFICE_ARCHIVE_URL as string | undefined)?.trim();

export const config = {
  /** 0 = off. The app always locks on launch regardless. */
  idleLockMinutes: int(env.VITE_IDLE_LOCK_MINUTES, 0),
  /** Studio Quo line (E.164) for the `from` parameter on Quo deep links. Env overrides the gym config. */
  quoFrom: (env.VITE_QUO_FROM as string | undefined)?.trim() || gymConfig.quo.studioLine || null,
};
