// Isolated Office-mode hook for the iPad app on `test`.
// The `test` branch wires this in with ~5 lines; nothing here imports test-branch code.
//
//   import { officeFamilyHandoff } from '../server/family/officeHook.mjs';
//   // inside the existing /api router, AFTER the Admin-PIN check that already guards Office mode:
//   if (path === '/api/office/family-handoff' && req.method === 'POST') return officeFamilyHandoff({ staffName, env: process.env });
//
// Returns { status, body }. The URL carries the token in the #fragment so it never reaches server logs; the staff page
// trades it for an 8-hour mima_staff cookie and wipes the fragment. Never logs the token or the secret.
import { mintStaffHandoff } from './staff.mjs';

export function officeFamilyHandoff({ staffName, env = process.env, now = Date.now() }) {
  const secret = env.FAMILY_STAFF_HANDOFF_SECRET || '';
  const base = String(env.FAMILY_SITE_URL || env.URL || '').replace(/\/$/, '');
  if (secret.length < 32 || !base) return { status: 503, body: { error: 'not_configured', message: 'Families area is not set up yet (FAMILY_STAFF_HANDOFF_SECRET / FAMILY_SITE_URL).' } };
  const token = mintStaffHandoff({ staffName, secret, now, seconds: 120 });
  return { status: 200, body: { url: `${base}/family-staff#h=${token}`, expiresInSeconds: 120 } };
}
